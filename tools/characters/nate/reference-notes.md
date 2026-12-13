# Nate's reference pictures — tries and decisions

_Each try: what was made, what it got wrong against `docs/characters/nate.md` and the reference rules
(`model-from-reference` §2), and what changed next. Pictures and their records (prompt, seed, settings, model revision,
time, memory) are in `~/Desktop/animation-tool-data/characters/nate/references/`, outside the repository._

## Front view

- **Try 1** (`front.txt` first version, seed 1, 1728×2304 — the model snaps 1536×2048 up; 47.5 s, 9.4 GiB peak with
  10 GiB of weights on the GPU). Right: full body, plain background, arms clear, open empty hands, boots, satchel on his
  left hip, towel on the strap, the face. Wrong: the strap hung straight from his left shoulder instead of crossing
  his chest from the right; teal piping on both front edges and the side seams instead of one line on his left; dark
  grey shirt instead of sand; near-photoreal with a gradient background instead of stylised and flat; no notebook; no
  visible teal ring in the eyes; palms turned up in a presenting gesture with bent wrists. → Prompt rewritten: style
  and background first, the one teal line and the shirt colour stated as contrasts, the strap's path spelled out
  end to end, palms toward the legs with straight wrists.
- **Try 2** (`front.txt` second version, seeds 1–4, ~47 s each, 9.4 GiB peak; `~/Desktop/animation-tool-data/characters/nate/references/drafts/try2/sheet.png`). Now right in
  all four: stylised flat shading, sand shirt under a charcoal jacket, one teal line, towel, satchel at his left hip,
  boots. Still wrong in all four: the strap hangs from his left shoulder instead of crossing his chest; the teal line
  is on his right side (picture left), not his left; palms toward the camera. Notebook only in seed 3, floating behind
  the shoulder. Soft floor shadows; floor tiles in seeds 1 and 4. Best: **seed 2** (clean background, square stance,
  legs apart, the face). Four seeds ignoring the same words means the prompt can't fix it: fixes go in as edits of
  the chosen picture (`model-from-reference` §2), not more prompts.
- **Chosen: try 2, seed 2** (Joey, 2026-12-12) — "twos the best" — without the towel ("too much … kind of just in the
  way") and without the teal line ("almost too much detail"); everything else as drawn, the strap over the left
  shoulder included (`docs/characters/nate.md`).
- **Edit 1** (`edit-remove-details.txt`, seeds 1–3 on seed 2, Dev model's flow_match recipe; ~98 s each, 10.2 GiB):
  the towel and the line went, face, pose and clothes kept — but every seed filled the flat background with a noise
  pattern, seed 3 speckled the jacket, the canvas snapped to 1760×2336, and the line work moved a few pixels (face
  3 px down, boots 5 px up after scaling). So the edit is used only where it was meant to change something:
  `tools/characters/composite_edit.py` pasted seed 2's edit into a box round the towel (956,615–1135,848; shift 0,+2;
  ring difference 4.3/255) and one round the line (746,716–818,1310; shift 0,−1; 4.8/255). The line's glow went but a
  dark-teal stripe stayed; `tools/characters/inpaint_colour.py` filled the stripe and its dark borders from the
  surroundings (OpenCV Telea), the mask found in the original where the glow is vivid (median colour 130,229,217,
  tolerance 110, grown 4 px; 6,907 px). Result: `~/Desktop/animation-tool-data/characters/nate/references/front/front-v2.png`
  — 76,453 px changed, none outside the two boxes; no teal left on the jacket. **Approved (Joey, 2026-12-12:
  "Continue").**

## Base body (the template the clothes go over — `docs/characters/nate.md` §What he teaches, 1–2)

- **Base 1** (`edit-base-body.txt` on front v2, seeds 1–2 with each edit scheduler, ~100 s each, 10.2 GiB;
  `~/Desktop/animation-tool-data/characters/nate/references/drafts/base1/sheet.jpg`). Charcoal fitted tee and shorts
  (contrast with the light background for the cut-out), barefoot (feet belong to the body; boots are a garment).
  **flow_match filled the background with noise in both seeds; flash kept it clean in both** — flash is now the
  runner's edit default. Flash 1 is the leaner (the brief's "lean build"); flash 2 more muscular. Shorts came with
  pockets and a fly rather than a plain base layer — no matter for the shape. Fit check against front v2
  (`~/Desktop/animation-tool-data/characters/nate/references/drafts/base1/fit-check.png`, after scaling 1760×2336 → 1728×2304): the base silhouette lies inside the clothed
  one but for a thin rim of line work (4.3% of its pixels, the edit's ~0.5% rescale and redrawn outlines); figure
  height 2151 px base vs 2140 clothed. **Approved: flash 1** (Joey, 2026-12-12: "Proceed") — kept as
  `~/Desktop/animation-tool-data/characters/nate/references/base/base-v1.png`.
- **Cut-out** (`tools/characters/cutout_flat.py`, no model): background measured in the corners (153,138,140; spread
  under 1 level); below row 2100 the floor shadow — the background's own colour at ~0.82 brightness (126,113,114) —
  counted as background (249,315 px). Figure 288–1487 × 107–2271; the lowest skin at 2267. Checked on magenta: no
  shadow, open finger gaps, clean hair:
  `~/Desktop/animation-tool-data/characters/nate/references/base/base-v1-cutout.png`.

## 3D

- **Base v1, seed 1** (`tools/characters/image_to_3d.py`, TRELLIS.2 1024 cascade; 89 s, 2.67 GiB, 2,482,688 faces;
  `~/Desktop/animation-tool-data/characters/nate/meshes/base-v1/`, review renders by `tools/characters/render_views.py`
  in its `renders-seed1` folder). Right: a whole, coherent body from one picture — profile with brow, nose and chin, an invented
  back of the head and body that agrees with the front, separate fingers, toes, knees. To fix: the reference's ink
  outlines came through as dark lines in the colours and as shallow grooves in the shape (round knobs at elbows and
  knees, a band under the chest); the tee and shorts are fused to the body (fine for a base layer this fitted); units
  are TRELLIS.2's 1-unit cube, not metres; 2.5 M faces raw.
- **Clean re-draw** (Joey, 2026-12-12: "Proceed as you recommend"; `edit-clean-render.txt` on base v1, seeds 1–3,
  ~92 s each). It did **not** remove the outlines: close up, jaw, nose, eyelids and knee are still drawn, only thinner
  and softer; the edit kept the picture's structure, line work included, and desaturated it (tee and shorts mid-grey,
  skin greyer, floor shading). Seed 1 kept the flattest background (corner spread 1.2–1.5) and cut out cleanly
  (`~/Desktop/animation-tool-data/characters/nate/references/clean/clean-v1-cutout.png`; the soft outline helps the
  key where the grey tee is near the background colour).
- **Clean v1, seed 1** (TRELLIS.2 1024 cascade, 34 s, 2,254,662 faces;
  `~/Desktop/animation-tool-data/characters/nate/meshes/clean-v1/`). Against base v1 in grey renders: smoother arms
  and shins, no elbow knobs, no ball in the palms, cleaner profile — **the better source shape**. Both keep knee-cap
  pads and a band across the chest: forms the picture draws (a tee fold, shaded kneecaps), not ink. The rest goes in
  the mesh step every image-to-3D shape needs anyway (`blender-game-characters` §4: voxel remesh closed, Taubin
  smoothing, decimate to budget), where grooves narrower than the voxel size vanish.
