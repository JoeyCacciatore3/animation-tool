"""Build our own hairstyles for the human base (docs/characters/human-base.md §5, §7 piece 2b).

Headless Blender, after build_human_base_pieces.py for the same test body:
  blender --background --factory-startup --python-exit-code 1 --python build_human_base_hair.py -- human_base.json BODY

A style is one closed solid, rigid on 'head': the scalp's own faces above a hairline (decided once on the template, so
every body gets the same piece), lifted off the skin by the clearance, thickest on top and tapering to nothing at the
rim so the hairline shows no steps. A tail adds a tapered closed tube on a chain of joints under 'head', its spring
settings stored for the runtime (VRMC_springBone 1.0 names). The body's colliders (head sphere, neck and chest
capsules) are measured once per body for every style. Writes pieces/<style>/ (<style>.glb, piece.json), colliders.json,
and adds the styles to human-base-pieces.blend for review; every failed check stops the build.
"""

import hashlib
import json
import math
import struct
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree


def fail(message: str) -> None:
    raise SystemExit(f"FAILED: {message}")


ARGV = sys.argv[sys.argv.index("--") + 1 :]
CFG = json.loads(Path(ARGV[0]).resolve().read_text())
if ARGV[1] not in CFG["test_bodies"]:
    fail(f"unknown test body {ARGV[1]!r}")
ROOT = Path(CFG["output_dir"]).expanduser()
OUT = ROOT / ARGV[1]
HAIR = CFG["hair"]


def open_build(path: Path):
    bpy.ops.wm.open_mainfile(filepath=str(path))
    body = bpy.data.objects["human_base"]
    return body, bpy.data.objects["skeleton"], body.data


def skin_faces(mesh) -> list[int]:
    skin = mesh.materials.find("skin")
    return [p.index for p in mesh.polygons if p.material_index == skin]


# --- Decided once on the template: which faces each style's scalp covers.
body, arm, mesh = open_build(ROOT / "template" / "human-base.blend")
head_group = body.vertex_groups["head"].index
on_head = {v.index for v in mesh.vertices if any(g.group == head_group and g.weight >= 0.5 for g in v.groups)}
eye_mats = {mesh.materials.find(n) for n in ("eye_white", "iris", "pupil")}
eye_z = float(np.mean([mesh.polygons[p.index].center.z for p in mesh.polygons if p.material_index in eye_mats]))
head_faces = [f for f in skin_faces(mesh) if all(v in on_head for v in mesh.polygons[f].vertices)]
ys = [mesh.polygons[f].center.y for f in head_faces]
y_front, y_back = min(ys), max(ys)


def scalp(style: dict) -> list[list]:
    """The head's surface above the hairline, cut exactly along it. The hairline is a plane: at the front its height
    above the eyes, falling linearly to the back height. Whole faces kept by their centres left a stepped hairline
    (2026-12-13); faces crossing the plane are clipped instead. A corner is a token: a body vertex index, or
    (a, b, t) for the point at t along the body edge a→b — so every body is cut at the same places."""
    f, b = style["hairline_above_eyes_front_m"], style["hairline_above_eyes_back_m"]

    def side(v: int) -> float:  # >= 0 above the hairline
        co = mesh.vertices[v].co
        return co.z - eye_z - f - (b - f) * (co.y - y_front) / (y_back - y_front)

    polys = []
    for face in head_faces:
        vs = list(mesh.polygons[face].vertices)
        vals = [side(v) for v in vs]
        if all(x < 0 for x in vals):
            continue
        out = []
        for k in range(len(vs)):  # Sutherland–Hodgman against one plane
            a, c = vs[k], vs[(k + 1) % len(vs)]
            va, vc = vals[k], vals[(k + 1) % len(vs)]
            if va >= 0:
                out.append(a)
            if (va >= 0) != (vc >= 0):
                lo, hi, vlo, vhi = (a, c, va, vc) if a < c else (c, a, vc, va)
                out.append((lo, hi, vlo / (vlo - vhi)))
        if len(out) >= 3:
            polys.append(out)
    # One piece: the largest connected region (polygons sharing an edge).
    by_edge: dict[frozenset, list[int]] = {}
    for i, p in enumerate(polys):
        for k in range(len(p)):
            by_edge.setdefault(frozenset((p[k], p[k - 1])), []).append(i)
    best: set[int] = set()
    seen: set[int] = set()
    for i0 in range(len(polys)):
        if i0 in seen:
            continue
        comp, stack = set(), [i0]
        while stack:
            i = stack.pop()
            if i in comp:
                continue
            comp.add(i)
            p = polys[i]
            stack.extend(j for k in range(len(p)) for j in by_edge[frozenset((p[k], p[k - 1]))] if j not in comp)
        seen |= comp
        best = max(best, comp, key=len)
    return [polys[i] for i in sorted(best)]


