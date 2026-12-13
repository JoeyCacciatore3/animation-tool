"""Pictures side by side on one labelled sheet, for review: each fitted into the same cell, in a grid.

    python tools/characters/contact_sheet.py --out sheet.jpg --columns 4 A.png=original B.png="edit 1" C.png
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image, ImageDraw


def parse() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--out", type=Path, required=True, help=".jpg (smaller, for viewing) or .png")
    p.add_argument("--columns", type=int, default=4)
    p.add_argument("--cell", default="480x640", help="width x height of each picture's cell")
    p.add_argument("items", nargs="+", help="picture, or picture=label")
    return p.parse_args()


def main() -> None:
    args = parse()
    cw, ch = (int(v) for v in args.cell.split("x"))
    pad, label_h = 10, 22
    rows = -(-len(args.items) // args.columns)
    sheet = Image.new("RGB", (args.columns * (cw + pad) + pad, rows * (ch + label_h + pad) + pad), (30, 30, 30))
    draw = ImageDraw.Draw(sheet)
    for i, item in enumerate(args.items):
        path, _, label = item.partition("=")
        image = Image.open(path).convert("RGB")
        image.thumbnail((cw, ch), Image.LANCZOS)
        x = pad + (i % args.columns) * (cw + pad)
        y = pad + (i // args.columns) * (ch + label_h + pad)
        draw.text((x, y + 4), label or Path(path).stem, fill=(230, 230, 230))
        sheet.paste(image, (x + (cw - image.width) // 2, y + label_h + (ch - image.height) // 2))
    sheet.save(args.out, quality=90) if args.out.suffix.lower() in (".jpg", ".jpeg") else sheet.save(args.out)
    print(f"{args.out} {sheet.size[0]}x{sheet.size[1]}")


if __name__ == "__main__":
    main()
