"""Review renders of a mesh from fixed orthographic views — front, his left, back, his right, three-quarter — in its
vertex colours and in plain grey (the grey shows the form without paint hiding it). Blender's Workbench engine with
studio light; Blender is a tool here (GPL), what it renders is ours. Z up, the figure facing −Y (TRELLIS.2's frame and
Blender's), so Blender's front view looks at his front.

    blender --background --factory-startup --python-exit-code 1 --python tools/characters/render_views.py -- \
        --mesh A.ply --out-dir RENDERS
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

VIEWS = {  # name: camera direction from the figure's centre (unit vector), as seen in Blender's frame
    "front": (0.0, -1.0, 0.0),
    "his-left": (1.0, 0.0, 0.0),
    "back": (0.0, 1.0, 0.0),
    "his-right": (-1.0, 0.0, 0.0),
    "three-quarter": (math.sin(math.radians(35)), -math.cos(math.radians(35)), 0.0),
}


def parse() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--mesh", type=Path, required=True)
    p.add_argument("--out-dir", type=Path, required=True)
    # STARTING VALUES: picture size per view, and the margin around the figure as a share of its height.
    p.add_argument("--width", type=int, default=600)
    p.add_argument("--height", type=int, default=900)
    p.add_argument("--margin", type=float, default=0.06)
    return p.parse_args(argv)


def main() -> None:
    args = parse()
    args.out_dir.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.wm.ply_import(filepath=str(args.mesh))
    obj = bpy.context.selected_objects[0]
    corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    lo = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    hi = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    centre, size = (lo + hi) / 2, hi - lo

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.render.resolution_x, scene.render.resolution_y = args.width, args.height
    scene.render.film_transparent = False
    scene.world = bpy.data.worlds.new("review")
    scene.world.color = (0.17, 0.17, 0.18)
    shading = scene.display.shading
    shading.light = "STUDIO"
    shading.show_specular_highlight = False

    cam_data = bpy.data.cameras.new("review")
    cam_data.type = "ORTHO"
    cam = bpy.data.objects.new("review", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    aspect = args.width / args.height
    distance = 3.0 * max(size)

    written = []
    for name, direction in VIEWS.items():
        d = Vector(direction).normalized()
        cam.location = centre + d * distance
        # A camera looks down its local −Z with its local +Y up: aim −Z at the figure, keep +Y toward world Z.
        cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
        # The across-the-picture extent for this view: the box's width seen from this direction.
        across = abs(d.y) * size.x + abs(d.x) * size.y
        tall, wide = size.z * (1 + 2 * args.margin), across * (1 + 2 * args.margin)
        # Blender's orthographic scale spans the picture's longer side.
        cam_data.ortho_scale = max(tall, wide / aspect) if aspect <= 1 else max(wide, tall * aspect)
        for colour_type, tag in (("VERTEX", "colour"), ("SINGLE", "grey")):
            shading.color_type = colour_type
            shading.single_color = (0.72, 0.72, 0.72)
            path = args.out_dir / f"{name}-{tag}.png"
            scene.render.filepath = str(path)
            bpy.ops.render.render(write_still=True)
            written.append(str(path))

    record = {"mesh": str(args.mesh), "bounds_min": list(lo), "bounds_max": list(hi), "renders": written}
    (args.out_dir / "renders.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    print(f"rendered {len(written)} views of {args.mesh.name}")


if __name__ == "__main__":
    main()