scalps = {name: scalp(style) for name, style in HAIR["styles"].items()}
template_topology = [tuple(p.vertices) for p in mesh.polygons]

# --- This body.
body, arm, mesh = open_build(OUT / "human-base-pieces.blend")
if [tuple(p.vertices) for p in mesh.polygons] != template_topology:
    fail("this body's faces differ from the template's")
bones = arm.data.bones
metrics: dict = {}


def srgb_material(name: str, srgb) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*lin, 1.0)
    mat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.7
    mat.diffuse_color = (*lin, 1.0)
    mat.use_backface_culling = True  # closed solids
    return mat


def at(token) -> tuple[Vector, Vector]:
    """Position and normal of a scalp corner on this body."""
    if isinstance(token, int):
        return mesh.vertices[token].co, mesh.vertices[token].normal
    a, c, t = token
    va, vc = mesh.vertices[a], mesh.vertices[c]
    return va.co.lerp(vc.co, t), va.normal.lerp(vc.normal, t).normalized()


def shell(faces: list[list], style: dict) -> tuple[list[Vector], list[list[int]]]:
    """The scalp as a closed lens: inner sheet at the clearance, outer sheet thicker by a smoothstep of the distance
    to the rim; rim corners shared by both sheets (thickness 0 there), so no side wall is needed."""
    edge_uses: dict[frozenset, int] = {}
    for p in faces:
        for k in range(len(p)):
            e = frozenset((p[k], p[k - 1]))
            edge_uses[e] = edge_uses.get(e, 0) + 1
    rim = {v for e, n in edge_uses.items() if n == 1 for v in e}
    rim_xyz = np.array([at(v)[0] for v in sorted(rim, key=str)])
    used = sorted({v for p in faces for v in p}, key=str)
    coords: list[Vector] = []
    inner: dict = {}
    outer: dict = {}
    for v in used:
        co, n = at(v)
        inner[v] = len(coords)
        coords.append(co + n * HAIR["clearance_m"])
        if v in rim:
            outer[v] = inner[v]
            continue
        d = float(np.sqrt(((rim_xyz - np.array(co)) ** 2).sum(1)).min())
        x = min(d / style["taper_m"], 1.0)
        outer[v] = len(coords)
        coords.append(co + n * (HAIR["clearance_m"] + style["thickness_m"] * x * x * (3 - 2 * x)))
    polys = []
    for p in faces:
        polys.append([outer[v] for v in p])
        polys.append([inner[v] for v in reversed(p)])
    return coords, polys


def tail_geometry(spec: dict) -> tuple[list[Vector], list[list[int]], list[float], list[Vector]]:
    """A tapered closed tube hanging from the back of the head; returns coords, faces, each vertex's position t along
    it (0 root, 1 end) and the centreline points where its joints start (plus the end)."""
    head = bones["head"]
    origin = head.head_local + (head.tail_local - head.head_local) * spec["root_at_head_bone"]
    skin_only = [list(mesh.polygons[f].vertices) for f in skin_faces(mesh)]
    tree = BVHTree.FromPolygons([v.co for v in mesh.vertices], skin_only)
    back, down = Vector((0, 1, 0)), Vector((0, 0, -1))
    hit, *_ = tree.ray_cast(origin, back)
    if hit is None:
        fail("the ray to the back of the head missed the body")

    def centre(t: float) -> Vector:
        return hit + back * (spec["out_m"] * math.sin(math.pi * t / 2) - spec["radius_root_m"] / 2) + down * (spec["length_m"] * t)

    coords, ts, polys = [], [], []
    n, m = spec["sides"], spec["rings"]
    side = Vector((1, 0, 0))
    for k in range(m):
        t = k / (m - 1)
        tangent = (centre(min(t + 1e-3, 1)) - centre(max(t - 1e-3, 0))).normalized()
        up = tangent.cross(side).normalized()
        r = spec["radius_root_m"] + (spec["radius_end_m"] - spec["radius_root_m"]) * t
        for j in range(n):
            a = 2 * math.pi * j / n
            coords.append(centre(t) + (side * math.cos(a) + up * math.sin(a)) * r)
            ts.append(t)
    for k in range(m - 1):
        for j in range(n):
            a, b = k * n + j, k * n + (j + 1) % n
            polys.append([a, b, b + n, a + n])
    for k, t in ((0, 0.0), (m - 1, 1.0)):
        coords.append(centre(t))
        ts.append(t)
        c = len(coords) - 1
        ring = [k * n + j for j in range(n)]
        for j in range(n):
            pair = [ring[j], ring[(j + 1) % n]]
            polys.append([c, pair[1], pair[0]] if k == 0 else [c, pair[0], pair[1]])
    joints = [centre(i / spec["joints"]) for i in range(spec["joints"] + 1)]
    return coords, polys, ts, joints


