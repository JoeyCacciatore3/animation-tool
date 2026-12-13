"""Build our own garments for the human base from the body's surface (docs/characters/human-base.md §6–§7, piece 2a).

Headless Blender, after build_human_base.py for the same test body:
  blender --background --factory-startup --python-exit-code 1 --python build_human_base_pieces.py -- human_base.json BODY

Each garment is the body's surface where it goes, lifted off the skin along the body's normals by its layer's
clearance; its openings (hem, cuffs, neck, waist) are the sheet's open edges. It copies the body's weights vertex for
vertex, so it bends exactly as the skin under it, and an outer layer stays outside an inner one in every pose. It hides the body faces it covers, back from every opening by the hide margin, as a mask in the
body's UV space (meshopt and importers reorder triangles; UVs travel with their vertices). Writes pieces/<name>/
(<name>.glb, <name>-hide.png, piece.json) and human-base-pieces.blend for review; every check failing stops the build.
"""

import hashlib
import json
import struct
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
import loose_garment as lg  # noqa: E402  (beside this script; Blender doesn't put a script's folder on the path)


def fail(message: str) -> None:
    raise SystemExit(f"FAILED: {message}")


ARGV = sys.argv[sys.argv.index("--") + 1 :]
CFG = json.loads(Path(ARGV[0]).resolve().read_text())
if ARGV[1] not in CFG["test_bodies"]:
    fail(f"unknown test body {ARGV[1]!r}")
OUT = Path(CFG["output_dir"]).expanduser() / ARGV[1]
TEMPLATE = Path(CFG["output_dir"]).expanduser() / "template" / "human-base.blend"
GARMENTS = CFG["garments"]


def load(path: Path):
    """Open a build; bind the names the rules below read."""
    global body, arm, mesh, body_faces, group_names, uv_layer
    bpy.ops.wm.open_mainfile(filepath=str(path))
    body = bpy.data.objects["human_base"]
    arm = bpy.data.objects["skeleton"]
    mesh = body.data
    skin = mesh.materials.find("skin")
    body_faces = [p.index for p in mesh.polygons if p.material_index == skin]
    group_names = [g.name for g in body.vertex_groups]
    uv_layer = mesh.uv_layers["UVMap"].data


if not TEMPLATE.exists():
    fail(f"the template body is not built yet ({TEMPLATE}): garments are decided on it")
load(TEMPLATE)

def ring_near(point: Vector, normal: Vector, label: str) -> set[tuple[int, int]]:
    """The closed edge ring of the body nearest a cut (a plane through `point`, facing `normal`) and wrapped round it.

    hm08 is all quads: an edge ring continues through each 4-edge vertex by the edge that shares no face with the one it
    came from, and is closed when it returns to its start. Candidates start from body edges lying across the cut's
    direction within the search window; the score is the ring's mean distance from the plane plus its centre's distance
    from `point`, so a ring round another limb at the same height loses. A cut along a plane crossed hm08's rings at
    a slant and left a stepped neckline (all test bodies, 2026-12-13); a ring is the mesh's own line.
    """
    face_set = set(body_faces)
    window = GARMENTS["ring_search_window_m"]
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    on_body = {e for e in bm.edges if e.link_faces and all(f.index in face_set for f in e.link_faces)}
    best, seen = None, set()
    for start in sorted(on_body, key=lambda e: e.index):
        a, b = start.verts
        mid, direction = (a.co + b.co) / 2, (b.co - a.co).normalized()
        if abs((mid - point).dot(normal)) > window or abs(direction.dot(normal)) > 0.5 or start.index in seen:
            continue
        ring, edge, vert, closed = [start], start, b, False
        while len(vert.link_edges) == 4:
            faces_of = set(edge.link_faces)
            nxt = [e for e in vert.link_edges if e is not edge and not (set(e.link_faces) & faces_of)]
            if len(nxt) != 1:
                break
            edge = nxt[0]
            if edge is start:
                closed = True
                break
            ring.append(edge)
            vert = edge.other_vert(vert)
        seen.update(e.index for e in ring)
        if not closed or not all(e in on_body for e in ring):
            continue
        pts = [v.co for e in ring for v in e.verts]
        centre = sum(pts, Vector()) / len(pts)
        score = sum(abs((p - point).dot(normal)) for p in pts) / len(pts) + (centre - point).length
        if best is None or score < best[0]:
            best = (score, {(min(e.verts[0].index, e.verts[1].index), max(e.verts[0].index, e.verts[1].index)) for e in ring})
    bm.free()
    if best is None:
        fail(f"no closed edge ring of the body near the {label} cut")
    return best[1]


