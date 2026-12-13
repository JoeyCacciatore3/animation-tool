#!/usr/bin/env bash
# Build and review the human base on every test body in human_base.json, one fresh Blender per step
# (skill blender-game-characters §5). Stops at the first failed step and says which.
#   tools/characters/build_human_base_all.sh [BODY ...]    (default: every test body)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
config="$here/human_base.json"
out="$(python3 -c 'import json,os,sys; print(os.path.expanduser(json.load(open(sys.argv[1]))["output_dir"]))' "$config")"
if [ "$#" -gt 0 ]; then bodies=("$@"); else
  mapfile -t bodies < <(python3 -c 'import json,sys; print("\n".join(json.load(open(sys.argv[1]))["test_bodies"]))' "$config")
fi
# Reviewed outfits: every piece alone, then every top with every bottom (worn together, one over the other).
outfits="$(python3 -c '
import json, sys
c = json.load(open(sys.argv[1]))
g = c["garments"]["pieces"]
in_slot = lambda s: [n for n, p in g.items() if p["slot"] == s]
print(" ".join([*g, *c["hair"]["styles"], *(f"{t}+{b}" for t in in_slot("top") for b in in_slot("bottom"))]))
' "$config")"
blender_run() {  # step-name log script args...
  local step="$1" log="$2"; shift 2
  if ! blender --background --factory-startup --python-exit-code 1 --python "$@" >"$log" 2>&1; then
    echo "FAILED at $step — $(grep -m1 -E 'FAILED|Error' "$log" || echo "see $log")"; exit 1
  fi
  if grep -q ' ERROR ' "$log"; then echo "FAILED at $step — Blender logged an ERROR, see $log"; exit 1; fi
}
for body in "${bodies[@]}"; do
  mkdir -p "$out/$body"
  blender_run "$body build" "$out/$body/build.log" "$here/build_human_base.py" -- "$config" "$body"
  blender_run "$body garments" "$out/$body/pieces.log" "$here/build_human_base_pieces.py" -- "$config" "$body"
  blender_run "$body hair" "$out/$body/hair.log" "$here/build_human_base_hair.py" -- "$config" "$body"
  blender_run "$body review" "$out/$body/review.log" "$here/render_human_base.py" -- "$out/$body"
  # shellcheck disable=SC2086
  blender_run "$body pieces review" "$out/$body/review-pieces.log" "$here/render_human_base.py" -- "$out/$body" $outfits
  echo "$body: $(grep -o 'BUILD OK.*' "$out/$body/build.log" | cut -c1-160)"
done
python3 "$here/package_human_base.py" "${bodies[@]}"
