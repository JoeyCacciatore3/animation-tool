"""Reference pictures for a character from HiDream-O1-Image (MIT; docs/research.md §3j), run on this machine.

Loads the model once and makes one picture per seed, each saved with a JSON record of everything that made it (prompt,
seed, settings, model revision, time, GPU memory), so any picture can be made again exactly. With --ref, each picture is
an edit of that picture instead (another view, the body without its clothes).

Runs in the HiDream environment, not in this repository's Node workspace:
    ~/ai-tools/envs/hidream/bin/python tools/characters/generate_image.py --prompt-file ... --out-dir ... --seeds 1 2

The model is 8B parameters, 17.6 GB at bf16 — more than this 16 GB card holds beside the desktop — so accelerate keeps
the first layers on the GPU up to --gpu-gib and runs the rest from system memory, moving each in as it runs: slower,
with the weights exactly as published (no 8-bit copy).
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import torch


def parse() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--hidream", type=Path, default=Path.home() / "ai-tools/hidream-o1", help="HiDream-O1 code folder")
    p.add_argument(
        "--model", type=Path, default=Path.home() / "ai-tools/models/HiDream-O1-Image-Dev", help="weights folder"
    )
    p.add_argument(
        "--model-id",
        default="HiDream-ai/HiDream-O1-Image-Dev@c0bada0e15c54a9f96a6d1ecc35575b32bc21544",
        help="the repository and revision the weights folder was downloaded at, written into each record",
    )
    p.add_argument("--prompt-file", type=Path, required=True)
    p.add_argument("--out-dir", type=Path, required=True)
    p.add_argument("--seeds", type=int, nargs="+", required=True)
    p.add_argument("--ref", type=Path, default=None, help="edit this picture instead of drawing from text alone")
    p.add_argument(
        "--edit-scheduler",
        choices=["flow_match", "flash"],
        # Measured on Nate's edits (tools/characters/nate/reference-notes.md, base 1): flow_match — the project's
        # default for Dev edits — filled the flat background with a noise pattern in every seed; flash kept it clean.
        default="flash",
        help="scheduler for an edit: flash (clean flat areas, measured) or the project's default flow_match",
    )
    p.add_argument("--width", type=int, default=1536)
    p.add_argument("--height", type=int, default=2048)
    # STARTING VALUE: weights kept on the GPU; the rest of the 16 GB is for the picture's working memory and the
    # desktop (~2.3 GB measured by others on this card). Raised or lowered by the peak each run records.
    p.add_argument("--gpu-gib", type=float, default=10.0)
    return p.parse_args()


def main() -> None:
    args = parse()
    sys.path.insert(0, str(args.hidream))
    from inference import add_special_tokens, get_tokenizer  # the project's own helpers
    from models.pipeline import DEFAULT_TIMESTEPS, generate_image
    from models.qwen3_vl_transformers import Qwen3VLForConditionalGeneration
    from transformers import AutoProcessor

    assert torch.cuda.is_available(), "CUDA is required"
    prompt = args.prompt_file.read_text(encoding="utf-8").strip()
    args.out_dir.mkdir(parents=True, exist_ok=True)

    started = time.monotonic()
    processor = AutoProcessor.from_pretrained(args.model)
    model = Qwen3VLForConditionalGeneration.from_pretrained(
        args.model,
        torch_dtype=torch.bfloat16,
        device_map="auto",
        max_memory={0: f"{args.gpu_gib}GiB", "cpu": "48GiB"},
    ).eval()
    # flash-attn is not installed: its own README says to turn it off; done here so the cloned code stays as published.
    forward = model.forward
    model.forward = lambda *a, **kw: forward(*a, **{**kw, "use_flash_attn": False})
    add_special_tokens(get_tokenizer(processor))
    load_s = time.monotonic() - started

    editing = args.ref is not None
    # The Dev model's recipe from its inference.py: 28 steps, no guidance, shift 1, flash scheduler — flow_match for edits.
    recipe = {
        "num_inference_steps": 28,
        "guidance_scale": 0.0,
        "shift": 1.0,
        "timesteps_list": DEFAULT_TIMESTEPS,
        "scheduler_name": args.edit_scheduler if editing else "flash",
    }
    flash = recipe["scheduler_name"] == "flash"
    extra = {"noise_scale_start": 7.5, "noise_scale_end": 7.5, "noise_clip_std": 2.5} if flash else {}

    for seed in args.seeds:
        torch.cuda.reset_peak_memory_stats()
        t0 = time.monotonic()
        image = generate_image(
            model=model,
            processor=processor,
            prompt=prompt,
            ref_image_paths=[str(args.ref)] if editing else [],
            height=args.height,
            width=args.width,
            seed=seed,
            keep_original_aspect=editing,
            layout_bboxes=None,
            **recipe,
            **extra,
        )
        seconds = time.monotonic() - t0
        name = f"{args.prompt_file.stem}-{recipe['scheduler_name']}-seed{seed}" if editing else f"{args.prompt_file.stem}-seed{seed}"
        image.save(args.out_dir / f"{name}.png")
        record = {
            "prompt_file": str(args.prompt_file),
            "prompt": prompt,
            "seed": seed,
            "ref": str(args.ref) if editing else None,
            "size": [args.width, args.height],
            "recipe": {k: v for k, v in recipe.items() if k != "timesteps_list"} | extra,
            "model": args.model_id,
            "gpu_gib_for_weights": args.gpu_gib,
            "peak_gpu_allocated_gib": round(torch.cuda.max_memory_allocated() / 2**30, 2),
            "seconds": round(seconds, 1),
            "load_seconds": round(load_s, 1),
            "torch": torch.__version__,
        }
        (args.out_dir / f"{name}.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
        print(f"[{name}] {seconds:.1f} s, peak {record['peak_gpu_allocated_gib']} GiB", flush=True)


if __name__ == "__main__":
    main()