def bone_plane(bone: str, at: float) -> tuple[Vector, Vector]:
    b = arm.data.bones[bone]
    axis = b.tail_local - b.head_local
    return b.head_local + axis * at, axis.normalized()


def cuts_of(spec: dict) -> dict[str, tuple[Vector, Vector]]:
    """Each opening's cut as (point, normal): level at a height above the pelvis joint, or across a bone at a fraction
    along it — once per side when per_side."""
    pelvis = arm.data.bones["pelvis"].head_local
    cuts: dict[str, tuple[Vector, Vector]] = {}
    for o in spec["openings"]:
        if "level_above_pelvis_m" in o:
            cuts[o["name"]] = (Vector((0.0, pelvis.y, pelvis.z + o["level_above_pelvis_m"])), Vector((0, 0, 1)))
        elif o.get("per_side"):
            for side in ("l", "r"):
                cuts[f"{o['name']}_{side}"] = bone_plane(f"{o['across_bone']}_{side}", o["at"])
        else:
            cuts[o["name"]] = bone_plane(o["across_bone"], o["at"])
    return cuts


def select(spec: dict) -> tuple[list[int], list[int]]:
    """The faces a garment covers and the body faces it hides: the region between its rings, flooded from the body
    face nearest its fill_from joint without crossing a ring edge."""
    cuts = cuts_of(spec)
    walls: set[tuple[int, int]] = set()
    for label, (point, normal) in cuts.items():
        walls |= ring_near(point, normal, label)
    face_set = set(body_faces)
    by_edge: dict[tuple[int, int], list[int]] = {}
    for f in body_faces:
        vs = mesh.polygons[f].vertices
        for k in range(len(vs)):
            by_edge.setdefault((min(vs[k], vs[k - 1]), max(vs[k], vs[k - 1])), []).append(f)
    inside = arm.data.bones[spec["fill_from"]].head_local
    seed = min(body_faces, key=lambda f: (Vector(mesh.polygons[f].center) - inside).length)
    region, stack = set(), [seed]
    while stack:
        f = stack.pop()
        if f in region:
            continue
        region.add(f)
        vs = mesh.polygons[f].vertices
        for k in range(len(vs)):
            e = (min(vs[k], vs[k - 1]), max(vs[k], vs[k - 1]))
            if e not in walls:
                stack.extend(g for g in by_edge[e] if g in face_set and g not in region)
    if len(region) > len(body_faces) // 2:
        fail(f"the rings don't enclose the garment: the flood from {spec['fill_from']} reached {len(region)} of "
             f"{len(body_faces)} faces")
    chosen = sorted(region)
    # Hidden: covered faces whose every corner is at least the margin from the top's open edges.
    edge_uses: dict[tuple[int, int], int] = {}
    for f in chosen:
        vs = mesh.polygons[f].vertices
        for k in range(len(vs)):
            e = (min(vs[k], vs[k - 1]), max(vs[k], vs[k - 1]))
            edge_uses[e] = edge_uses.get(e, 0) + 1
    rim = np.array([mesh.vertices[v].co for v in sorted({v for e, n in edge_uses.items() if n == 1 for v in e})])
    covered = {v for f in chosen for v in mesh.polygons[f].vertices}
    far = {v: np.sqrt(((rim - np.array(mesh.vertices[v].co)) ** 2).sum(1)).min() >= GARMENTS["hide_margin_m"]
           for v in covered}
    return chosen, [f for f in chosen if all(far[v] for v in mesh.polygons[f].vertices)]


