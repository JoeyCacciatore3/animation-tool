"""Build our own tops for the human base from the body's surface (docs/characters/human-base.md §6–§7, piece 2a).

Headless Blender, after build_human_base.py:
  blender --background --factory-startup --python-exit-code 1 --python build_human_base_pieces.py -- human_base.json

Each top is the body's surface where the garment goes, lifted off the skin by the clearance along the body's normals;
its hem, cuffs and neck are the sheet's open edges. It copies the body's weights vertex for vertex, so it bends exactly
as the skin under it. It hides the body faces it covers, back from every opening by the hide margin, as a mask in the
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


def fail(message: str) -> None:
    raise SystemExit(f"FAILED: {message}")


CFG = json.loads(Path(sys.argv[sys.argv.index("--") + 1 :][0]).resolve().read_text())
OUT = Path(CFG["output_dir"]).expanduser()
TOPS = CFG["tops"]
bpy.ops.wm.open_mainfile(filepath=str(OUT / "human-base.blend"))
body = bpy.data.objects["human_base"]
arm = bpy.data.objects["skeleton"]
mesh = body.data
skin = mesh.materials.find("skin")
body_faces = [p.index for p in mesh.polygons if p.material_index == skin]
group_names = [g.name for g in body.vertex_groups]
uv_layer = mesh.uv_layers["UVMap"].data

ARM = ("upperarm", "lowerarm", "hand", "thumb", "index", "middle", "ring", "pinky")
HEAD = ("neck", "head")


def part(bone: str) -> str:
    base = bone[:-2] if bone.endswith(("_l", "_r")) else bone
    if base.startswith(ARM):
        return "arm"
    if base.startswith(HEAD):
        return "head"
    return "torso"  # root, pelvis, spine, clavicles, and the legs: what lies above a hem


def dominant(face) -> str:
    totals: dict[str, float] = {}
    for v in face.vertices:
        for g in mesh.vertices[v].groups:
            name = group_names[g.group]
            totals[name] = totals.get(name, 0.0) + g.weight
    return max(sorted(totals), key=lambda n: totals[n])


def along(bone: str, point) -> float:
    b = arm.data.bones[bone]
    axis = b.tail_local - b.head_local
    return (point - b.head_local).dot(axis) / axis.length_squared


face_bone = {f: dominant(mesh.polygons[f]) for f in body_faces}
pelvis_z = arm.data.bones["pelvis"].head_local.z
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

for name, spec in TOPS["pieces"].items():
    hem_z = pelvis_z + spec["hem_above_pelvis_m"]
    chosen = []
    for f in body_faces:
        bone = face_bone[f]
        centre = mesh.polygons[f].center
        kind = part(bone)
        if kind == "arm":
            base = bone[:-2]
            keep = base in spec["arm"] and along(bone, centre) <= spec["arm"][base]
        else:
            # Torso, legs and neck between the hem and a plane across the neck bone: planes follow hm08's rings, where
            # "the bone that weighs most" zigzags (seen on the first renders, 2026-12-13).
            keep = centre.z >= hem_z and along("neck_01", centre) <= spec["neck"]
        if keep:
            chosen.append(f)

    # The sheet: chosen faces, lifted by the clearance along the body's rest normals; weights and UVs copied.
    vmap: dict[int, int] = {}
    for f in chosen:
        for v in mesh.polygons[f].vertices:
            vmap.setdefault(v, len(vmap))
    coords = [None] * len(vmap)
    for old, new in vmap.items():
        v = mesh.vertices[old]
        coords[new] = v.co + v.normal * TOPS["clearance_m"]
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

    # Shape of the sheet: one piece, its openings counted (a top: waist, neck, two arm openings).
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
    loops, used = 0, set()
    for e in boundary:
        if e.index in used:
            continue
        loops += 1
        stack = [e]
        while stack:
            edge = stack.pop()
            if edge.index in used:
                continue
            used.add(edge.index)
            stack.extend(o for v in edge.verts for o in v.link_edges if o.is_boundary)
    rim = sorted({v.index for e in boundary for v in e.verts})
    bm.free()
    if pieces != 1 or loops != 4:
        fail(f"{name}: {pieces} pieces and {loops} openings, expected 1 and 4 (waist, neck, two arms)")

    # Hidden body faces: covered, and every corner at least the margin from the garment's openings.
    inverse = {new: old for old, new in vmap.items()}
    rim_xyz = np.array([mesh.vertices[inverse[i]].co for i in rim])
    far = {}
    for v in vmap:
        far[v] = np.sqrt(((rim_xyz - np.array(mesh.vertices[v].co)) ** 2).sum(1)).min() >= TOPS["hide_margin_m"]
    hidden = [f for f in chosen if all(far[v] for v in mesh.polygons[f].vertices)]
    attr = mesh.attributes.new(f"hide_{name}", "BOOLEAN", "FACE")
    for f in hidden:
        attr.data[f].value = True

    # The mask, in the body's UV space: hidden faces rasterised at texel centres, plus each one's centre texel.
    size = TOPS["mask_size"]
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
    wrong = [f for f in range(len(mesh.polygons)) if (mask[centre_texel(f)] == 1) != (f in hidden_set)]
    if wrong:
        fail(f"{name}: the mask read at face centres disagrees with the hidden set on {len(wrong)} faces")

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
        "slot": "top",
        "name": name,
        "layer": 1,
        "body_glb_sha256": metrics["body_glb_sha256"],
        "clearance_m": TOPS["clearance_m"],
        "hide_mask": f"{name}-hide.png",
        "hide_mask_convention": "white = hidden; sample at each body triangle's UV centre in glTF UVs, PNG rows top-down",
        "hide_margin_m": TOPS["hide_margin_m"],
        "faces": len(chosen),
        "triangles": sum(len(mesh.polygons[f].vertices) - 2 for f in chosen),
        "body_faces_hidden": len(hidden),
        "openings": loops,
    }
    (piece_dir / "piece.json").write_text(json.dumps(info, indent=2) + "\n")
    metrics[name] = {k: info[k] for k in ("faces", "triangles", "body_faces_hidden", "openings")}

bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "human-base-pieces.blend"))
print("PIECES OK", json.dumps(metrics))
