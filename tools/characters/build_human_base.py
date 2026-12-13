"""Build the human base (rough first build, docs/characters/human-base.md §7) from MakeHuman's hm08 data (CC0).

Headless Blender, once per test body (one fresh Blender per file):
  blender --background --factory-startup --python-exit-code 1 --python build_human_base.py -- human_base.json BODY

The base defines no subject (docs/characters/human-base.md); BODY names one of the config's test_bodies, whose
MakeHuman macro settings reshape hm08 before anything is placed on it. Writes human-base.blend, human-base.glb and
build.json (metrics) to output_dir/BODY, then reads the GLB back and checks it. Any failed check stops the build with
"FAILED: ...".
"""

import gzip
import json
import math
import struct
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector


def fail(message: str) -> None:
    raise SystemExit(f"FAILED: {message}")


# Factory startup still brings its cube, camera and light; start from an empty scene so nothing else is saved.
bpy.ops.wm.read_factory_settings(use_empty=True)
ARGV = sys.argv[sys.argv.index("--") + 1 :]
CONFIG_PATH = Path(ARGV[0]).resolve()
CFG = json.loads(CONFIG_PATH.read_text())
BODY = ARGV[1]
if BODY not in CFG["test_bodies"]:
    fail(f"unknown test body {BODY!r}; the config has {sorted(CFG['test_bodies'])}")
DATA = Path(CFG["source"]["mpfb_data"]).expanduser()
OUT = Path(CFG["output_dir"]).expanduser() / BODY
OUT.mkdir(parents=True, exist_ok=True)
metrics: dict = {"config": str(CONFIG_PATH), "mpfb_commit": CFG["source"]["mpfb_commit"], "body": BODY}

# --- hm08, read by our own parser: weights and targets address hm08's vertex indices, which an importer may reorder.
verts: list[tuple[float, float, float]] = []
uvs: list[tuple[float, float]] = []
faces: list[tuple[str, list[int], list[int]]] = []
group = ""
for line in (DATA / "3dobjs/base.obj").read_text().splitlines():
    p = line.split()
    if not p:
        continue
    if p[0] == "v":
        verts.append((float(p[1]), float(p[2]), float(p[3])))
    elif p[0] == "vt":
        uvs.append((float(p[1]), float(p[2])))
    elif p[0] in ("g", "o"):
        group = " ".join(p[1:])
    elif p[0] == "f":
        vi, ti = [], []
        for token in p[1:]:
            parts = token.split("/")
            vi.append(int(parts[0]) - 1)
            ti.append(int(parts[1]) - 1 if len(parts) > 1 and parts[1] else -1)
        faces.append((group, vi, ti))

vertex_groups = json.loads((DATA / "mesh_metadata/basemesh_vertex_groups.json").read_text())


def read_target(path: Path) -> list[tuple[int, float, float, float]]:
    """A MakeHuman target: lines "index dx dy dz" in base.obj's own axes (MPFB docs target.md)."""
    out = []
    with gzip.open(path, "rt") as f:
        for line in f:
            p = line.strip().split(" ")
            if len(p) >= 4 and not p[0].startswith(("#", '"')):
                out.append((int(p[0]), float(p[1]), float(p[2]), float(p[3])))
    return out


# --- The body's shape: MakeHuman's macro targets, blended by our own implementation of the rule read in MPFB's
# targetservice.py (each macro interpolated between its named ends; a target's weight is the product of its
# components' weights; weights at or under the cutoff dropped). Breast targets are weighted by the female share,
# which MPFB leaves out (its own comment).
MACRO = json.loads((DATA / CFG["source"]["macro"]).read_text())["macrotargets"]
body_settings = CFG["test_bodies"][BODY]
macro = None if body_settings is None else {**CFG["macro_defaults"], **body_settings}


def macro_components(name: str, value: float) -> list[tuple[str, float]]:
    out = []
    for part in MACRO[name]["parts"]:
        if part["lowest"] < value < part["highest"]:
            t = (value - part["lowest"]) / (part["highest"] - part["lowest"])
            if part["low"]:
                out.append((part["low"], 1 - t))
            if part["high"]:
                out.append((part["high"], t))
    return out