# Which faces a garment covers is base data on the shared topology: decided once on the template's shape, so every body
# gets the same garment edges and the same hide mask. Cut per body, the planes crossed the reshaped bodies' rings and
# left ragged necklines and cuffs (heavy and male test bodies, 2026-12-13).
selection = {name: select(spec) for name, spec in GARMENTS["pieces"].items()}

# Garments of different slots that cover the same skin are worn together, one over the other: on one layer they would
# lie on the same surface and flicker through each other.
for a, spec_a in GARMENTS["pieces"].items():
    for b, spec_b in GARMENTS["pieces"].items():
        shared = set(selection[a][0]) & set(selection[b][0])
        if a < b and spec_a["slot"] != spec_b["slot"] and shared and spec_a["layer"] == spec_b["layer"]:
            fail(f"{a} and {b} cover {len(shared)} of the same body faces on the same layer {spec_a['layer']}")
template_topology = [tuple(p.vertices) for p in mesh.polygons]
load(OUT / "human-base.blend")
if [tuple(p.vertices) for p in mesh.polygons] != template_topology:
    fail("this body's faces differ from the template's: garments decided on the template would not fit it")
body_glb = (OUT / "human-base.glb").read_bytes()


def read_glb(raw: bytes) -> tuple[dict, int]:
    n = struct.unpack_from("<I", raw, 12)[0]
    return json.loads(raw[20 : 20 + n]), 20 + n + 8


def skin_of(raw: bytes) -> tuple[list[str], np.ndarray]:
    gltf, start = read_glb(raw)
    skin_def = gltf["skins"][0]
    acc = gltf["accessors"][skin_def["inverseBindMatrices"]]
    view = gltf["bufferViews"][acc["bufferView"]]
    offset = start + view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    ibm = np.frombuffer(raw, "<f4", acc["count"] * 16, offset)
    return [gltf["nodes"][j]["name"] for j in skin_def["joints"]], ibm


body_joints, body_ibm = skin_of(body_glb)
metrics: dict = {"body_glb_sha256": hashlib.sha256(body_glb).hexdigest()}


def active(obj) -> None:
    for o in bpy.context.scene.objects:
        o.select_set(o is obj)
    bpy.context.view_layer.objects.active = obj


