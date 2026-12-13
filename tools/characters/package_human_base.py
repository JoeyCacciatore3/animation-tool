"""Write a character package per test body of the human base: the body, its pieces and their hide masks, the body's
colliders, and a manifest the app reads (packages/core/src/character.ts).

    python3 tools/characters/package_human_base.py [BODY ...]      (default: every test body)

Each package goes to <data>/packages/human-base-<body>/, replaced whole (written beside it, then renamed in). A piece
built for a different body build (its recorded body hash) is refused: weights, inverse binds and hide masks are valid
only for the body they were made on (skill blender-game-characters, garments reference §3 step 6). Colliders are
converted from Blender's rest space (Z up) to glTF's (Y up). Every package is then read back by the app's own reader
(check_package.ts).
"""

import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
CFG = json.loads((HERE / "human_base.json").read_text())
BUILD = Path(CFG["output_dir"]).expanduser()
PACKAGES = Path(CFG["package_dir"]).expanduser()


def fail(message: str) -> None:
    raise SystemExit(f"FAILED: {message}")


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def shape_names(glb: Path) -> list[str]:
    """The body's face shapes as its GLB names them (glTF meshes[].extras.targetNames, as Blender writes them)."""
    raw = glb.read_bytes()
    n = struct.unpack_from("<I", raw, 12)[0]
    meshes = json.loads(raw[20 : 20 + n])["meshes"]
    return list((meshes[0].get("extras") or {}).get("targetNames", []))


def gltf_axes(p: list[float]) -> list[float]:
    """Blender (x, y, z), Z up, front -Y  ->  glTF (x, z, -y), Y up, front +Z."""
    return [p[0], p[2], -p[1]]


def package(body: str) -> Path:
    src = BUILD / body
    name = f"human-base-{body}"
    out = PACKAGES / name
    staging = PACKAGES / f".{name}.writing"
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir(parents=True)

    body_glb = src / "human-base.glb"
    body_hash = sha256(body_glb)
    shutil.copyfile(body_glb, staging / "body.glb")

    colliders = []
    for joint, shape in json.loads((src / "colliders.json").read_text())["colliders"].items():
        if "sphere" in shape:
            s = shape["sphere"]
            colliders.append({"name": joint, "joint": joint, "sphere": {"centre": gltf_axes(s["centre"]), "radius": s["radius"]}})
        else:
            c = shape["capsule"]
            colliders.append({"name": joint, "joint": joint, "capsule": {"from": gltf_axes(c["from"]), "to": gltf_axes(c["to"]), "radius": c["radius"]}})

    pieces = []
    for piece_dir in sorted((src / "pieces").iterdir()):
        info = json.loads((piece_dir / "piece.json").read_text())
        if info["body_glb_sha256"] != body_hash:
            fail(f"{body}: piece {info['name']} was built for another body build")
        glb = f"{info['name']}.glb"
        shutil.copyfile(piece_dir / glb, staging / glb)
        mask = info.get("hide_mask")
        if mask:
            shutil.copyfile(piece_dir / mask, staging / mask)
        spring = info.get("spring")
        pieces.append({
            "name": info["name"],
            "slot": info["slot"],
            "file": glb,
            "sha256": sha256(staging / glb),
            "hide_mask": mask or None,
            "test_only": info["test_only"],
            "joints": info.get("joints_of_its_own", []),
            "spring": None if not spring else {
                "joints": spring["joints"],
                "settings": spring["settings"],
                "colliders": spring["collider_groups"],
            },
        })

    manifest = {
        "format": "animation-tool/character-package",
        "version": 1,
        "name": name,
        "built_from": {"config": "tools/characters/human_base.json", "test_body": body},
        "body": {"file": "body.glb", "sha256": body_hash, "shapes": shape_names(body_glb)},
        "colliders": colliders,
        "pieces": pieces,
    }
    (staging / "package.json").write_text(json.dumps(manifest, indent=2) + "\n")
    if out.exists():
        shutil.rmtree(out)
    staging.rename(out)
    return out


bodies = sys.argv[1:] or list(CFG["test_bodies"])
written = [package(b) for b in bodies]
check = subprocess.run(["node", str(HERE / "check_package.ts"), *map(str, written)], cwd=REPO)
if check.returncode != 0:
    fail("the app's reader refused a package (see above)")
# The app's own code on the real packages: each piece bound to the body deforms as on its own skeleton, and each
# spring rests at rest, swings, stays out of the body and settles.
load_test = subprocess.run(
    ["pnpm", "exec", "vitest", "run", "packages/app/src/dress.packages.test.ts", "packages/app/src/springs.packages.test.ts"],
    cwd=REPO,
    env={**os.environ, "ANIM_PACKAGES": str(PACKAGES)},
)
if load_test.returncode != 0:
    fail("the app's dressing or springs failed on a real package (see above)")