def closed_pieces(coords, polys) -> int:
    bm = bmesh.new()
    vs = [bm.verts.new(c) for c in coords]
    for p in polys:
        bm.faces.new([vs[i] for i in p])
    bad = sum(1 for e in bm.edges if len(e.link_faces) != 2)
    bm.free()
    if bad:
        fail(f"a hair piece is not closed: {bad} edges without exactly two faces")
    return len(polys)


def read_glb(raw: bytes) -> tuple[dict, int]:
    n = struct.unpack_from("<I", raw, 12)[0]
    return json.loads(raw[20 : 20 + n]), 20 + n + 8


def joints_of(raw: bytes) -> tuple[dict[str, np.ndarray], dict[str, str]]:
    gltf, start = read_glb(raw)
    skin_def = gltf["skins"][0]
    acc = gltf["accessors"][skin_def["inverseBindMatrices"]]
    view = gltf["bufferViews"][acc["bufferView"]]
    ibm = np.frombuffer(raw, "<f4", acc["count"] * 16, start + view.get("byteOffset", 0) + acc.get("byteOffset", 0))
    names = [gltf["nodes"][j]["name"] for j in skin_def["joints"]]
    parent = {gltf["nodes"][c]["name"]: node["name"] for node in gltf["nodes"] for c in node.get("children", [])}
    return {n: ibm[16 * i : 16 * i + 16] for i, n in enumerate(names)}, parent


body_joints, _ = joints_of((OUT / "human-base.glb").read_bytes())
body_sha = hashlib.sha256((OUT / "human-base.glb").read_bytes()).hexdigest()

# --- The body's colliders, measured: the head as a sphere fitted to the scalp; neck and chest as capsules on their
# bones, each inscribed in the skin. A collider standing out of the skin holds a resting spring off the body: the chest
# capsule sized by the median skin distance (13–16 cm — the torso is wider than deep) had every test tail 7.6–9.9 cm
# inside it at rest, swinging 23–45° with nothing moving (2026-12-13).
SKIN_TREE = BVHTree.FromPolygons([v.co for v in mesh.vertices], [list(mesh.polygons[f].vertices) for f in skin_faces(mesh)])
RAY_FROM_M = 1.0  # rays start this far out: past any part of the body, so their first hit is the outer skin


def inscribed_radius(a: Vector, b: Vector) -> float:
    """The distance from segment a–b to the nearest outer skin across it: rays from far outside, aimed at points along
    the segment from every side, hit the outer skin first (a mouth or eye cavity inside can't count). Sampled at
    HAIR['collider_samples'] points along it and as many directions round it."""
    axis = (b - a).normalized()
    side = axis.orthogonal().normalized()
    n = HAIR["collider_samples"]
    nearest = math.inf
    for i in range(n):
        p = a.lerp(b, (i + 0.5) / n)
        for k in range(n):
            d = side.copy()
            d.rotate(Matrix.Rotation(2 * math.pi * k / n, 3, axis))
            hit, *_ = SKIN_TREE.ray_cast(p + d * RAY_FROM_M, -d)
            if hit is not None:
                nearest = min(nearest, (hit - p).length)
    if not math.isfinite(nearest):
        fail("no ray reached the skin round a collider's bone")
    return nearest


def scalp_sphere(faces: list[list]) -> tuple[Vector, float]:
    """Least-squares sphere through the scalp's vertices: the surface hair rests on. (Every head-weighted vertex gave
    13.5 cm on the template — jaw, chin and neck top included.)"""
    pts = np.array([at(v)[0] for v in sorted({v for p in faces for v in p}, key=str)])
    a = np.c_[2 * pts, np.ones(len(pts))]
    sol, *_ = np.linalg.lstsq(a, (pts**2).sum(1), rcond=None)
    centre = sol[:3]
    return Vector(centre), float(math.sqrt(sol[3] + centre @ centre))


head_centre, head_radius = scalp_sphere(max(scalps.values(), key=len))
colliders = {
    "head": {"sphere": {"centre": list(head_centre), "radius": head_radius}},
    "neck_01": {"capsule": {"from": list(bones["neck_01"].head_local), "to": list(bones["head"].head_local),
                            "radius": inscribed_radius(bones["neck_01"].head_local, bones["head"].head_local)}},
    "spine_03": {"capsule": {"from": list(bones["spine_03"].head_local), "to": list(bones["neck_01"].head_local),
                             "radius": inscribed_radius(bones["spine_03"].head_local, bones["neck_01"].head_local)}},
}
(OUT / "colliders.json").write_text(json.dumps({"space": "rest, armature (metres, Z up)", "colliders": colliders}, indent=2) + "\n")
metrics["colliders_radius_m"] = {k: round(next(iter(v.values()))["radius"], 4) for k, v in colliders.items()}