def macro_stack(m: dict) -> list[tuple[str, float]]:
    c = {k: macro_components(k, m[k]) for k in MACRO}
    stack = []
    for race, rw in sorted(m["race"].items()):
        for a, aw in c["age"]:
            for g, gw in c["gender"]:
                stack.append((f"macrodetails/{race}-{g}-{a}", rw * gw * aw))
    for g, gw in c["gender"]:
        for a, aw in c["age"]:
            for mu, mw in c["muscle"]:
                for w, ww in c["weight"]:
                    base = gw * aw * mw * ww
                    stack.append((f"macrodetails/universal-{g}-{a}-{mu}-{w}", base))
                    for h, hw in c["height"]:
                        stack.append((f"macrodetails/height/{g}-{a}-{mu}-{w}-{h}", base * hw))
                    for p, pw in c["proportions"]:
                        stack.append((f"macrodetails/proportions/{g}-{a}-{mu}-{w}-{p}", base * pw))
                    if g == "female":
                        for cu, cw in c["cupsize"]:
                            for fi, fw in c["firmness"]:
                                if (cu, fi) != ("averagecup", "averagefirmness"):  # MPFB: no such target
                                    stack.append((f"breast/{g}-{a}-{mu}-{w}-{cu}-{fi}", base * cw * fw))
    return [(n, w) for n, w in stack if w > CFG["macro_cutoff"]]


stack = macro_stack(macro) if macro else []
shaped = [list(v) for v in verts]
for name, w in stack:
    path = DATA / "targets" / f"{name}.target.gz"
    if not path.exists():
        fail(f"macro target {name} not in the data")
    for i, dx, dy, dz in read_target(path):
        shaped[i][0] += w * dx
        shaped[i][1] += w * dy
        shaped[i][2] += w * dz
verts = [tuple(v) for v in shaped]
metrics["macro"] = macro
metrics["macro_stack"] = [[n, round(w, 4)] for n, w in stack]


def group_indices(name: str) -> list[int]:
    return [i for a, b in vertex_groups[name] for i in range(a, b + 1)]


def mean_mh(indices: list[int]) -> tuple[float, float, float]:
    n = len(indices)
    return tuple(sum(verts[i][k] for i in indices) / n for k in range(3))


# --- Units and axes. hm08 is Y-up, facing +Z, its left on +X, in decimetres. Blender: Z-up, facing -Y, left on +X,
# metres (unit_scale_m), the joint-ground cube at Z = 0. No height is chosen: it comes from the body's shape.
ground_y = mean_mh(group_indices("joint-ground"))[1]
body_indices = group_indices("body")
SCALE = CFG["unit_scale_m"]
metrics["height_m"] = round((max(verts[i][1] for i in body_indices) - ground_y) * SCALE, 4)
metrics["lowest_point_m"] = round((min(verts[i][1] for i in body_indices) - ground_y) * SCALE, 4)


def to_blender(p) -> Vector:
    return Vector((p[0] * SCALE, -p[2] * SCALE, (p[1] - ground_y) * SCALE))


def offset_to_blender(d) -> Vector:
    return Vector((d[0] * SCALE, -d[2] * SCALE, d[1] * SCALE))


# --- The mesh: the configured pieces only, vertices renumbered in face order (deterministic).
pieces = CFG["pieces"]
kept = [f for f in faces if f[0] in pieces]
missing = sorted(set(pieces) - {f[0] for f in kept})
if missing:
    fail(f"pieces not in base.obj: {missing}")
vmap: dict[int, int] = {}
for _, vi, _ in kept:
    for i in vi:
        vmap.setdefault(i, len(vmap))
coords = [None] * len(vmap)
for old, new in vmap.items():
    coords[new] = to_blender(verts[old])

# Body closed check, on the body piece alone (it must stay one closed surface for hide masks and weights).
edge_faces: dict[tuple[int, int], int] = {}
for g, vi, _ in kept:
    if g != "body":
        continue
    for k in range(len(vi)):
        a, b = vi[k], vi[(k + 1) % len(vi)]
        edge_faces[(min(a, b), max(a, b))] = edge_faces.get((min(a, b), max(a, b)), 0) + 1