def region_shape(spec: dict, chosen: list[int]) -> tuple[list[Vector], list[list[int]], dict]:
    """A loose top from the body's own region (its faces between its openings): each vertex moved out by the radius
    its ease adds (girth ease / 2π) — the chest's on the torso, the sleeve's on the arms, blended by arm weight —
    then spanned over the body's hollows (Taubin smoothing)."""
    vmap: dict[int, int] = {}
    for f in chosen:
        for v in mesh.polygons[f].vertices:
            vmap.setdefault(v, len(vmap))
    faces = [[vmap[v] for v in mesh.polygons[f].vertices] for f in chosen]
    chest = spec["ease"]["chest_m"] / (2 * np.pi)
    sleeve = spec["ease"]["sleeve_m"] / (2 * np.pi)
    coords = [Vector()] * len(vmap)
    torso = [False] * len(vmap)
    # Cloth hangs from the chest and shoulder blades down: draping applies below the armpits only (above them the
    # torso narrows into the shoulders, and a point there pushed out to the chest's reach becomes a spike).
    armpit_z = min(arm.data.bones[f"upperarm_{s}"].head_local.z for s in ("l", "r"))
    for old, new in vmap.items():
        v = mesh.vertices[old]
        arm_share = sum(g.weight for g in v.groups if group_names[g.group].startswith(lg.ARM_PREFIXES))
        r = chest + (sleeve - chest) * min(1.0, arm_share) + spec["clearance_m"]
        torso[new] = arm_share < 0.5 and v.co.z < armpit_z
        out = v.normal.copy()
        if torso[new] and out.z < 0:
            # Cloth never tucks up under a bulge: a torso point facing down (under the chest, belly or seat) moves
            # out horizontally; along its own normal it would fold under the points above it.
            out.z = 0.0
            out = out.normalized() if out.length > 1e-6 else Vector((0, 0, 0))
        coords[new] = v.co + out * r
    moved: dict[str, float] = {}

    def stage(label: str, new: list[Vector]) -> list[Vector]:
        k = max(range(len(new)), key=lambda i: (new[i] - coords[i]).length)
        moved[label] = [round((new[k] - coords[k]).length, 3), k]
        return new

    if spec.get("hang"):
        axis_y = arm.data.bones["spine_03"].head_local.y
        coords = stage("hang", lg.hang(coords, torso, axis_y, spec["hang"]["sector_deg"]))
        coords = stage("girdle", lg.girdle(coords, torso, axis_y, spec["hang"]["slab_m"]))
    coords = stage("span", lg.span(coords, faces, spec["span_rounds"]))
    return coords, faces, {"vertex_map": vmap, "largest_move_m_and_vertex": moved}


