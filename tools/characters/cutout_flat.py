"""Cut a figure out of a flat background, with no model: an alpha channel from each pixel's colour distance to the
background (measured in the corners), a soft edge, and only the largest connected piece kept. Below `--floor-from`,
pixels that are the background's colour made darker count as background too — a floor shadow is the background's hue
at lower brightness, while feet and shoes are not. Writes an RGBA picture (what TRELLIS.2 takes as already cut out, so
its bundled non-commercial background remover never runs — docs/research.md §3j) and a JSON record.

    python tools/characters/cutout_flat.py --image A.png --floor-from 2100 --out A-cutout.png
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage


def parse() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--image", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--floor-from", type=int, default=None, help="row where the floor shadow can begin")
    # STARTING VALUES, judged on the cut-out: the colour distance (0–441) below which a pixel is background and above
    # which it is figure, the soft edge between; the corner size the background is measured in; how far a shadow
    # pixel may stray from a darker copy of the background colour, and how dark a shadow may be.
    p.add_argument("--clear", type=float, default=12.0)
    p.add_argument("--solid", type=float, default=36.0)
    p.add_argument("--corner", type=int, default=150)
    p.add_argument("--shadow-residual", type=float, default=7.0)
    p.add_argument("--shadow-min-brightness", type=float, default=0.6)
    return p.parse_args()


def main() -> None:
    args = parse()
    rgb = np.asarray(Image.open(args.image).convert("RGB")).astype(np.float32)
    h, w = rgb.shape[:2]
    c = args.corner
    corners = [rgb[:c, :c], rgb[:c, -c:], rgb[-c:, :c], rgb[-c:, -c:]]
    bg = np.median(np.concatenate([k.reshape(-1, 3) for k in corners]), axis=0)
    dist = np.linalg.norm(rgb - bg, axis=2)

    shadow = np.zeros((h, w), bool)
    if args.floor_from is not None:
        # Brightness of each pixel relative to the background, and how far it is from that darker background colour.
        s = (rgb @ bg) / float(bg @ bg)
        residual = np.linalg.norm(rgb - s[..., None] * bg, axis=2)
        shadow = (residual < args.shadow_residual) & (s >= args.shadow_min_brightness) & (s <= 1.0)
        shadow[: args.floor_from] = False
        dist = np.where(shadow, 0.0, dist)

    alpha = np.clip((dist - args.clear) / (args.solid - args.clear), 0.0, 1.0)
    labels, count = ndimage.label(alpha > 0.5)
    if count == 0:
        raise SystemExit("no figure found")
    sizes = ndimage.sum(np.ones_like(labels), labels, index=range(1, count + 1))
    keep = labels == (1 + int(np.argmax(sizes)))
    # Holes inside the figure (an eye's highlight near the background colour) are figure; the gaps between arms and
    # body touch the border-connected background and stay open.
    keep = ndimage.binary_fill_holes(keep)
    # Keep the soft edge that belongs to the kept piece: pixels within 2 px of it.
    near = ndimage.binary_dilation(keep, iterations=2)
    alpha = np.where(keep, np.maximum(alpha, 1.0), np.where(near, alpha, 0.0))

    out = np.dstack([rgb, alpha * 255.0])
    Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8), "RGBA").save(args.out)
    ys, xs = np.nonzero(alpha > 0.5)
    record = {
        "image": str(args.image),
        "background_rgb": bg.round(1).tolist(),
        "floor_from": args.floor_from,
        "shadow_pixels_removed": int(shadow.sum()),
        "pieces_found": int(count),
        "kept_pixels": int(keep.sum()),
        "bbox_xyxy": [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())],
        "settings": {k: v for k, v in vars(args).items() if k not in ("image", "out")},
    }
    args.out.with_suffix(".json").write_text(json.dumps(record, indent=2, default=str) + "\n", encoding="utf-8")
    print(json.dumps({k: record[k] for k in ("background_rgb", "shadow_pixels_removed", "pieces_found", "bbox_xyxy")}))


if __name__ == "__main__":
    main()