open_or_nonmanifold = sum(1 for c in edge_faces.values() if c != 2)
if open_or_nonmanifold:
    fail(f"body has {open_or_nonmanifold} open or non-manifold edges")

mesh = bpy.data.meshes.new("human_base")
mesh.from_pydata(coords, [], [[vmap[i] for i in vi] for _, vi, _ in kept])
uv_layer = mesh.uv_layers.new(name="UVMap")
loop = 0
for _, vi, ti in kept:
    for t in ti:
        uv_layer.data[loop].uv = uvs[t] if t >= 0 else (0.0, 0.0)
        loop += 1
obj = bpy.data.objects.new("human_base", mesh)
bpy.context.scene.collection.objects.link(obj)
for poly in mesh.polygons:
    poly.use_smooth = True

# Orientation gates without thresholds: the left eye on +X, the face toward -Y.
left_eye = mean_mh(group_indices("helper-l-eye"))
if to_blender(left_eye).x <= 0:
    fail("helper-l-eye is not on +X: the axis mapping is wrong")
eye_centre = {side: to_blender(mean_mh(group_indices(f"helper-{side}-eye"))) for side in ("l", "r")}
nose_front = min(coords[vmap[i]].y for i in body_indices)
if nose_front >= eye_centre["l"].y:
    fail("the body's frontmost point is not in front of the eyes: the face does not look toward -Y")


# --- Materials: one per zone, flat placeholder colours (config), eyes painted by angle from their forward axis.
def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


materials = {}
for name, srgb in CFG["colours_srgb"].items():
    mat = bpy.data.materials.new(name)
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    linear = (*[srgb_to_linear(c) for c in srgb], 1.0)
    bsdf.inputs["Base Color"].default_value = linear
    # Workbench review renders draw the viewport colour, not the node tree; keep the two equal.
    mat.diffuse_color = linear
    bsdf.inputs["Roughness"].default_value = 0.6
    # Only the body is a closed surface; teeth, tongue and lashes are open sheets seen from both sides.
    mat.use_backface_culling = name in ("skin", "eye_white", "iris", "pupil")
    mesh.materials.append(mat)
    materials[name] = len(mesh.materials) - 1

iris_cos = math.cos(math.radians(CFG["eye_paint_deg"]["iris"]))
pupil_cos = math.cos(math.radians(CFG["eye_paint_deg"]["pupil"]))
forward = Vector((0, -1, 0))
counts: dict[str, int] = {}
for poly, (g, vi, _) in zip(mesh.polygons, kept):
    zone = pieces[g]
    if zone == "eye":
        side = "l" if "-l-" in g else "r"
        direction = (Vector(poly.center) - eye_centre[side]).normalized()
        dot = direction.dot(forward)
        zone = "pupil" if dot >= pupil_cos else "iris" if dot >= iris_cos else "eye_white"
    poly.material_index = materials[zone]
    counts[zone] = counts.get(zone, 0) + 1
metrics["faces_per_zone"] = dict(sorted(counts.items()))

# --- Face shapes: hm08 expression units, which come per face type (african, asian, caucasian); blended by the body's
# own race mix, normalised, so no face type is chosen for the base (the template body uses the defaults' mix).
obj.shape_key_add(name="Basis", from_mix=False)
units = DATA / CFG["source"]["expression_units"]
race_mix = (macro or CFG["macro_defaults"])["race"]
race_total = sum(race_mix.values())
metrics["shapes"] = {}
for shape, targets in CFG["shapes"].items():
    key = obj.shape_key_add(name=shape, from_mix=False)
    moved: set[int] = set()
    for target in targets:
        for race, rw in sorted(race_mix.items()):
            for i, dx, dy, dz in read_target(units / race / f"{target}.target.gz"):
                if i in vmap:
                    key.data[vmap[i]].co += offset_to_blender((dx, dy, dz)) * (rw / race_total)
                    moved.add(i)
    key.value = 0.0
    metrics["shapes"][shape] = len(moved)

