"""Review renders of a human base build: rest views, the face shapes, and a test pose that bends every major joint.

Headless Blender:
  blender --background --factory-startup --python-exit-code 1 --python render_human_base.py -- BUILD_DIR [OUTFIT ...]

Without outfits: reads BUILD_DIR/human-base.blend, writes BUILD_DIR/review/*.png. With outfits — each a piece name or
several joined by "+" (tee+trousers), pieces built by build_human_base_pieces.py and build_human_base_hair.py: reads
human-base-pieces.blend and renders each outfit worn, the body faces any of its pieces hides removed as a game would
draw it, to review/<outfit>-*.png.
"""

import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

ARGS = sys.argv[sys.argv.index("--") + 1 :]
BUILD = Path(ARGS[0]).expanduser()
OUTFITS = ARGS[1:]
OUT = BUILD / "review"
OUT.mkdir(exist_ok=True)
bpy.ops.wm.open_mainfile(filepath=str(BUILD / ("human-base-pieces.blend" if OUTFITS else "human-base.blend")))
scene = bpy.context.scene
body = bpy.data.objects["human_base"]
arm = bpy.data.objects["skeleton"]

scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "MATERIAL"
scene.display.shading.show_cavity = True
scene.world = bpy.data.worlds.new("review")
scene.world.color = (0.33, 0.34, 0.36)
cam_data = bpy.data.cameras.new("review")
cam_data.type = "ORTHO"
cam = bpy.data.objects.new("review", cam_data)
scene.collection.objects.link(cam)
scene.camera = cam
height = max((body.matrix_world @ v.co).z for v in body.data.vertices)


def shoot(name: str, direction, centre_z: float, frame_m: float, size: int = 800) -> str:
    scene.render.resolution_x = scene.render.resolution_y = size
    d = Vector(direction).normalized()
    cam_data.ortho_scale = frame_m
    cam.location = Vector((0, 0, centre_z)) + d * 5
    # A camera looks down its local -Z with local +Y up.
    cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    path = OUT / f"{name}.png"
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    return str(path)


def set_shapes(**values: float) -> None:
    for key in body.data.shape_keys.key_blocks[1:]:
        key.value = values.get(key.name, 0.0)


def rotate(bone: str, axis: str, degrees: float) -> None:
    """Turn a joint about a world axis through its own head (armature space), whatever its local axes are."""
    pb = arm.pose.bones[bone]
    m = pb.matrix.copy()
    head = m.to_translation()
    turn = Matrix.Rotation(math.radians(degrees), 4, axis)
    pb.matrix = Matrix.Translation(head) @ turn @ Matrix.Translation(-head) @ m
    bpy.context.view_layer.update()


VIEWS = {"front": (0, -1, 0), "three-quarter": (0.7, -1, 0.1), "left": (1, 0, 0), "back": (0, 1, 0)}
full = height * 1.08


def test_pose() -> None:
    """Left arm up to horizontal, elbow bent forward 90°; right arm forward; left thigh forward 60°, knee bent 90°;
    spine and head turned."""
    rotate("upperarm_l", "Y", -50)
    rotate("lowerarm_l", "Z", -90)
    rotate("upperarm_r", "X", -70)
    rotate("thigh_l", "X", -60)
    rotate("calf_l", "X", 90)
    rotate("spine_01", "Z", 20)
    rotate("head", "Z", 30)


if OUTFITS:
    import bmesh

    full_mesh = body.data
    # Every piece in the file, not only those named in this run's outfits: an outfit shows the body and what it wears.
    every_piece = [o for o in scene.objects if o.type == "MESH" and o is not body]
    for outfit in OUTFITS:
        worn_pieces = outfit.split("+")
        for piece in every_piece:
            piece.hide_render = piece.name not in worn_pieces
        worn = full_mesh.copy()
        bm = bmesh.new()
        bm.from_mesh(worn)
        layers = [bm.faces.layers.bool.get(f"hide_{p}") for p in worn_pieces]  # hair hides nothing
        layers = [layer for layer in layers if layer is not None]
        if layers:
            hidden = [f for f in bm.faces if any(f[layer] for layer in layers)]
            bmesh.ops.delete(bm, geom=hidden, context="FACES_ONLY")
        bm.to_mesh(worn)
        bm.free()
        body.data = worn
        for pb in arm.pose.bones:
            pb.matrix_basis.identity()
        bpy.context.view_layer.update()
        for view in ("front", "three-quarter", "back"):
            shoot(f"{outfit}-rest-{view}", VIEWS[view], height / 2, full)
        shoot(f"{outfit}-rest-shoulder", (0.9, -0.5, 0.4), height * 0.75, height * 0.3, 700)
        shoot(f"{outfit}-rest-waist", (0.9, -0.6, 0.1), height * 0.55, height * 0.3, 700)
        for view, d in (("head-front", (0, -1, 0.1)), ("head-side", (1, 0, 0.1)), ("head-back", (0.4, 1, 0.2))):
            shoot(f"{outfit}-rest-{view}", d, height * 0.9, height * 0.22, 600)
        test_pose()
        # A chain of the piece's own swings as a spring would leave it, so its bending shows.
        for i, deg in enumerate((35, 20, 15)):
            if f"hair_tail_{i + 1:02d}" in arm.pose.bones:
                rotate(f"hair_tail_{i + 1:02d}", "X", deg)
        shoot(f"{outfit}-pose-head-back", (0.4, 1, 0.2), height * 0.9, height * 0.25, 600)
        for view in ("front", "three-quarter", "back"):
            shoot(f"{outfit}-pose-{view}", VIEWS[view], height / 2, full)
        shoot(f"{outfit}-pose-shoulder", (0.9, -0.5, 0.4), height * 0.75, height * 0.3, 700)
        shoot(f"{outfit}-pose-armpit", (-0.3, -1, -0.2), height * 0.72, height * 0.3, 700)
        shoot(f"{outfit}-pose-waist", (0.9, -0.6, 0.1), height * 0.55, height * 0.3, 700)
        shoot(f"{outfit}-pose-knee", (1, -0.6, 0.2), height * 0.3, height * 0.4, 700)
        body.data = full_mesh
    print("REVIEW OK")
    raise SystemExit(0)

set_shapes()
for view, d in VIEWS.items():
    shoot(f"rest-{view}", d, height / 2, full)
face_z = height * 0.93
for shape, values in {"neutral": {}, "blink_l": {"blink_l": 1}, "blink_both": {"blink_l": 1, "blink_r": 1},
                      "mouth_open": {"mouth_open": 0.6}}.items():
    set_shapes(**values)
    shoot(f"face-{shape}", (0, -1, 0), face_z, height * 0.14, 600)
    shoot(f"face-{shape}-three-quarter", (0.8, -1, 0.05), face_z, height * 0.14, 600)

# The test pose with a wink and a half-open mouth on top.
set_shapes(blink_l=1, mouth_open=0.5)
test_pose()
for view, d in VIEWS.items():
    shoot(f"pose-{view}", d, height / 2, full)
shoot("pose-elbow", (0.3, -1, 0.6), height * 0.75, height * 0.35, 700)
shoot("pose-knee", (1, -0.6, 0.2), height * 0.3, height * 0.4, 700)
print("REVIEW OK")
