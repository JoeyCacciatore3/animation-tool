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
  — 76,453 px changed, none outside the two boxes; no teal left on the jacket.