# --- Skeleton: MakeHuman's game_engine rig (the Unreal mannequin layout), joints placed from hm08's joint cubes.
rig = json.loads((DATA / CFG["source"]["rig"]).read_text())
rig_bones = rig["bones"] if "bones" in rig else {k: v for k, v in rig.items() if isinstance(v, dict)}
names = {n: n.lower() for n in rig_bones}
if len(set(names.values())) != len(names):
    fail("lower-casing joint names made two joints share a name")


def place(spec: dict) -> Vector:
    if "offset" in spec:
        fail("rig position offsets are not implemented")
    s = spec["strategy"]
    if s == "CUBE":
        return to_blender(mean_mh(group_indices(spec["cube_name"])))
    if s == "MEAN":
        return to_blender(mean_mh(spec["vertex_indices"]))
    if s == "VERTEX":
        return to_blender(verts[spec["vertex_index"]])
    if s == "XYZ":
        a, b, c = (to_blender(verts[i]) for i in spec["vertex_indices"])
        return Vector((a.x, b.y, c.z))
    fail(f"unknown position strategy {s}")


# MPFB's default_position is its fallback for the same point, at its own scale (0.1) without the ground shift: a
# cross-check of our axes. Reported, not gated — the fallbacks were recorded on a reshaped human (signs and layout
# agree with ours; feet ~4 cm wider here, measured 2026-12-13), and joint-ground's is the origin.
gaps = []
for bone, spec in ((n, b[e]) for n, b in sorted(rig_bones.items()) for e in ("head", "tail")):
    ours = place(spec) / SCALE * 0.1 + Vector((0, 0, ground_y * 0.1))
    gaps.append(((ours - Vector(spec["default_position"])).length, bone))
gaps.sort()
metrics["mpfb_default_position_gap_m"] = {
    "median": round(gaps[len(gaps) // 2][0], 6),
    "worst": [round(gaps[-1][0], 6), gaps[-1][1]],
}

arm_data = bpy.data.armatures.new("skeleton")
arm = bpy.data.objects.new("skeleton", arm_data)
bpy.context.scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode="EDIT")
for name in sorted(rig_bones):
    eb = arm_data.edit_bones.new(names[name])
    eb.head = place(rig_bones[name]["head"])
    eb.tail = place(rig_bones[name]["tail"])
    eb.roll = rig_bones[name]["roll"]
    eb.use_deform = True
for name in sorted(rig_bones):
    parent = rig_bones[name]["parent"]
    eb = arm_data.edit_bones[names[name]]
    eb.use_connect = False
    if parent:
        eb.parent = arm_data.edit_bones[names[parent]]
bpy.ops.object.mode_set(mode="OBJECT")
metrics["joints"] = len(arm_data.bones)
if metrics["joints"] != len(rig_bones):
    fail(f"{len(rig_bones) - metrics['joints']} joints lost on leaving edit mode (zero length?)")


# --- Weights: MakeHuman's game_engine weights (summed when a vertex appears twice), then the soft cap.
def soft_cap(weights: list[tuple[str, float]], k: int) -> list[tuple[str, float]]:
    """w_i' = max(0, w_i - w_(k+1)), renormalised — continuous across rank swaps (blender-game-characters §3)."""
    ws = sorted(weights, key=lambda t: (-t[1], t[0]))
    if len(ws) > k:
        floor = ws[k][1]
        ws = [(g, w - floor) for g, w in ws[:k] if w - floor > 0] or ws[:k]
    total = sum(w for _, w in ws)
    return [(g, w / total) for g, w in ws]


weights_file = json.loads((DATA / CFG["source"]["weights"]).read_text())["weights"]
per_vertex: dict[int, dict[str, float]] = {}
for bone, pairs in weights_file.items():
    if bone not in names:
        fail(f"weight group {bone} has no joint")
    for i, w in pairs:
        if i in vmap:
            d = per_vertex.setdefault(vmap[i], {})
            d[names[bone]] = d.get(names[bone], 0.0) + w
unweighted = len(vmap) - len(per_vertex)
if unweighted:
    fail(f"{unweighted} vertices have no weights")
groups = {n: obj.vertex_groups.new(name=n) for n in sorted(names.values())}
over_cap = 0
for v in range(len(vmap)):
    ws = list(per_vertex[v].items())
    over_cap += len(ws) > CFG["influence_cap"]
    for g, w in soft_cap(ws, CFG["influence_cap"]):
        groups[g].add([v], w, "REPLACE")
metrics["vertices_over_cap_before_soft_cap"] = over_cap

obj.parent = arm
modifier = obj.modifiers.new("skeleton", "ARMATURE")
modifier.object = arm

check = mesh.copy()
if check.validate(verbose=True):
    fail("Mesh.validate found and corrected problems")
bpy.data.meshes.remove(check)

metrics["vertices"] = len(mesh.vertices)
metrics["triangles"] = sum(len(p.vertices) - 2 for p in mesh.polygons)
metrics["body_triangles"] = sum(len(vi) - 2 for g, vi, _ in kept if g == "body")

# --- Save and export.
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "human-base.blend"))
for o in bpy.context.scene.objects:
    o.select_set(o in (obj, arm))
