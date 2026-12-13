"""A 3D shape from one cut-out picture, with Microsoft's TRELLIS.2 (MIT; docs/research.md §3j), run on this machine.

Only the parts whose licences allow commercial use run (tools/characters/patches): no nvdiffrast, no instant-ngp BVH,
and no BRIA background remover — its class is replaced by a stub that refuses, and the picture must arrive cut out
(an alpha channel — tools/characters/cutout_flat.py). Every model is read from a local copy pinned to a revision, with
Hugging Face offline, so nothing unpinned is fetched. The mesh is saved raw (PLY, vertex colours sampled from TRELLIS.2's
own colour voxels) with a JSON record of everything that made it.

Runs in the TRELLIS.2 environment:
    ~/ai-tools/envs/trellis2/bin/python tools/characters/image_to_3d.py --image A-cutout.png --out-dir OUT --seeds 1
"""

from __future__ import annotations

import os

# Before anything imports huggingface_hub: no network, so every model comes from the pinned local copies.
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image

HOME = Path.home()


def parse() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--trellis", type=Path, default=HOME / "ai-tools/trellis2", help="TRELLIS.2 code folder")
    p.add_argument("--model", type=Path, default=HOME / "ai-tools/models/TRELLIS.2-4B")
    p.add_argument(
        "--ss-decoder",
        type=Path,
        default=HOME / "ai-tools/models/TRELLIS-image-large/ckpts/ss_dec_conv3d_16l8_fp16",
        help="the first TRELLIS's sparse-structure decoder TRELLIS.2 borrows (path without .json/.safetensors)",
    )
    p.add_argument("--dinov3", type=Path, default=HOME / "ai-tools/models/dinov3-vitl16-pretrain-lvd1689m")
    p.add_argument(
        "--model-ids",
        default="microsoft/TRELLIS.2-4B@af44b45f2e35a493886929c6d786e563ec68364d; "
        "microsoft/TRELLIS-image-large@25e0d31ffbebe4b5a97464dd851910efc3002d96 (ss decoder only); "
        "DINOv3 ViT-L/16 LVD-1689M from camenduru/dinov3-vitl16-pretrain-lvd1689m@3c276edd87d6f6e569ff0c4400e086807d0f3881 "
        "(Meta's gated original redistributed under its licence; weights sha256 dcb2e451…, equal in 9 copies and value "
        "for value to timm/vit_large_patch16_dinov3.lvd1689m@30c11095 — docs/research.md §3j)",
        help="what the local copies are, written into each record",
    )
    p.add_argument("--image", type=Path, required=True, help="an RGBA cut-out")
    p.add_argument("--out-dir", type=Path, required=True)
    p.add_argument("--seeds", type=int, nargs="+", required=True)
    p.add_argument("--pipeline-type", default="1024_cascade", choices=["512", "1024", "1024_cascade", "1536_cascade"])
    return p.parse_args()


class RefusedBackgroundRemover:
    """Stands in for BRIA's RMBG-2.0 (non-commercial terms): constructing it loads nothing; using it is an error."""

    def __init__(self, *args: object, **kwargs: object) -> None:
        pass

    def to(self, *args: object, **kwargs: object) -> "RefusedBackgroundRemover":
        return self

    def cpu(self) -> "RefusedBackgroundRemover":
        return self

    def __call__(self, *args: object, **kwargs: object) -> None:
        raise RuntimeError("the background remover is excluded (non-commercial licence): pass an RGBA cut-out")


def local_config(args: argparse.Namespace) -> str:
    """The model's pipeline.json with its two outside models pointed at the pinned local copies."""
    config = json.loads((args.model / "pipeline.json").read_text(encoding="utf-8"))
    config["args"]["models"]["sparse_structure_decoder"] = str(args.ss_decoder)
    config["args"]["image_cond_model"]["args"]["model_name"] = str(args.dinov3)
    name = "pipeline.local.json"
    (args.model / name).write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    return name


def main() -> None:
    args = parse()
    for need, what in ((args.ss_decoder.with_suffix(".safetensors"), "ss decoder"), (args.dinov3, "DINOv3")):
        if not need.exists():
            raise SystemExit(f"{what} not found at {need}")
    image = Image.open(args.image)
    if image.mode != "RGBA" or np.asarray(image)[..., 3].min() == 255:
        raise SystemExit(f"{args.image} has no transparency: cut it out first (tools/characters/cutout_flat.py)")

    sys.path.insert(0, str(args.trellis))
    from trellis2.pipelines import Trellis2ImageTo3DPipeline, rembg

    rembg.BiRefNet = RefusedBackgroundRemover
    import trimesh

    assert torch.cuda.is_available(), "CUDA is required"
    args.out_dir.mkdir(parents=True, exist_ok=True)
    started = time.monotonic()
    pipeline = Trellis2ImageTo3DPipeline.from_pretrained(str(args.model), config_file=local_config(args))
    pipeline.cuda()
    load_s = time.monotonic() - started

    for seed in args.seeds:
        torch.cuda.reset_peak_memory_stats()
        t0 = time.monotonic()
        mesh = pipeline.run(image, seed=seed, pipeline_type=args.pipeline_type)[0]
        seconds = time.monotonic() - t0
        colours = mesh.query_vertex_attrs()[:, mesh.layout["base_color"]].clamp(0, 1)
        vertices = mesh.vertices.detach().cpu().numpy()
        faces = mesh.faces.detach().cpu().numpy()
        rgb = (colours.detach().cpu().numpy() * 255 + 0.5).astype(np.uint8)
        name = f"{args.image.stem}-{args.pipeline_type}-seed{seed}"
        trimesh.Trimesh(vertices, faces, vertex_colors=rgb, process=False).export(args.out_dir / f"{name}.ply")
        record = {
            "image": str(args.image),
            "seed": seed,
            "pipeline_type": args.pipeline_type,
            "models": args.model_ids,
            "vertices": int(vertices.shape[0]),
            "faces": int(faces.shape[0]),
            "bounds": [vertices.min(axis=0).round(4).tolist(), vertices.max(axis=0).round(4).tolist()],
            "frame": "TRELLIS.2's: a [-0.5, 0.5] cube, units relative to the object, not metres",
            "seconds": round(seconds, 1),
            "load_seconds": round(load_s, 1),
            "peak_gpu_allocated_gib": round(torch.cuda.max_memory_allocated() / 2**30, 2),
            "peak_gpu_reserved_gib": round(torch.cuda.max_memory_reserved() / 2**30, 2),
            "torch": torch.__version__,
        }
        (args.out_dir / f"{name}.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
        print(f"[{name}] {seconds:.1f} s, {record['faces']} faces, peak {record['peak_gpu_allocated_gib']} GiB", flush=True)
        del mesh, colours
        torch.cuda.empty_cache()


if __name__ == "__main__":
    main()