material = srgb_material("hair", HAIR["colour_srgb"])
for name, style in HAIR["styles"].items():
    coords, polys = shell(scalps[name], style)
    weights = [{"head": 1.0} for _ in coords]
    extra: list[str] = []
    spec = style.get("tail")
    if spec:
        tc, tp, ts, tj = tail_geometry(spec)
        extra = [f"hair_tail_{i + 1:02d}" for i in range(spec["joints"] + 1)]
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode="EDIT")
        parent = arm.data.edit_bones["head"]
        for i, jname in enumerate(extra):
            eb = arm.data.edit_bones.new(jname)
            eb.head = tj[i]
            eb.tail = tj[i + 1] if i + 1 < len(tj) else tj[i] + Vector((0, 0, -0.03))
            eb.parent = parent
            eb.use_connect = False
            eb.use_deform = i < spec["joints"]  # the last is the chain's end node (VRM: a tail only)
            parent = eb
        bpy.ops.object.mode_set(mode="OBJECT")
        # Weights along the tube: tent functions between the head (t = 0) and each deforming joint's middle.
        nodes = [("head", 0.0)] + [(extra[i], (i + 0.5) / spec["joints"]) for i in range(spec["joints"])]
        offset = len(coords)
        coords += tc
        polys += [[i + offset for i in p] for p in tp]
        for t in ts:
            w: dict[str, float] = {}
            for (a, ta), (b, tb) in zip(nodes, nodes[1:]):
                if ta <= t <= tb:
                    u = (t - ta) / (tb - ta)
                    w = {a: 1 - u, b: u}
            weights.append({k: x for k, x in (w or {nodes[-1][0]: 1.0}).items() if x > 0})
    closed_pieces(coords, polys)
    hmesh = bpy.data.meshes.new(name)
    hmesh.from_pydata(coords, [], polys)
    for p in hmesh.polygons:
        p.use_smooth = True
    hmesh.materials.append(material)
    hair = bpy.data.objects.new(name, hmesh)
    bpy.context.scene.collection.objects.link(hair)
    for i, w in enumerate(weights):
        for g, x in w.items():
            (hair.vertex_groups.get(g) or hair.vertex_groups.new(name=g)).add([i], x, "REPLACE")
    hair.parent = arm
    hair.modifiers.new("skeleton", "ARMATURE").object = arm

    piece_dir = OUT / "pieces" / name
    piece_dir.mkdir(parents=True, exist_ok=True)
    for o in bpy.context.scene.objects:
        o.select_set(o in (hair, arm))
    bpy.ops.export_scene.gltf(
        filepath=str(piece_dir / f"{name}.glb"), export_format="GLB", use_selection=True, export_yup=True,
        export_apply=False, export_skins=True, export_morph=False, export_animations=False,
        export_influence_nb=CFG["influence_cap"],
    )
    joints, parents = joints_of((piece_dir / f"{name}.glb").read_bytes())
    if set(joints) != set(body_joints) | set(extra):
        fail(f"{name}: joints {sorted(set(joints) ^ (set(body_joints) | set(extra)))} differ from the body's plus its own")
    gap = max(float(np.abs(joints[j] - body_joints[j]).max()) for j in body_joints)
    if gap != 0.0:
        fail(f"{name}: the shared joints' inverse binds differ from the body's by up to {gap}")
    if extra and parents.get(extra[0]) != "head":
        fail(f"{name}: its chain hangs from {parents.get(extra[0])!r}, not 'head'")
    info = {
        "slot": "hair",
        "name": name,
        # Joey, 2026-12-13: test fixtures, "not something we can ever approve for actual game quality".
        "test_only": style["test_only"],
        "body_glb_sha256": body_sha,
        "joints_of_its_own": [{"name": j, "parent": parents[j]} for j in extra],
        "attach_to": "head" if extra else None,
        "spring": None if not extra else {
            "format": "VRMC_springBone 1.0 joint settings",
            "joints": extra,
            "settings": spec["spring"],
            "settings_note": "null until tuned on the running springs (piece 3); stepped at a fixed rate",
            "collider_groups": sorted(colliders),
        },
        "triangles": sum(len(p) - 2 for p in polys),
        "scalp_faces": len(scalps[name]),
    }
    (piece_dir / "piece.json").write_text(json.dumps(info, indent=2) + "\n")
    metrics[name] = {"triangles": info["triangles"], "joints_of_its_own": len(extra)}

bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "human-base-pieces.blend"))
print("HAIR OK", json.dumps(metrics))
