"""Remove a thin mark of one colour from a picture: the pixels inside a box within `tolerance` of a measured colour are
filled from their surroundings (OpenCV's Telea inpainting, Apache-2.0) — for strokes on flat shading, where an image
model's re-draw would disturb everything around them. Writes the result, the mask, and a JSON record.

    python tools/characters/inpaint_colour.py --image A.png --box 746,716,818,1292 --colour 80,115,120 --out B.png
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import cv2
import numpy as np


def parse() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--image", type=Path, required=True)
    p.add_argument("--box", required=True, help="x0,y0,x1,y1: only pixels inside it can be removed")
    p.add_argument("--colour", required=True, help="r,g,b of the mark, measured from the picture it is found in")
    p.add_argument(
        "--find-in",
        type=Path,
        default=None,
        help="find the mark in this picture instead (same size): an earlier version where it is unmistakable",
    )
    # STARTING VALUES, judged on the result: how near a pixel's colour must be to the mark's (Euclidean, 0–255
    # per channel), how many pixels the mask grows to take the mark's soft edge, and the fill's reach.
    p.add_argument("--tolerance", type=float, default=30.0)
    p.add_argument("--grow", type=int, default=2)
    p.add_argument("--radius", type=int, default=4)
    p.add_argument("--out", type=Path, required=True)
    return p.parse_args()


def main() -> None:
    args = parse()
    bgr = cv2.imread(str(args.image), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"cannot read {args.image}")
    x0, y0, x1, y1 = (int(v) for v in args.box.split(","))
    r, g, b = (float(v) for v in args.colour.split(","))
    source = bgr if args.find_in is None else cv2.imread(str(args.find_in), cv2.IMREAD_COLOR)
    if source is None or source.shape != bgr.shape:
        raise SystemExit(f"cannot read {args.find_in}, or it is not the same size as {args.image}")
    rgb = source[..., ::-1].astype(np.float32)
    near = np.linalg.norm(rgb - np.array([r, g, b], np.float32), axis=2) <= args.tolerance
    mask = np.zeros(near.shape, np.uint8)
    mask[y0:y1, x0:x1] = near[y0:y1, x0:x1].astype(np.uint8) * 255
    if args.grow > 0:
        mask = cv2.dilate(mask, np.ones((2 * args.grow + 1, 2 * args.grow + 1), np.uint8))
        outside = np.ones_like(mask, bool)
        outside[y0:y1, x0:x1] = False
        mask[outside] = 0
    out = cv2.inpaint(bgr, mask, args.radius, cv2.INPAINT_TELEA)
    cv2.imwrite(str(args.out), out)
    cv2.imwrite(str(args.out.with_name(args.out.stem + "-mask.png")), mask)
    record = {
        "image": str(args.image),
        "found_in": str(args.find_in or args.image),
        "box": [x0, y0, x1, y1],
        "colour": [r, g, b],
        "tolerance": args.tolerance,
        "grow": args.grow,
        "radius": args.radius,
        "masked_pixels": int((mask > 0).sum()),
    }
    args.out.with_suffix(".json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    print(f"masked {record['masked_pixels']} pixels")


if __name__ == "__main__":
    main()