def loose_piece(name: str, spec: dict, chosen: list[int], hidden: list[int], inner: list):
    """A loose garment with the style's ease: its own rings (trousers) or the body's region lifted and spanned (tops),
    pushed clear of every skin point it hides and of the outer surface of every inner garment under it (garments
    reference §2 steps 3–4), weights by Robust Skin Weights Transfer's match test. Fails when any hidden skin point
    or covered inner-garment point is left uncovered (the fit's own test)."""
    skin_tree = BVHTree.FromPolygons([v.co for v in mesh.vertices], [list(mesh.polygons[f].vertices) for f in body_faces])
    if spec["shape"] == "rings":
        sections = lg.BodySections(body, body_faces)

        def bone(n: str):
            return arm.data.bones[n].head_local.copy(), arm.data.bones[n].tail_local.copy()

        side = 1.0 if arm.data.bones["thigh_l"].head_local.x > 0 else -1.0
        verts, faces, fit = lg.trousers(sections, bone, spec, side)
        vmap = None
    elif spec["shape"] == "region":
        verts, faces, fit = region_shape(spec, chosen)
        vmap = fit.pop("vertex_map")
    else:
        fail(f"{name}: unknown loose shape {spec['shape']!r}")
    under = sorted({v for f in hidden for v in mesh.polygons[f].vertices})
    pts = [mesh.vertices[v].co.copy() for v in under]
    nrm = [mesh.vertices[v].normal.copy() for v in under]
    before = [v.copy() for v in verts]
    fit["clear_rounds"] = lg.clear_body(verts, faces, pts, nrm, skin_tree, spec["clearance_m"])
    fit["clear_largest_move_m"] = round(max((a - b).length for a, b in zip(verts, before)), 3)

    # Inner garments: the points of their outer surface lying over skin this garment hides must be covered too.
    hidden_set = set(hidden)
    covered_inner = 0
    for other in inner:
        om = other.data
        otree = BVHTree.FromPolygons([v.co for v in om.vertices], [list(p.vertices) for p in om.polygons])
        ipts, inrm = [], []
        for v in om.vertices:
            loc, _, i, _ = skin_tree.find_nearest(v.co)
            if loc is not None and body_faces[i] in hidden_set and v.normal.dot(v.co - loc) > 0:
                ipts.append(v.co.copy())
                inrm.append(v.normal.copy())
        before = [v.copy() for v in verts]
        lg.clear_body(verts, faces, ipts, inrm, otree, spec["clearance_m"])
        k = max(range(len(verts)), key=lambda i: (verts[i] - before[i]).length)
        fit[f"over_{other.name}_largest_move_m"] = [round((verts[k] - before[k]).length, 3), k]
        closed = lg.closed_tree(verts, faces)
        left = sum(lg.uncovered(closed, otree, p, n, spec["clearance_m"])[0] for p, n in zip(ipts, inrm))
        if left:
            fail(f"{name}: {left} points of {other.name} under it not covered")
        covered_inner += len(ipts)
    closed = lg.closed_tree(verts, faces)
    left = sum(lg.uncovered(closed, skin_tree, p, n, spec["clearance_m"])[0] for p, n in zip(pts, nrm))
    if left:
        fail(f"{name}: {left} hidden skin points not covered by the cloth")
    fit["skin_points_covered"] = len(pts)
    fit["inner_points_covered"] = covered_inner

    gmesh = bpy.data.meshes.new(name)
    gmesh.from_pydata(verts, [], faces)
    if spec["shape"] == "rings":
        bm = bmesh.new()
        bm.from_mesh(gmesh)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.faces.ensure_lookup_table()
        bm.verts.ensure_lookup_table()
        # Face 0 is on the hip ring: its normal must point away from the hips' centre line (x = 0, the ring's mean y).
        around = spec["rings"]["around"]
        mid_y = sum(bm.verts[i].co.y for i in range(around)) / around
        centre = bm.faces[0].calc_center_median()
        if bm.faces[0].normal.dot(Vector((centre.x, centre.y - mid_y, 0))) < 0:
            bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bm.to_mesh(gmesh)
        bm.free()
    for p in gmesh.polygons:
        p.use_smooth = True
    garment = bpy.data.objects.new(name, gmesh)
    bpy.context.scene.collection.objects.link(garment)
    active(garment)
    if vmap is None:
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project()
        bpy.ops.object.mode_set(mode="OBJECT")
        gmesh.uv_layers[0].name = "UVMap"
    else:  # the body's own UVs, face for face (the region keeps the body's winding, so normals already face out)
        guv = gmesh.uv_layers.new(name="UVMap").data
        loop = 0
        for f in chosen:
            for li in mesh.polygons[f].loop_indices:
                guv[loop].uv = uv_layer[li].uv
                loop += 1

    # Weights as Robust Skin Weights Transfer does it (garments reference §3 step 1): a cloth vertex close to the skin
    # and facing the same way copies the skin's weights at its nearest surface point, so it moves with that skin; the
    # rest (the crotch, cloth hanging between the legs) are filled smoothly from the matched ones; then the soft cap.
    for gname in group_names:
        garment.vertex_groups.new(name=gname)
    transfer = garment.modifiers.new("weights", "DATA_TRANSFER")
    transfer.object = body
    transfer.use_vert_data = True
    transfer.data_types_verts = {"VGROUP_WEIGHTS"}
    transfer.vert_mapping = "POLYINTERP_NEAREST"
    transfer.layers_vgroup_select_src = "ALL"
    transfer.layers_vgroup_select_dst = "NAME"
    bpy.ops.object.modifier_apply(modifier=transfer.name)
    names = [g.name for g in garment.vertex_groups]
    count = len(gmesh.vertices)
    weights = np.zeros((count, len(names)))
    for v in gmesh.vertices:
        for g in v.groups:
            weights[v.index, g.group] = g.weight
    match = spec["weight_match"]
    lo = np.min([v.co[:] for v in gmesh.vertices], axis=0)
    hi = np.max([v.co[:] for v in gmesh.vertices], axis=0)
    reach = match["distance_of_bbox_diagonal"] * float(np.linalg.norm(hi - lo))
    cos_limit = np.cos(np.radians(match["normal_deg"]))
    matched = np.zeros(count, bool)
    for v in gmesh.vertices:
        loc, normal, _, dist = skin_tree.find_nearest(v.co)
        matched[v.index] = loc is not None and dist <= reach and v.normal.dot(normal) >= cos_limit
    edges = np.array([e.vertices[:] for e in gmesh.edges])
    weights = lg.inpaint_weights(weights, matched, edges)
    fit["weights_matched"] = int(matched.sum())
    fit["weights_filled"] = int((~matched).sum())
    for v in gmesh.vertices:
        ws = [(names[g], float(weights[v.index, g])) for g in np.nonzero(weights[v.index] > 1e-6)[0]]
        if not ws:
            fail(f"{name}: a cloth vertex has no weights")
        capped = dict(lg.soft_cap(ws, CFG["influence_cap"]))
        for gname in names:
            if gname in capped:
                garment.vertex_groups[gname].add([v.index], capped[gname], "REPLACE")
            else:
                garment.vertex_groups[gname].remove([v.index])
    return garment, gmesh, fit


