"""Keep a picture's own pixels everywhere except where an edit was meant to change it (`model-from-reference` §2:
"paste the base's own pixels back outside the item's mask").

An image model's edit re-draws the whole picture: flat areas pick up noise, line work shifts by a few pixels, the
canvas size snaps. So the edit is scaled to the base's size, and only boxes around the changed items are taken from
it — each box shifted by the offset that best matches the base on a ring of untouched pixels around it, and blended in
over a soft edge. Writes the result and a JSON record of the boxes, shifts and how well each matched.

    python tools/characters/composite_edit.py --base A.png --edit B.png --box 966,625,1125,838 --out C.png
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter


def parse() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--base", type=Path, required=True)
    p.add_argument("--edit", type=Path, required=True)
    p.add_argument("--box", action="append", required=True, help="x0,y0,x1,y1 in the base's pixels; repeat per item")
    p.add_argument("--out", type=Path, required=True)
    # STARTING VALUES, judged on the result: how far a box may be shifted to line up, the width of the untouched ring
    # it is matched on, and of the soft edge it is blended over.
    p.add_argument("--search", type=int, default=8)
    p.add_argument("--ring", type=int, default=12)
    p.add_argument("--feather", type=int, default=10)
    return p.parse_args()


def main() -> None:
    args = parse()
    base_img = Image.open(args.base).convert("RGB")
    base = np.asarray(base_img).astype(np.float32)
    edit = np.asarray(Image.open(args.edit).convert("RGB").resize(base_img.size, Image.LANCZOS)).astype(np.float32)
    h, w = base.shape[:2]
    s, r = args.search, args.ring
    out = base.copy()
    record = {"base": str(args.base), "edit": str(args.edit), "boxes": []}

    for spec in args.box:
        x0, y0, x1, y1 = (int(v) for v in spec.split(","))
        if not (s + r <= x0 < x1 <= w - s - r and s + r <= y0 < y1 <= h - s - r):
            raise SystemExit(f"box {spec} is too close to the edge for the search and ring")
        # The ring: pixels just outside the box, which the edit was not meant to change.
        ring = np.zeros((h, w), bool)
        ring[y0 - r : y1 + r, x0 - r : x1 + r] = True
        ring[y0:y1, x0:x1] = False
        best = None
        for dy in range(-s, s + 1):
            for dx in range(-s, s + 1):
                shifted = np.roll(edit, (dy, dx), axis=(0, 1))
                err = float(np.abs(shifted[ring] - base[ring]).mean())
                if best is None or err < best[0]:
                    best = (err, dy, dx)
        assert best is not None
        err, dy, dx = best
        shifted = np.roll(edit, (dy, dx), axis=(0, 1))
        # Soft mask: 1 inside the box, falling to 0 over `feather` pixels inward from its border.
        mask = Image.new("L", (w, h), 0)
        f = args.feather
        mask.paste(255, (x0 + f, y0 + f, x1 - f, y1 - f))
        m = np.asarray(mask.filter(ImageFilter.GaussianBlur(f / 2)), np.float32) / 255.0
        # The blur's tail reaches past the box; nothing outside the box may change.
        inside = np.zeros((h, w), bool)
        inside[y0:y1, x0:x1] = True
        m = np.where(inside, m, 0.0)[..., None]
        out = out * (1 - m) + shifted * m
        record["boxes"].append(
            {"box": [x0, y0, x1, y1], "shift": [dx, dy], "ring_mean_abs_diff": round(err, 2), "feather": f}
        )
        print(f"box {spec}: shift dx {dx} dy {dy}, ring difference {err:.2f} / 255")

    Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8)).save(args.out)
    args.out.with_suffix(".json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
