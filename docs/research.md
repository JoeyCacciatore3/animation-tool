# Research — rigs and animation for our own characters and creatures (2026-12-12)
_Moved here 2026-12-12 from Keepsake Isle (`the-enclosure:docs/research/rigs-and-animation.md`), where the research
began; `the-enclosure:` paths are that repository's files. The design built from it: `DESIGN.md`._
_Joey (2026-12-12): "a better rigging system and animation system so we can create a more life-like 3D character …
instead of having the Chibi form … more of a standard humanoid … our own rigging for monsters … large bosses or
different monsters … are these all separate rigging or is there an intelligent smart way to do this?"; "a human as
[the base] … elves or whatever … still have more or less the same base core". **The goal (Joey, 2026-12-12): "creating
our own unique animations and rigging so we can truly create our full own library and update areas as needed"** —
every motion ours, made by us; borrowed clip libraries are what it replaces, never its source. For any future
project; RESEARCH. ✓ read at the source · (2nd) a write-up · ⚠ inferred. The craft of rigging, weights, retargeting and
exporting: skill `blender-game-characters` (its §1–2 already holds proportion classes and the retarget's steps)._

## 1. One skeleton or many? Engines' answer: shared where bodies are alike, shared blocks where they're not
- **Compatible skeletons** ✓ (Unreal 5.9, "Retargeting Bipeds with IK Rig"): characters "with similar proportions and
  hierarchies" share one skeleton and its animation directly.
- **Retargeting by chains, not bones** ✓ (Unreal 5.9, "IK Rig Animation Retargeting"): each rig names its chains —
  spine, arms, legs, neck, head (fingers optional) — and a retarget root (the pelvis); chains map by name, "if your
  target character contains more arm joints than your source, the retargeting behavior still works", which is how one
  library serves "characters with vastly different skeleton hierarchies and proportions"; IK goals after the copy to
  plant feet and keep stride.
- **Rigs assembled from blocks** ✓:
  - Unreal's **Modular Control Rig** (5.9 docs; experimental): modules — spine, neck, arm, leg, foot, finger, and for
    animals a hind leg (three-bone, reverse joint), an animal spine (hips and chest apart), a variable-length neck, a
    tail with dynamics — joined at sockets by connectors that "work on many different skeletons". At Unreal Fest 2024
    (a transcript (2nd)) Epic rigged a zebra "in about a minute", the same modules on an elephant (the tail module as
    its trunk), and an alligator with quadruped modules below and biped above.
  - Blender's **Rigify** (Blender 5.3 manual ✓): a meta-rig is "an assembly of bone chains", each chain a sub-rig type —
    spines, tails, heads; arms, legs, paws (front and rear), tentacles, fingers; a face — and "an infinite number of
    meta-rigs can be built from the same rigging blocks"; predefined human, quadruped, cat, wolf, horse and shark;
    one Generate makes every control and deform bone. Free, in the tool our pipeline already scripts.

## 2. Moving many bodies well with little hand animation
- **Physics first, a few poses on top** ✓ (David Rosen, Wolfire, "An Indie Approach to Procedural Animation", GDC 2014 —
  the transcript and slides): the body moves by simple physics ("controller input equals acceleration … never interfere
  with it"); the run is **two key poses**, pass and reach, stepped by the distance travelled like a surveyor's wheel so
  the feet never slide, walk and run blended in stride; interpolation cubic, not linear; crouches and landings through
  **spring-dampers** for easing and follow-through; "first you do no harm to the gameplay". One artist-programmer
  animated a whole game so.
- **Ours today** [M]: KayKit's chibi rig and clip library on Joey's body (`the-enclosure:docs/research/player-movement.md`, `the-enclosure:docs/research/people-who-move.md`);
  monsters each the pack's own rig and clips (`the-enclosure:docs/research/drawing-enemies.md`); no procedural layer beyond a spring tail.

## 3. Making our own clips — tools and terms
- **Blender** — keyframing on a Rigify control rig, scripted export (skill `blender-game-characters`,
  `references/clip-authoring.md`). Free.
- **Cascadeur** ✓ (cascadeur.com plans and EULA, version 27 Nov 2026): AI-assisted posing (AutoPosing — fingers,
  quadrupeds on Pro; it "reads the surrounding environment" since 2026.2), AutoPhysics (a physically accurate version
  of the animation, ballistic arcs, secondary motion), in-betweening, mocap clean-up. **Terms:** Free is non-commercial
  only — and "Commercial Use arises from the time such creation … begins", so a game meant to be sold rules it out from
  the first clip; **Indie** ($96 a year) caps revenue at $100,000 — under Joey's $1M line; **Pro** ($396 a year)
  "commercial use with no limits", retargeting, interaction with the environment. Annual plans keep a perpetual build.
  **Out** (Joey, 2026-12-12: free tools only unless there's an explicit need — `the-enclosure:docs/decisions/tech-stack.md` §Tools
  and services): the free plan can't make a game that's sold, and the plans that can are paid.
- Not yet read: face animation.

## 3a. How acclaimed studios make lifelike motion (read 2026-12-12)
_Joey: "do research into what we could create at the highest quality" — free tools only (§3)._
- **Realistic games mix capture and keyframes.** Uncharted: Drake's Fortune ✓ (Naughty Dog, GDC 2008 slides): mocap
  for "grounding in reality", keyframes for traversal and stunts; the keyframe side used "poor man's mocap" — film
  video reference, trace the extreme poses, add punch to timing, accentuate poses — and the mocap side was thinned
  to key poses so both read alike; about 40% mocap, 60% keyframe (a write-up (2nd)). On top: additive layers (breathing,
  randomness, flinches, ~150 cover poses) and partial-body layers (reloads, face).
- **Anthem** ✓ (its BioWare animator, 80.lv): mocap for locomotion because weight "is very hard to keyframe"; melee
  from mocap then heavily edited; flight, magic and short snappy actions keyed from scratch; 2–4 animators; a polish
  took "a few hours … vs a few days" keying. **BioShock** ✓ (80.lv): mocap as the base, cleaned or replaced as scenes
  matured. **Hitman: Absolution** (Simon Unger, GDC 2013, a summary (2nd)): mocap is a starting point — "flat and
  weightless" until an animator's pass; about the same quality as keyframing in half the time.
- **The Last of Us Part II** (GDC 2021, Mach & Zhuravlov, a summary (2nd); Mach's reel ✓): motion matching for
  locomotion, traversal, melee and cover; player locomotion 2,627 clips, 2 h 17 min; human NPCs share movesets, male
  and female enemies one set; medium and short takes, not long unbroken ones.
- **Creatures — Horizon Zero Dawn** ✓ (Richard Oud, GDC 2018 transcript): the machines were keyframed, animated like
  real animals from video reference (deer, antelope); the body read as rear, body and a leading head; turn cycles of
  0°, 90° and 180° per cycle with their paths drawn on the ground as guides; the big boss built first and its parts
  cut down for smaller machines.
- **Physics on top — Uncharted 4** ✓ (Mach, GDC 2017 transcript): ragdolls powered to follow the animation, soft
  joint motors plus a stabilising controller; full ragdoll for deaths, hand-animated hit reactions.

## 3b. Capturing our own motion, free (2026-12-12)
- Free clip libraries (CMU, ACCAD, 100STYLE) were read and are **not our direction** — the goal is our own library
  (header). Their licences are kept in skill `blender-game-characters` (`references/clip-authoring.md` §5).
- **FreeMoCap** ✓ (docs and repo): free, AGPL-3.0 program; 3D needs two or more cameras, three recommended, a printed
  ChArUco board; phone videos are imported and lined up by sound or a light flash; one person at a time; exports to
  Blender. Its default body model (RTMPose whole-body) is trained on COCO-WholeBody, whose authors say commercial use
  needs a paid licence (rtmlib issue #65) → **out**; its MediaPipe option uses BlazePose GHUM 3D, weights Apache 2.0
  (model card ✓) → usable. Validation (a dissertation, as the docs report it (2nd)): walking within ~30 mm against
  marker capture; MediaPipe's smoothing lags fast moves. ⚠ Not yet checked: that AGPL leaves the recordings ours; how
  well it turns points into bone rotations (forearm twist, fingers).
- **Motion matching code:** Daniel Holden's example (MIT ✓, builds for the web); the data it ships with is LAFAN1,
  non-commercial, so it would run on our own data.

## 3c. What it could mean: our own library at the highest quality, free ⚠
- **Every clip made by us,** through our own animation tool (§4): the agent's base by automated methods, Joey's
  edits by eye. Sources of the base, all ours: video Joey films (traced, as Naughty Dog's "poor man's mocap"), our own
  capture (FreeMoCap with MediaPipe and phones — only after a test shows fast moves hold), procedural motion (§2).
- **Locomotion's weight** — why studios capture it — comes from our own recordings and the procedural layer, then
  the edit pass. Motion matching later, on our own data, if its cost fits a phone (unmeasured).
- **Creatures:** keyed from animal video reference (Horizon), procedural on top (§2).
- **Physics on top:** powered ragdoll for deaths and falls, keyed hit reactions (Uncharted 4).

## 3d. Existing browser animation tools — to learn from or build on (read 2026-12-12)
- **Mesh2Motion** ✓ (mesh2motion.org, its repo): code MIT, rigs and animations CC0, ~3,900 GitHub stars, one
  developer since 2023 (Scott Petrovic). Mixamo-like: import a model, pick a skeleton type, fit the bones, auto-skin,
  apply clips, export GLB/FBX. Skeleton templates for humans, birds, dragons, spiders, kaiju, foxes, horses, fish,
  snakes; Blender source files of every rig and clip published. ⚠ Not a key-by-key editor as far as its pages show.
- **AnimStudio** ✓ (repo, PROJECT.md): AGPL-3.0, "the licence covers AnimStudio's code, not what you make with it".
  Closest to our tool: **one command registry** runs menus, shortcuts and the AI's 44 MCP tools alike (Claude sees the
  viewport, keys poses, adjusts sliders); a **base layer + additive "My edits" layer**, so hand edits never damage the
  motion under them; sliders (stride, energy, lean, arms out, keep head level…); drag-a-dot posing with IK, lock feet,
  mirror and flip, pose library, dope sheet, graph editor; foot contacts with slide/sink checks; retargeting; a
  standard skeleton with fixed names and identity rest rotations so moving a joint keeps every clip; a pure engine core
  run by Node tests. Humanoids only; built around borrowed packs; video capture (MediaPipe) parked.
- **Pose Studio** ✓ (repo): GPL-3.0+, for Unreal's Manny rig only. Dope sheet and graph editor side by side,
  animation layers, live mirroring, IK/FK per limb, and a **"body follow"** solver — a reach spreads through shoulder
  and spine while the legs hold, lifting a foot shifts the pelvis to the standing leg (no momentum, no uneven ground);
  core (keys, curves, layers) apart from the three.js scene; tests against the real rig. Live web app to try.
- **Three Animation Studio** (MIT): a general modelling-and-animation studio on three.js; character tools an add-on.
  Smaller ones: tigerabrodi's skeleton editor (MIT), o-stahl's keyframe tool (MIT), Roboticela Animator (AGPL,
  archived), Animateur (MediaPipe from video, previs).
- **Licences** ⚠ (to read in the licence texts before code is reused): MIT code can be built on freely; GPL/AGPL code
  copied in makes our tool GPL/AGPL when shared; studying any of them for ideas is free.
- ⚠ Mostly recent one-developer projects; their quality is unmeasured — tried before anything is taken from them.

## 3e. The plan to the tool — APPROVED (Joey, 2026-12-12: "Go ahead")
Each step shown to Joey and approved before the next. 1 **core machinery** (rest poses, rotations, blending, additive
layers, IK, foot planting, root motion, retargeting, ragdolls — skills checked against primary sources, gaps filled);
2 **automated posing** (few points placed, the body follows; free and open); 3 **what professional tools give
animators** (Blender, Maya, Unreal); 4 **the engine landscape** (browser renderers and physics,
`the-enclosure:docs/decisions/tech-stack.md` §Engine); 5 **faces** (short); 6 **the tool designed** from 1–5 and the reference apps,
shown to Joey, then a new project with the knowledge ported. Mesh2Motion's CC0 rigs and clips downloaded as a
reference library — **downloaded 2026-12-12 to its own Desktop folder** (Joey: "its own folder … localized … not
overlapping or interfering with anything else"): project `mesh2motion-library`, `~/Desktop/mesh2motion-library`, its
README the inventory and licence exceptions.
**Step 1 done 2026-12-12:** the skills audited (most explained engine use, not the machinery); a baseline test showed
what a model gets wrong unaided (hips dropped for reach, contacts by height, loops by linear spread, no precision
floor); new skill `animation-systems` holds only those lessons, from Holden's articles, Kavan's skinning paper, the
glTF skin tutorial, Rapier's joint docs and three.js r187 source; `blender-game-characters` retargeting got the
velocity-first contacts and the crouch warning. Not covered yet: motion matching (later, if wanted), faces (step 5). The agent's idea, not decided: the
animation tool and the map editor share one core (one command set for Joey and the agent) — looked at in 6.

## 3f. Automated posing — a few points placed, the body follows (step 2, read 2026-12-12)
- **Unreal's IK Rig** ✓ (5.9 docs, "IK Rig Solvers"): a **stack of solvers run in order** — Body Mover first (moves
  and turns the hips from where the feet goals are; humanoids set its rotation to 0 or the body leans toward the moved
  goal; for many-legged creatures the rotation looks right), then Limb IK per arm and leg, or **Full Body IK** (many
  goals at once, each pulling on the whole body). Full Body IK's controls per bone: **stiffness** (0 free … 1 locked —
  the pelvis is stiffened because it "is rotating too aggressively"), **limits** per axis (free, limited min/max,
  locked), **preferred angles** (which way a knee or elbow bends); globally: iterations, a mass multiplier (larger
  characters need it higher, and more iterations), stretch, root behaviour. Bones can be excluded from the solve.
- **FABRIK** ✓ (Aristidou & Lasenby 2011, the paper; extended 2016): works on joint positions, not angles — each
  joint placed on the line toward its neighbour at its bone's length, backward from the goal then forward from the
  root, repeated; few iterations, "visually realistic poses". Several goals: each chain solved in to the joint where
  chains meet, that joint placed at the average, then out again. Joint limits applied at every step (a bone's swing
  and its twist limited separately).
- **Learned posing — ProtoRes** ✓ (Unity Labs and Ubisoft La Forge, arXiv 2106.01981; licence read): a network
  trained on high-quality motion capture builds a whole natural pose from any few effectors (positions, rotations,
  look-at targets, each with a tolerance); beat FinalIK (a commercial IK tool) on accuracy. **Its code is licensed
  "for non-commercial academic research purposes only" → out.** The method is published; trained on our own
  library it could be ours later — ⚠ only once we have enough motion of our own.
- **Pose Studio's body follow** (§3d): a reach spreads through shoulder and spine while the legs hold; lifting a foot
  shifts the pelvis to the standing leg — balance by the skeleton's lengths, no momentum.
- **What it could mean** ⚠: our tool's posing is a solver stack like Unreal's, built from methods that are free to
  implement (two-bone analytic, FABRIK, position-based full body), with stiffness, limits and preferred angles held
  per skeleton family as data Joey can edit — the "named settings". IK changes the pose as little as possible
  (`animation-systems` §5). A learned pose model is a later layer, trained on our own clips.

## 3g. What professional tools give animators (step 3, read 2026-12-12)
- **Blender 5.3** ✓ (manual, "Editing F-Curves"): besides move/scale/snap, copy/paste (pasted relative to the playhead
  or a neighbouring key, and **flipped** left↔right), mirror in time or value, decimate (by count or by an error
  margin), bake, clean — a family of **slider tools** on selected keys, dragged live from −1 to 1: **Breakdown**
  (an in-between from the two neighbouring keys), **Blend to Neighbor**, **Blend to Default**, **Ease** (S-curve,
  bend and sharpness), **Blend Offset** (shift a block to meet a neighbour), **Blend to Ease**, **Match Slope**, **Push
  Pull** (exaggerate or flatten against the straight line), **Shear**, **Scale Average**, **Scale from Neighbor**,
  **Time Offset** (slide a curve in time, wrapping); smoothing by **Gaussian** or **Butterworth** ("preserves the
  peaks", may ripple on sudden changes). Pose side: copy/paste pose, **paste flipped**, a pose library, propagate a
  pose across frames.
- **Unreal 5.9 Animation Mode** ✓ (docs): **Poses** — saved poses applied whole or by a **blend slider** (0 = keep
  current, 1 = full pose, the delta between them), mirrored by name pattern and axis; **Tweens** — the same −1…1
  in-between family; **Snapper** (snap a control to another over a frame range); **Trails** (motion paths);
  **Pivot** (a temporary pivot to rotate around); space switching and constraints; values shown relative to each
  control's rest ("zero-point").
- **Naughty Dog's own tools** ✓ (Uncharted slides, §3a): a pose and hand library (iToons), a **time-warp curve** to
  retime a whole clip, a visible **arc** of a point's path with its keys editable on it, layers, an FK rig handled
  like IK.
- **What it could mean** ⚠: the tool's hand-editing side is this set — dope sheet and curves; the −1…1 slider family
  on keys and poses; pose library with partial blend and mirror; motion paths editable in the viewport; retiming
  curve; layers. Every one is a command on data, so the same edit is available to Joey's hand and to the agent
  (§4 Decided "both worlds").

## 3h. The engine landscape for the tool and the next game (step 4, read 2026-12-12)
Earlier surveys hold the rest: renderers and shipped browser games `the-enclosure:docs/research/rendering.md` §1; Unreal, Unity and Godot on the
web `the-enclosure:docs/research/map-building.md` §5; physics libraries `the-enclosure:docs/research/collision-shapes.md` §3. Versions and licences from npm (2026-12-12):
| Library | Latest | Licence | What it adds for animation |
| --- | --- | --- | --- |
| three.js | 0.187.0 (2026-10-30) | MIT | a renderer and mixer; IK (CCD) and the rest as addons or our own code |
| Babylon.js | 9.39.0 (2026-12-08) | Apache-2.0 | ✓ 9.0 (2026-03): **animation retargeting built in** (name matching, rest-pose compensation, root scaling, ground correction, morph targets) with an interactive tool; ragdoll physics (7.0), Havok physics plugin (`@babylonjs/havok` 1.3.14, MIT), nav mesh, its own editor and inspector |
| PlayCanvas | 2.24.4 (2026-12-09) | MIT | WebGPU "Beta" at the last check (2026-10-30) |
| Rapier | 0.21.0 (2026-09-25) | Apache-2.0 | joints with motors, multibody (tree) joints; no ready ragdoll-follow |
| **Jolt** (`jolt-physics`) | 1.1.2 (2026-11-21) | MIT | ✓ **a ragdoll built in**: skeleton, ragdoll settings, swing-twist joints, and `DriveToPoseUsingKinematics` / `DriveToPoseUsingMotors` (follow an animated pose) — exposed in the JS build (`JoltJS.idl`); deterministic when the same binary runs the same calls in the same order; ~944 KB gzip against Rapier's ~1,645 KB (Nov) |
| PhysX (`physx-js-webidl`) | 2.9.1 (2026-10-24) | MIT | not read further |
- **What it could mean** ⚠: none of these locks the tool in if its **core is renderer-free** — poses, curves, IK,
  layers and commands as plain TypeScript run by tests, the renderer only drawing (as AnimStudio and Pose Studio are
  built, §3d). Then three.js stays Joey's preference while Babylon's retargeting and Jolt's ragdoll are measured
  against our own. For physics on top of animation, Jolt fits best on paper (ready drive-to-pose, smaller); physics
  draws, never decides (`the-enclosure:docs/decisions/tech-stack.md` §Multiplayer). **Not measured:** any of them on a phone.

## 3i. Faces (step 5, read 2026-12-12 — kept short: Joey said facial detail isn't required)
- **Expressions as named shape sets** ✓ (VRM 1.0 spec, `expressions.md`, an open glTF extension): presets for
  emotions (happy, angry, sad, relaxed, surprised), lip sync (aa, ih, ou, ee, oh), blink (both, left, right) and gaze,
  plus custom ones; each a 0–1 value bound to morph targets (or a material colour). Lip sync, blink and gaze are
  **procedural** (made by the system) and collide with emotions — "`aa` … at the same time as `happy` … the mouth opens
  too much"; "`sad` and `blink` … eyelids pierce cheeks" — so each expression says whether it **blocks** or **blends**
  them.
- **Face capture from a webcam, free** ✓ (MediaPipe Face Landmarker, Google's docs and source, Apache-2.0; the model
  cards' Apache-2.0 per their bundle (2nd)): 478 face points and **52 expression values** with the names Apple's ARKit
  uses (browDownLeft, jawOpen, eyeBlinkRight, mouthSmileLeft …), in the browser. Left/Right are the subject's own
  side; a mirrored selfie image swaps them. Measured error (its model card, as summarised (2nd)): mean deviation 0.199.
- **Lip sync from recorded speech, free** ✓ (Rhubarb Lip Sync, MIT; "the resulting lip sync data belongs to you
  alone"): six basic mouth shapes (the Hanna-Barbera set) plus three optional, from English speech recognition or a
  phonetic mode for other languages; a dialogue text file improves it.
- **What it could mean** ⚠: if faces come, one named set of shapes per face family (VRM's presets, or the 52 ARKit
  names for capture), edited in the same tool as the body; Joey's face filmed with MediaPipe could draft
  expressions as the body's video drafts motion. Not checked: faces by bones instead of shapes, and their cost on a
  phone.

## 3j. Making a character's body from pictures, free and on this machine (read 2026-12-12, for `characters/nate.md`)
This machine: RTX 5070 Ti 16 GB (driver 595, CUDA 13.2), 30 GB RAM, Blender 5.3.1; system `nvcc` is 12.0, older than
the 12.8 the 50-series needs (TRELLIS.2 compiles CUDA extensions) — a newer toolkit goes in the tool's own environment.
- **Pictures — HiDream-O1-Image-Dev** ✓ (its repository's `LICENSE`, plain MIT, © 2026 HiDream.ai; Hugging Face
  metadata `license:mit`; built on Qwen3-VL, Apache-2.0): text-to-image, instruction editing and up to 10 reference
  images in one 8B model, up to 2048². Runs on 16 GB (2nd: vram16.ullu-egg.com, fp8, 2048² in ~16 s, ~10.3 GB). Its
  optional prompt agent is Gemma 4 31B under Google's own terms — not needed. **Alternate for turning the approved
  front into other views: Qwen-Image-Edit-2511** ✓ (Hugging Face metadata `license:apache-2.0`; 2nd: ~15.4 GB on 16 GB).
  Training data: neither discloses it — an unknown, recorded rather than guessed.
- **3D from a picture — TRELLIS.2-4B** ✓ (its `LICENSE` MIT; its `pipeline.json` names the parts): image encoder
  **DINOv3** ✓ (Meta's DINOv3 License, read: royalty-free use, reproduction, modification and distribution, no
  commercial limit; terms on trade controls and military use, an indemnity, and Meta may amend it); background remover
  **RMBG-2.0** (BRIA: non-commercial unless agreed — **out** under our rule; skipped by giving TRELLIS.2 a picture
  already cut out). Trained on Objaverse-XL, whose objects keep their own licences. Microsoft states **24 GB minimum**.
  On a 16 GB RTX 5070 Ti (2nd, measured by others): the official code at 1024 peaked ~12.7 GB with low-VRAM
  offloading (Digital Garden, 2026-11-02). ComfyUI's int8 route turned an anime character's colours near-black in
  every run while the shape stayed good (vram16) — use full precision; Nate's colours are repainted by zone anyway.
  **Espalier — out** (its README, read 2026-12-12): its current 2.1 builds the shape with Hunyuan3D-2.1 (rejected
  below), cuts out with RMBG-2.0 and paints with a paid GPT endpoint by default; the 1536 tiling others measured was an
  earlier version.
- **TRELLIS.2's own dependencies, read one by one (2026-12-12)** ✓: CuMesh, FlexGEMM, utils3d MIT; flash-attn BSD-3;
  **nvdiffrast and nvdiffrec: NVIDIA source code licences, "non-commercially … research or evaluation purposes
  only"** — used by its renderers, its texturing pipeline and `o_voxel.postprocess` (GLB export with texture baking);
  **CuMesh's bundled cubvh** carries instant-ngp's NVIDIA licence (same limit; its README credits instant-ngp) and is
  built into `cumesh._cubvh`, used only by remeshing and that GLB export. TRELLIS.2's **shape path needs none of
  them**: our copies are patched so they are neither built nor loaded (`../tools/characters/patches/`), and
  `../tools/characters/image_to_3d.py` stubs the background remover and reads every model from pinned local copies
  offline. **DINOv3 is gated on Hugging Face with manual approval**; Joey asked for instant access (2026-12-12), so
  it comes from an ungated copy its licence permits (redistribution with the licence included), verified before use:
  Meta's page still shows the file's size (1,212,559,808 bytes) and its small files' git hashes, though not the
  weights' hash; **nine independent copies share one SHA-256** (`dcb2e451…`) at that size with Meta's own config,
  preprocessing and licence files; and the copy used (`camenduru/dinov3-vitl16-pretrain-lvd1689m@3c276edd`) equals
  **timm's independent conversion value for value** (`timm/vit_large_patch16_dinov3.lvd1689m@30c11095`; 303,079,424
  values in 318 tensors, largest difference 0.0; the q/v biases timm drops are exactly 0). Meta's licence binds
  whoever uses the weights, wherever the copy came from.
  **First result** (Nate's base body, 1024 cascade, seed 1): 89 s, 2.67 GiB peak PyTorch allocation with its low-VRAM
  mode, 2,482,688 faces — a coherent body from one picture (profile, back of head, fingers, toes); the drawing's ink
  outlines come through as dark lines and shallow grooves (elbows, knees, chest band).
  Environment: `~/ai-tools/envs/trellis2` — torch 2.8.0+cu128, flash-attn 2.8.3 (prebuilt wheel, runs on sm_120:
  max difference to PyTorch's attention 0.004 in bf16), CUDA 12.8.1 toolkit installed toolkit-only in
  `~/ai-tools/cuda-12.8` (NVIDIA's runfile, md5 checked, `--nox11` when no terminal); o-voxel's build needs
  `MAX_JOBS=2` here (8 jobs passed the 75 % memory cap).
- **Rejected:** Hunyuan3D 2.x (its licence's Territory excludes the EU, UK and South Korea, output included —
  `model-from-reference` §2a); FLUX.1 [dev] (non-commercial).

## 3k. From a dense generated mesh to an animation-ready one (read 2026-12-12, Joey: "tools to improve details or remove triangles more efficiently")
- **What animation needs is edge loops**, not just fewer triangles: closed rings around eyes, mouth and joints, so a
  bend doesn't pinch or fold (LCQRemesh's page: without loops "the lids and lips crease and fold"). Plain decimation
  and plain quad remeshers don't make them.
- **LCQRemesh** (2026, Apache-2.0, `github.com/3dlg-hcvc/lcqremesh` — read: README and project page): quads with
  closed loops, enforced as constraints in the parameterisation; mirror-symmetric inputs meshed exactly symmetric; a
  quad count as input. On 101 artist meshes: 36.0 % of the artist's loops (next best 26.0 %), best quad quality, and
  closest to the artist's mesh under face rigs (normal error 4.0° vs 5.1–7.8°). Its better field comes from a VLM
  (CrossLift, Gemini — paid); without it, AutoRemesher's field runs locally (`--field autoremesher`,
  `install.sh --no-crosslift`). **Licences read** (2026-12-13, repo `b6c6763` with its submodules; files in the
  clone, not the README): LCQRemesh Apache-2.0; AutoRemesher MIT (its sources compiled: Eigen MPL2, TBB Apache-2.0,
  meshoptimizer and isotropicremesher MIT; its Qt GUI parts are not built); OpenMesh BSD-3; CrossLift MIT (unused);
  **libQEx GPL-3**, linked into the `qex_extract` program; Python: scikit-sparse uses SuiteSparse CHOLMOD (modules
  LGPL-2.1 and GPL-2), the rest permissive. The GPL parts are tools we run, not code we ship: the GNU FAQ
  (`gpl-faq.html#GPLOutput`) says a program's output takes the copyright status of its input, so the meshes stay ours;
  our repo calls the `lcqremesh` command and never links or copies its code. Install needs conda — Miniforge
  (installer BSD-3, conda-forge packages only; each package keeps its own licence).
  **Installed** 2026-12-13: Miniforge 26.9.4-2 (SHA-256 checked against GitHub's release digest) in
  `~/ai-tools/miniforge3`, batch mode, shell files untouched; env `lcqremesh` (Python 3.13, GCC 15.3, 112 conda-forge
  packages); C++ built with `JOBS=6`. Pitfalls: `mamba env create` asks for confirmation (set `CONDA_ALWAYS_YES=true`
  when not at a terminal); `install.sh` prefers mamba, and mamba 2.9's `run --no-capture-output` hands bash's `exec` a
  `--` it rejects, so the C++ step fails while a piped run still ends 0 — build with
  `conda run -n lcqremesh --no-capture-output bash cpp/build.sh`. Check: a capsule (4,608 triangles) at `--quads 500`
  with `--field autoremesher` gave 538 quads, 27 closed loops, 0 inverted, 5.9 s, 275 MB.
- **What a TRELLIS.2 mesh needs before remeshing** (measured on Nate clean-v1, 2026-12-13): 9,552 pieces — body,
  **two leg shells pushed ~3 % of the height into the hips**, two eye discs, crumbs (1.75 % of the area) — 20,244 open
  edges, 33,751 edges on 3–4 faces, and **inconsistent face orientation**: a line through the chest crosses the
  surface twice, both crossings facing the same way (front out, back in); 45 % of faces point away from the body axis,
  signed volume negative. Consequences: OpenMesh's decimator refuses it; **Blender's voxel remesh** (OpenVDB) returned
  flat horizontal slabs (0.48 of 3.05 area units, the largest piece 31 %); the **generalized winding number** (libigl
  2.6.3, fast and exact agree) reads ≈0 inside the chest — it tolerates holes and overlaps but needs consistent
  orientation. **What works** (Joey, 2026-12-13: "Proceed as you recommend"): an orientation-free outside flood fill
  on a voxel grid, the closing done in **exact distances** — `../tools/characters/retopo.py`. The wall must be 2
  voxels on clean-v1 (1 leaked into the chest: solid volume 0.0076 vs 0.1378; 3 the same; 5 bridged the thighs). A
  first version closed by voxel labels (grid-step distance against the wall) and left a visible stair pattern over
  the whole body; the exact closing — the flooded outside's boundary placed by exact distance, then the level one
  wall back inside it by exact distance to it — is smooth (renders compared), 0.020 % of the height off the dense
  mesh on average (p95 0.095 %, was 0.037 / 0.155), one closed piece, genus 0, 47 s; on a capsule p95 0.53 → 0.048 %.
- **Mirror** (Nate's design: "symmetric body, asymmetric gear"): Nate as generated is mirror-symmetric in x = 0 to
  0.063 % of the height on average, under 0.1 % in every region but the hair (up to 2.1 %). The tool mirrors the distance
  field (`--mirror auto`: keeps the half that changes the shape least; left 0.0471 vs right 0.0452 % — a near tie
  that flipped between two runs, so either half is fine). Result: **exactly mirrored topology** from both remeshers
  (every vertex has a partner at its exact mirror position, every quad a mirror quad), and LCQRemesh detects the
  symmetry and meshes one half.
- **Comparison on Nate clean-v1, mirrored** (2026-12-13; 20k-vertex input read from the same file by both; doublets
  removed from both; measured against the closed surface;
  `animation-tool-data/characters/nate/retopo/clean-v1-mirrored/retopo.json`, unmirrored run beside it):

  | target | method | quads | closed loops | irregular | folded quads | mean shape | mean / p95 off (% of height) |
  |---|---|---|---|---|---|---|---|
  | 2,000 | LCQRemesh | 2,150 | **101** | 68 | **0** | 0.973 | 0.099 / 0.29 |
  | 2,000 | QuadriFlow | 1,974 | 44 | 103 | 2 | 0.950 | 0.095 / 0.29 |
  | 5,000 | LCQRemesh | 5,070 | **151** | 106 | **0** | 0.982 | 0.052 / 0.17 |
  | 5,000 | QuadriFlow | 4,168 | 71 | 134 | 4 | 0.945 | 0.061 / 0.20 |
  | 10,000 | LCQRemesh | 10,072 | **233** | 132 | **0** | 0.986 | 0.030 / 0.10 |
  | 10,000 | QuadriFlow | 8,006 | 53 | 190 | 14 | 0.939 | 0.056 / 0.20 |

  "Mean shape" = mean scaled Jacobian (1 = square). LCQRemesh: 2–4× the loops, no folds, better quads, as close or
  closer; 15–40 s vs 1–2 s. Unmirrored, the same picture (LCQRemesh 93/154/194 loops, 0 folds; QuadriFlow 46/43/29
  loops, up to 77 folds at 10,000). Its loops ring the arms and legs; neither makes eye or mouth rings at these counts
  (too few quads on the face). All twelve results: one closed piece, genus 0. One seed, AutoRemesher's field (not
  CrossLift). An earlier table here was measured through two bugs since fixed (the stair-stepped surface; a QuadriFlow
  seam weld by distance that merged wrong points) and is replaced.
- **Doublets cause the folds**: LCQRemesh leaves valence-2 vertices (4–19 per result), and 13 of its 14 folded quads
  touched one. Merging each doublet's two quads into one (repeat until none) removed every LCQRemesh fold on the
  mirrored body.
- **QuadriFlow in Blender 5.3.1, two traps** (source `editors/object/object_remesh.cc`, `blenkernel/intern/
  mesh_mirror.cc`): it refuses any mesh with an edge shorter than 1e-4 on every axis (absolute units, "needs to be
  manifold" message); and with `use_mesh_symmetry` it mirrors its half without a merge map, so the halves come back
  **unwelded** along the plane (its 0.005 tolerance unused) — every loop crossing the middle is cut. No weld distance
  works (at 10,000 quads partners lay up to 0.0057 apart, other seam points 0.0051): the halves are exact mirror
  images, so weld each seam point to the one at its exact mirror position. It is also sensitive to input rounding
  (the same mesh in memory and through a 9-digit OBJ gave different results, one with a broken seam).
- **QuadriFlow** (Blender's Remesh → Quad; library BSD-3) and **QRemeshify** (QuadWild Bi-MDF in Blender, GPL-3 — a
  tool licence, our output stays ours): even quads, guided by marked edges, few loops — scored barely above a random
  grid on eyes and mouth in FlowTopo's evaluation. **FlowTopo** adds face loops with paid Meta APIs and says joint
  loops are "not implemented yet". **TopGen** (2026 paper): learned layouts, more robust on AI-generated meshes —
  code and licence not checked.
- **Detail lives in textures, not triangles** (`blender-game-characters` §4): bake a normal map from the dense source
  onto the light mesh (Blender's baker, free), and measure the light mesh's distance to the source so "efficient" is a
  number.

## 3l. A base topology for the human template — MakeHuman's hm08 (read and measured 2026-12-13)
Joey (2026-12-13): build the rig right from the beginning for changing hair, mouth open and closed, eyes open and
closed, and changing clothes. Three of the four are decided by the mesh's structure, and Nate's clean-v1 is a fused
clothed statue (hair, tee and shorts in one surface; no scalp, body under the clothes, mouth or eye openings). An
automatic remesher can't give a family template its face rings or shared topology (`blender-game-characters`
`references/uv-zones-and-joint-fitting.md` §4), so the template is authored or taken from an open base mesh.
- **Licence ✓** (read in the files, not only the FAQ): MakeHuman's `LICENSE.md` and MPFB's `LICENSE.md` — the base mesh,
  proxies, targets, textures, clothes (MHCLO), rigs, poses, expressions and mesh JSON are **CC0 1.0**; program code
  AGPL (MakeHuman) / GPL-3 (MPFB); "no claim whatsoever" over output. `base.obj`'s own header: "explicitly released as
  CC0 in september 2020" by its copyright holders. We read the data with our own scripts; their code is not run.
- **What hm08 is** (measured, MPFB `0bf1118c`, `src/mpfb/data/3dobjs/base.obj`, a shallow clone in
  `~/ai-tools/downloads/mpfb2-src`): 19,158 vertices, 18,486 quads (all quads). **Body**: 13,380 vertices, 13,378
  quads, one closed piece, no open edges, no non-manifold edges, genus 0; mirror map for every vertex (9,402 left,
  9,402 right, 354 on the middle — MPFB docs `mesh_metadata.md`). **Helper geometry** (build-time only): eyes (70
  quads each), eyelashes, upper and lower teeth (48 each), tongue (224), hair (198 — a fitting shell for hairstyles),
  tights (2,650) and skirt (684 — fitting shells that clothes follow instead of the legs), genital, and **125 joint
  cubes** (6 quads each) from which rigs place their joints (MPFB docs `rig.md`, strategies CUBE/VERTEX/MEAN/XYZ) — so
  the skeleton follows any reshaping of the body.
- **Seen on renders** (Blender 5.3.1 Workbench, a mid-plane cut): bald head; eye openings with lids round separate
  eyeballs set in sockets; lips leading into a closed **mouth bag** inside the body, with teeth and tongue as separate
  pieces in it. Renders and the one-off inspection scripts: `animation-tool-data/research/makehuman-hm08/`.
- **How it carries pieces (MHCLO, MPFB docs `mhclo.md`)**: every child mesh — clothes, hair, eyes, eyebrows,
  eyelashes, teeth, tongue, lower-detail body proxies — stores each vertex as one base vertex, or three base vertices
  with barycentric weights plus an offset; reshaping the body carries every piece with it (the shared-surface fit of
  `garments-and-gear.md` §4). Each piece lists the body vertices it hides (`delete_verts`) — by index, so for shipping
  it becomes a UV-space mask (`garments-and-gear.md` §3).
- **Its rigs** (MPFB `rigs/`): `default` 163 bones, **60 under the head** (jaw, 11 tongue, lips `oris*`, lids
  `orbicularis*`, brows `oculi*`, cheeks `levator*`/`risorius*`, `temporalis*`, eyes) — the face moved by bones;
  `game_engine` 53 bones in Unreal mannequin names, **no face bones**; `mixamo_unity` 64 (jaw and eyes); Rigify
  `human` 185 (81 face). The asset pack's expressions are not in the repository (`data/expressions/` is empty) — not
  read.
- **Its shape targets** (CC0, in the repository's `data/targets/`, counted): body "macro" targets over sex, age (baby,
  child, young, old), muscle, weight, height and proportions (349 files), regional ones (torso, arms, legs, head, nose,
  ears, mouth …), and **expression units as morphs** per face type — eye closure, slit and opened-up per side; mouth
  open, pursing, corner puller, retraction …; brows; nose (34 per face type, three face types). One topology, so UVs, weights and
  carried pieces stay valid across every body made from it.
- **Compared** (read 2026-12-13): **Quaternius Universal Base Characters** (its page: CC0, 6 bodies in three
  proportion sets — superhero, regular, teen — "average 13k triangle count", 20 hairstyles, `.blend` sources paid).
  Its Modular Outfits pack (CC0 per its `License_Standard.txt`, a copy in `mesh2motion-library`) measured: garments
  as pieces that replace body regions (body, arms, legs, feet; e.g. Male Peasant 12,894 triangles over four pieces), no
  morph targets, a **65-joint skeleton that is MakeHuman's `game_engine` rig joint for joint** (the Unreal mannequin
  layout) plus 12 fingertip and toe-tip end joints — no jaw, eye or twist joints. Its base heads are not on this
  machine: whether they carry face shapes is not checked. A second source (Cinevva's blog, 2026-05-10) reports every
  mesh of the four packs on that one skeleton, hair skinned to it too. **Blender's Human Base Meshes** (blender.org
  demo files: CC0, v1.4.1) are sculpting bases — quads, closed volumes, UVs, a "generic base topology for flexible
  deformation" — no rig or carried pieces named; not downloaded.
- **VRM 1.0 humanoid** (its spec, `humanoid.md`): required hips, spine, head, upper/lower legs, feet, upper/lower
  arms, hands; **optional jaw, leftEye, rightEye**, chest, upperChest, neck, shoulders, toes, fingers; "non-humanoid
  bone nodes between humanoid bones" are allowed — so one skeleton can follow the Unreal layout, add VRM's jaw and
  eyes, and carry twist joints between.
- **Its face shapes tried** (2026-12-13; applied to `base.obj` by our script, Blender Workbench renders, smooth
  shading; `animation-tool-data/research/makehuman-hm08/`): `eye-left/right-closure` move 115 lid vertices each and
  the lashes, not the eyeball — the lid closes fully over it, nothing pokes through. `mouth-open` moves 1,149 face
  vertices and carries the lower teeth (68) and tongue (111) with it, both staying inside the mouth; at weight 1 it is
  a wide yell, so speech would use part of it. (Flat shading on import showed jagged cheeks — a render artefact, gone
  with smooth shading.)
- **What a shape costs in three.js r187** (its `nodes/accessors/Morph.js`, read): all shapes of a geometry go into one
  float texture array, one layer per shape covering **every vertex** (position, plus normal and colour when present,
  4 floats each) — a blink moving 115 vertices costs a full layer. On hm08's body (13,380 vertices, positions and
  normals) a layer is 4096 × 7 texels × 16 bytes ≈ **0.46 MB of GPU memory per shape**, more after glTF splits
  vertices at UV seams; the texture is cached per geometry, so every distinct body shape carries its own. Each vertex
  loops over every shape each frame and fetches only the non-zero ones. Bones add no per-shape memory.
- **Open** ⚠: the triangle budget (the body alone is ~26.8k triangles; no budget measured yet); hm08's realistic
  proportions against Nate's stylised ones (wrap onto his shape, the image-to-3D mesh as the fit target); the face
  method (bones, morphs or both) for glTF and three.js; where a swappable piece's own bones live (hair springs).

## 3m. Joints for swappable pieces, twist and springs (read 2026-12-13)
- **glTF skins** (the 2.0 spec, §3.7.3 and §5.28, fetched and read): each skin's joints "MUST have a common parent
  node … called common root"; a joint node may carry other nodes; a skin's joint order matches its inverse bind
  matrices. Each mesh has its own skin, so a piece's file can hold the shared skeleton plus joints of its own, and a
  loader binds it to the body's joints by name (as `garments-and-gear.md` §3 step 4 gates it: same names, order and
  inverse binds as the body). **Morph displacements "MUST be applied before … skinning"** — shapes first, then joints.
- **Springs — VRMC_springBone 1.0** (its spec, read; status Complete): a spring is a chain of ordinary nodes, each with
  `stiffness`, `gravityPower`, `gravityDir`, `dragForce`, `hitRadius`; colliders are spheres and capsules on any node,
  grouped and listed per chain; a `center` node makes a chain move with, say, the head instead of the world. Its
  reference update (non-normative) is Verlet with inertia `(currentTail − prevTail) · (1 − dragForce)` applied per
  frame, so its look depends on the frame rate unless stepped at a fixed rate (`animation-systems` §4: halflife
  dampers). Implementations named: UniVRM, three-vrm.
- **So, for a piece with its own joints** ⚠: the piece's file carries the shared skeleton (identical names and rest)
  plus its extra joints under one shared joint (fringe chain under `head`, coat tail under `pelvis`) and its spring
  data; the body carries the colliders once for every piece. Loading attaches the extra joints under the named body
  joint.
- **Twist** (`blender-game-characters` `references/limb-twist.md`): twist joints as extra children of the limb segment,
  their rotation baked into every clip (glTF has no constraints; its skinning is linear blend); humanoid joints and
  their keys untouched, so engine humanoid maps still work; the count set by a roll test on our own mesh.

## 3n. How professional creation tools lay out their screen (read 2026-12-13, for Joey's "professional app")
- **Workspaces per task** — Blender 5.3: "predefined window layouts … each geared towards a specific task such as
  modeling, animating" (Layout, Modeling, Sculpting, UV Editing, Texture Paint, Shading, Animation…), switched by tabs
  on the top bar, Ctrl+PageUp/PageDown; its default Layout: 3D viewport, Outliner, Properties, Timeline. A task shows
  the editors it needs, not every editor (manual, Interface › Workspaces).
- **Find any command by name** — Blender's Menu Search, F3: type part of an operator's name, pick with the arrows and
  Enter; it also shows the menu where the operator lives (manual, Interface › Operators).
- **The work centre stage; panels fixed, resizable, collapsible** — Figma's UI3 (blog, June and October 2024): it tried
  floating panels and reversed them after measuring — they "cramped the canvas, especially on smaller screens" and
  "slowed people down" ("Speed is a feature"); shipped fixed, resizable side panels, a slim toolbar, "Minimize UI" to
  collapse the sides, the most-used controls at the top of the properties panel, inputs with visible backgrounds and
  borders, and optional labels so newcomers learn while experts stay fast. A layout should leave "logical places for
  future capabilities to slot in."
- Sources: https://docs.blender.org/manual/en/latest/interface/window_system/workspaces.html ·
  https://docs.blender.org/manual/en/latest/interface/operators.html · https://www.figma.com/blog/behind-our-redesign-ui3/
  · https://www.figma.com/blog/our-approach-to-designing-ui3/

## 3o. Which way is up, left and forward on a character — the standards (read 2026-12-13, for the posing pad)
- **Anatomy** names every direction from the body itself, in the **standard anatomical position** — "standing erect and
  at rest", feet on the ground, arms at the sides, palms forward — never from the viewer, "even when its appendages
  are in another position"; left and right are the subject's own (Wikipedia, Standard anatomical position; Anatomical
  terms of location). Motions are named by the plane they occur in: angular ones (flexion and extension) bring two
  bones together or apart; **rotational** ones turn a part "along a longitudinal axis, such as turning the head"
  (Anatomical terms of motion).
- **glTF 2.0** (spec §3.4): "+Y as up, +Z as forward, and −X as right; the front of a glTF asset faces +Z", metres,
  right-handed. USDZ uses the same (Khronos 3D Commerce asset guidelines).
- **Our five bodies follow it** (measured at rest 2026-12-13): head high on +Y; `hand_l` at x +0.42…+0.49 m, `hand_r`
  its mirror, so the character's own right is −X; the ball of the foot 12–14 cm in front of the ankle (+Z). A
  character facing the viewer has its left on the viewer's right.
- Sources: https://en.wikipedia.org/wiki/Standard_anatomical_position ·
  https://en.wikipedia.org/wiki/Anatomical_terms_of_location · https://en.wikipedia.org/wiki/Anatomical_terms_of_motion ·
  https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html (§3.4)

## 4. What it means ⚠
- **Skeleton families, not one rig per monster.** One **humanoid base** — a standard human proportion, its gameplay
  points named (hands, weapon, tool, bow — `the-enclosure:docs/research/hits-from-animation.md`) — that every humanoid people shares: elves,
  humans, townsfolk as proportions within it (bone lengths, not a new rig), sharing clips and clothes. A second
  humanoid class only where proportions leave the retarget's range (a dwarf, a goblin), its clips retargeted by chains.
  Creatures in **families** — biped, quadruped, bird and winged, serpent and tailed, many-legged — each a template
  skeleton built from the same blocks (spine, neck, leg, hind leg, arm, wing, tail, tentacle), so a wolf and a bear
  share clips and a new beast starts from its family. **A boss** is a family template grown and given its own parts
  (extra arms, a tail weapon, wings) from the same blocks, with its own signature clips on top.
- **Three layers of motion:** a family's authored library (keyframed in Blender) → procedural on top
  (feet placed on 3D ground by IK — the volume world has stairs, slopes and cave floors — springs for tails, ears,
  cloth, look-at, Rosen's physics-first movement) → the gameplay points read from the pose (`the-enclosure:docs/research/hits-from-animation.md`),
  evaluated in the rules.
- **Decided:** free and open tools — Blender for rigging and keyframing, no Cascadeur (Joey, 2026-12-12).
- **Decided — our own animation tool** (Joey, 2026-12-12: "a combination of automated methods plus the method way
  where I can manipulate and edit details … you would create the base and overall animations and I could go through
  and do fine edits … when it comes to details you must need human touch and the human eye"). The agent makes the base
  by automated methods; Joey fine-edits: moves specific points, mirrored where a move is symmetrical and one side alone
  where it isn't, values held as named settings, variants made per scenario. The same split as the world editor (mass
  edits automated, details by eye). Existing tools (three.js and others) are researched first, to build on what
  already works. Nothing designed yet. Like every tool, it takes the same edits from Joey and from the agent (Joey,
  2026-12-12: "both worlds" — `the-enclosure:docs/design/map-rebuild.md` §Every tool). Before it is built, the core machinery is
  understood first (Joey: high-end movement "comes out looking bad" when it isn't); then a new project, the knowledge
  ported over properly.
- **Decided — the look of humans** (Joey, 2026-12-13): "a normal looking human character but we can simplify certain
  aspects that maybe more difficult or cost more triangles … highly detailed work often appears odd and looks strange
  when it comes to certain areas such as hair and eyes". Normal adult proportions; hair, eyes and other hard areas
  simplified. The base topology is hm08 (§3l), free and open, built on into our own.
- **Decided — the face, kept simple** (Joey, 2026-12-13: "This sounds ok but things like tounges may be slightly
  overkill … the tounge probably looks better not moving"): blink as two shapes (left, right); **the tongue is
  static** — no bones or shapes of its own; talking shapes and expressions only when needed, a few shapes, not face
  bones; hair as one solid sculpted piece per style, spring joints only for long locks. (Eyes and mouth simplified
  further below.)
- **Decided — eyes simple too** (Joey, 2026-12-13: "Even things like eyes may be better done simply. These details
  often take too much time and never look great and are not always noticeable."): a flat painted eye (white, iris
  colour, pupil); no wet layers, reflections, lid-follow or gaze animation — the eyes look ahead. The blink stays (it
  works as it is).
- **Decided — the mouth as a shape, the face as three shapes** (Joey, 2026-12-13: "Even jaw may be too much no?", then
  the rule "readable over detailed", README): mouth open and close by hm08's `mouth-open` shape (tested: teeth and
  tongue follow), not a jaw joint — no face weights to paint. The face is blink left, blink right, mouth open (~1.4 MB
  per distinct body in three.js r187). Emotions later as a few clear, readable shapes. No face joints in the skeleton
  (Joey, 2026-12-13, "Proceed as you recommend": a joint added later is a scripted rebuild) — `human-base.md`.
- **Not decided:** the games (so the device and the triangle budget), the family list, capture from video (free,
  commercial-use tools only).