wanted = {
    "filepath": str(OUT / "human-base.glb"),
    "export_format": "GLB",
    "use_selection": True,
    "export_yup": True,
    "export_apply": False,
    "export_skins": True,
    "export_morph": True,
    "export_morph_normal": True,
    "export_animations": False,
    "export_influence_nb": CFG["influence_cap"],
}
known = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
unknown = [k for k in wanted if k not in known]
if unknown:
    fail(f"glTF exporter has no option(s) {unknown}")
bpy.ops.export_scene.gltf(**wanted)

# --- Read the GLB back: what ships is what gets checked.
raw = (OUT / "human-base.glb").read_bytes()
if raw[:4] != b"glTF":
    fail("not a GLB")
json_len = struct.unpack_from("<I", raw, 12)[0]
gltf = json.loads(raw[20 : 20 + json_len])
bin_start = 20 + json_len + 8
skin_names = sorted(gltf["nodes"][j]["name"] for j in gltf["skins"][0]["joints"])
if skin_names != sorted(names.values()):
    fail(f"GLB joints differ from the rig: {sorted(set(skin_names) ^ set(names.values()))}")
if len(gltf["meshes"]) != 1 or len(gltf["skins"]) != 1:
    fail(f"GLB has {len(gltf['meshes'])} meshes and {len(gltf['skins'])} skins, expected 1 and 1")
gltf_mesh = gltf["meshes"][0]
target_names = (gltf_mesh.get("extras") or {}).get("targetNames")
if target_names != list(CFG["shapes"]):
    fail(f"GLB shape names {target_names} differ from {list(CFG['shapes'])}")
if any(w != 0 for w in gltf_mesh.get("weights", [])):
    fail(f"GLB default shape weights are not all zero: {gltf_mesh['weights']}")
COMPONENT = {5126: ("f", 4, None), 5121: ("B", 1, 255), 5123: ("H", 2, 65535)}
worst_sum, tolerance = 0.0, 0.0
for prim in gltf_mesh["primitives"]:
    if "JOINTS_1" in prim["attributes"]:
        fail("more than 4 influences reached the GLB")
    acc = gltf["accessors"][prim["attributes"]["WEIGHTS_0"]]
    view = gltf["bufferViews"][acc["bufferView"]]
    fmt, size, norm = COMPONENT[acc["componentType"]]
    # Four stored components, each rounded by at most half a step (floats: single-precision rounding).
    tolerance = max(tolerance, 4 * 0.5 / norm if norm else 4 * 2.0**-24)
    start = bin_start + view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = view.get("byteStride", 4 * size)
    for n in range(acc["count"]):
        vals = struct.unpack_from(f"<4{fmt}", raw, start + n * stride)
        total = sum(vals) / (norm or 1)
        worst_sum = max(worst_sum, abs(total - 1))
metrics["glb_worst_weight_sum_error"] = worst_sum
if worst_sum > tolerance:
    fail(f"GLB weights sum off 1 by {worst_sum}, more than storage rounding allows ({tolerance})")
metrics["glb_primitives"] = len(gltf_mesh["primitives"])
metrics["glb_bytes"] = len(raw)
(OUT / "build.json").write_text(json.dumps(metrics, indent=2) + "\n")
print("BUILD OK", json.dumps(metrics))