def add_thickness(garment, thickness: float) -> None:
    """Give the cloth its thickness outward (rims included, so hems and the waist show a real edge), applied before
    the skeleton so the exported mesh carries it; vertex groups and UVs come along."""
    active(garment)
    me = garment.data
    surface = BVHTree.FromPolygons([v.co.copy() for v in me.vertices], [list(p.vertices) for p in me.polygons])
    solid = garment.modifiers.new("thickness", "SOLIDIFY")
    solid.thickness = thickness
    solid.offset = 1.0
    solid.use_rim = True
    # Plain offset along each vertex normal: "even thickness" divides by the angle between neighbouring faces and shot a
    # vertex 23 cm out where the tee's faces nearly fold back at the sleeve (measured 2026-12-13).
    solid.use_even_offset = False
    bpy.ops.object.modifier_move_to_index(modifier=solid.name, index=0)
    bpy.ops.object.modifier_apply(modifier=solid.name)
    # A spike: a point moved far more than the thickness away from the cloth it came from.
    worst = max(surface.find_nearest(v.co)[3] for v in me.vertices)
    if worst > 1.5 * thickness:
        fail(f"{garment.name}: adding thickness moved a point {worst:.3f} m off the cloth (thickness {thickness} m)")

built: dict[str, tuple[dict, object]] = {}  # loose garments so far, for the layers over them
# Inner layers first: an outer garment is fitted over the ones under it.
for name, spec in sorted(GARMENTS["pieces"].items(), key=lambda kv: (kv[1]["layer"], kv[0])):
    chosen, hidden = selection[name]
    clearance = spec["layer"] * GARMENTS["layer_clearance_m"]
    expected_openings = len(cuts_of(spec))
    loose = spec.get("kind") == "loose"

    if loose:
        inner = [g for s, g in built.values() if s["layer"] < spec["layer"] and s["slot"] != spec["slot"]]
        garment, gmesh, metrics[f"{name}_fit"] = loose_piece(name, spec, chosen, hidden, inner)
    else:
        # The sheet: chosen faces, lifted by its layer's clearance along the body's rest normals; weights, UVs copied.
        vmap: dict[int, int] = {}
        for f in chosen:
            for v in mesh.polygons[f].vertices:
                vmap.setdefault(v, len(vmap))
        coords = [None] * len(vmap)
        for old, new in vmap.items():
            v = mesh.vertices[old]
            coords[new] = v.co + v.normal * clearance
        gmesh = bpy.data.meshes.new(name)
        gmesh.from_pydata(coords, [], [[vmap[v] for v in mesh.polygons[f].vertices] for f in chosen])
        guv = gmesh.uv_layers.new(name="UVMap").data
        loop = 0
        for f in chosen:
            for li in mesh.polygons[f].loop_indices:
                guv[loop].uv = uv_layer[li].uv
                loop += 1
        for p in gmesh.polygons:
            p.use_smooth = True
        garment = bpy.data.objects.new(name, gmesh)
        bpy.context.scene.collection.objects.link(garment)
        for gname in group_names:
            garment.vertex_groups.new(name=gname)
        for old, new in vmap.items():
            for g in mesh.vertices[old].groups:
                garment.vertex_groups[g.group].add([new], g.weight, "REPLACE")
    mat = bpy.data.materials.new(name)
    colour = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in spec["colour_srgb"]]
    mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*colour, 1.0)
    mat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.8
    mat.diffuse_color = (*colour, 1.0)
    mat.use_backface_culling = False  # open cloth shows its inside at hems, cuffs and the neck
    gmesh.materials.append(mat)
    garment.parent = arm
    garment.modifiers.new("skeleton", "ARMATURE").object = arm

    # Shape of the sheet: one piece, one open edge per cut (a top: hem, neck, two cuffs; trousers: waist, two cuffs).
    bm = bmesh.new()
    bm.from_mesh(gmesh)
    boundary = [e for e in bm.edges if e.is_boundary]
    pieces, seen = 0, set()
    for start in bm.faces:
        if start.index in seen:
            continue
        pieces += 1
        stack = [start]
        while stack:
            face = stack.pop()
            if face.index in seen:
                continue
            seen.add(face.index)
            stack.extend(other for e in face.edges for other in e.link_faces)
    loops, used, openings = 0, set(), []
    for e in boundary:
        if e.index in used:
            continue
        loops += 1
        stack, members = [e], []
        while stack:
            edge = stack.pop()
            if edge.index in used:
                continue
            used.add(edge.index)
            members.append(edge)
            stack.extend(o for v in edge.verts for o in v.link_edges if o.is_boundary)
        pts = [v.co for edge in members for v in edge.verts]
        c = sum(pts, pts[0] * 0) / len(pts)
        openings.append(f"{len(members)} edges at ({c.x:+.3f}, {c.y:+.3f}, {c.z:.3f})")
    bm.free()
    if pieces != 1 or loops != expected_openings:
        fail(f"{name}: {pieces} pieces and {loops} openings, expected 1 and {expected_openings}: {openings}")
    if loose:
        add_thickness(garment, spec["thickness_m"])
        built[name] = (spec, garment)

    attr = mesh.attributes.new(f"hide_{name}", "BOOLEAN", "FACE")
    for f in hidden:
        attr.data[f].value = True

    # The mask, in the body's UV space: hidden faces rasterised at texel centres, plus each one's centre texel.
    size = GARMENTS["mask_size"]
    mask = np.zeros((size, size), np.uint8)
    hidden_set = set(hidden)

    def centre_texel(f: int) -> tuple[int, int]:
        uv = np.mean([uv_layer[li].uv for li in mesh.polygons[f].loop_indices], axis=0)
        return min(int(uv[1] * size), size - 1), min(int(uv[0] * size), size - 1)

    for f in hidden:
        pts = np.array([uv_layer[li].uv for li in mesh.polygons[f].loop_indices]) * size
        for tri in ((0, 1, 2), (0, 2, 3)) if len(pts) == 4 else ((0, 1, 2),):
            a, b, c = pts[list(tri)]
            lo = np.floor(np.minimum(np.minimum(a, b), c)).astype(int).clip(0, size - 1)
            hi = np.ceil(np.maximum(np.maximum(a, b), c)).astype(int).clip(0, size - 1)
            xs, ys = np.meshgrid(np.arange(lo[0], hi[0] + 1) + 0.5, np.arange(lo[1], hi[1] + 1) + 0.5)
            d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
            if abs(d) < 1e-12:
                continue
            l1 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / d
            l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / d
            inside = (l1 >= 0) & (l2 >= 0) & (l1 + l2 <= 1)
            mask[lo[1] : hi[1] + 1, lo[0] : hi[0] + 1] |= inside.astype(np.uint8)
        mask[centre_texel(f)] = 1
    # The app reads the mask per triangle (glTF has no quads): Blender's own triangulation is what the glTF exporter
    # writes, so each hidden face's triangles get their UV-centre texel too, and the gate reads triangles as well.
    mesh.calc_loop_triangles()

    def tri_texel(tri) -> tuple[int, int]:
        uv = np.mean([uv_layer[li].uv for li in tri.loops], axis=0)
        return min(int(uv[1] * size), size - 1), min(int(uv[0] * size), size - 1)

    for tri in mesh.loop_triangles:
        if tri.polygon_index in hidden_set:
            mask[tri_texel(tri)] = 1
    wrong = [f for f in range(len(mesh.polygons)) if (mask[centre_texel(f)] == 1) != (f in hidden_set)]
    wrong_tris = [t for t in mesh.loop_triangles if (mask[tri_texel(t)] == 1) != (t.polygon_index in hidden_set)]
    if wrong or wrong_tris:
        fail(f"{name}: the mask disagrees with the hidden set on {len(wrong)} faces and {len(wrong_tris)} triangles "
             "(a shown face's centre landed on a hidden neighbour's texel)")

    piece_dir = OUT / "pieces" / name
    piece_dir.mkdir(parents=True, exist_ok=True)
    image = bpy.data.images.new(f"{name}-hide", size, size, alpha=False)
    image.colorspace_settings.interop_id = "data"  # a mask, not a colour (Blender 5.3: any OpenColorIO config)
    rgba = np.repeat(mask.astype(np.float32)[..., None], 4, axis=2)
    rgba[..., 3] = 1.0
    image.pixels.foreach_set(rgba.ravel())
    image.filepath_raw = str(piece_dir / f"{name}-hide.png")
    image.file_format = "PNG"
    image.save()

    # Export the garment with the skeleton; its skin must equal the body's (names, order, inverse binds).
    for o in bpy.context.scene.objects:
        o.select_set(o in (garment, arm))
    bpy.ops.export_scene.gltf(
        filepath=str(piece_dir / f"{name}.glb"), export_format="GLB", use_selection=True, export_yup=True,
        export_apply=False, export_skins=True, export_morph=False, export_animations=False,
        export_influence_nb=CFG["influence_cap"],
    )
    raw = (piece_dir / f"{name}.glb").read_bytes()
    joints, ibm = skin_of(raw)
    if joints != body_joints:
        fail(f"{name}: joint names or order differ from the body's")
    gap = float(np.abs(ibm - body_ibm).max())
    if gap != 0.0:
        fail(f"{name}: inverse bind matrices differ from the body's by up to {gap}")
    gltf, _ = read_glb(raw)
    if len(gltf["meshes"]) != 1:
        fail(f"{name}: {len(gltf['meshes'])} meshes in its GLB")

    info = {
        "slot": spec["slot"],
        "name": name,
        "test_only": spec["test_only"],  # tight test shells, never game quality (Joey, 2026-12-13, on the test hair)
        "layer": spec["layer"],
        "body_glb_sha256": metrics["body_glb_sha256"],
        "kind": "loose" if loose else "shell",
        "clearance_m": spec["clearance_m"] if loose else clearance,
        "hide_mask": f"{name}-hide.png",
        "hide_mask_convention": "white = hidden; sample at each body triangle's UV centre in glTF UVs, PNG rows top-down",
        "hide_margin_m": GARMENTS["hide_margin_m"],
        "faces": len(gmesh.polygons),
        "triangles": sum(len(p.vertices) - 2 for p in gmesh.polygons),
        "body_faces_hidden": len(hidden),
        "openings": loops,
    }
    (piece_dir / "piece.json").write_text(json.dumps(info, indent=2) + "\n")
    metrics[name] = {k: info[k] for k in ("faces", "triangles", "body_faces_hidden", "openings")}

bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "human-base-pieces.blend"))
print("PIECES OK", json.dumps(metrics))
