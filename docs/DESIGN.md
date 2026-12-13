# Design — DRAFT for Joey (2026-12-12), built a step at a time (§6)
_Built from `research.md` (§ numbers below are that file's) and skill `animation-systems`. Every line here is a
proposal until Joey approves it; ⚠ marks the agent's own suggestions. Decisions already made: `../README.md`._

## 1. What it is for
Our own library of motion — every clip ours, for any game we make (Joey: "creating our own unique animations and
rigging so we can truly create our full own library and update areas as needed"). The agent makes the base by
automated methods; Joey edits the details by eye ("when it comes to details you must need human touch and the human
eye"); both work through the same commands ("both worlds").

## 2. The shape of it ⚠
```
 core/      plain TypeScript, no screen, no renderer — runs in tests, in the app, and for the agent
   skeleton families · bodies · clips (base + layers) · curves · IK solver stack · checks · commands + history
 view/      the app in the browser: 3D viewport (three.js), timeline, curve editor, panels — only draws and
            turns Joey's mouse into commands
 agent/     the same commands, reached by the agent from outside (a local bridge, as AnimStudio's MCP tools — §3d)
 io/        open/save project files on this machine; import glTF/GLB, video; export GLB to a game
```
- **One command list** — every edit (move a joint, key a pose, slide a breakdown, mirror, retime) is a named
  command on data. The menu, a shortcut, a drag and the agent all call the same command; nothing edits data any
  other way. Each command is a **transaction** of small changes, so undo and redo come free and the screen never
  tells the agent's edit from Joey's (Horizon's editor, three.js's editor — `the-enclosure:docs/research/map-editor.md` §1).
- **Core free of the renderer** (§3h): three.js draws (Joey's preference); nothing in `core/` knows it, so the engine
  can change and the core can be tested alone.
- **Local, saved when Joey chooses** (as the map editor: `the-enclosure:docs/design/map-rebuild.md` §The map editor).

## 3. The data ⚠
- **Skeleton family** — a template built from blocks (spine, neck, arm, leg, hind leg, wing, tail, tentacle — §1,
  §4): its chains (named, for retargeting), mirror pairs and mirror axis, its **named settings** per bone (IK
  stiffness, limits, preferred bend — §3f), its gameplay points (hand, weapon, tool, bow), its rest pose.
- **Body** — a member of a family: bone lengths and proportions within it (an elf, a human; a wolf, a bear), not a
  new rig.
- **Clip** — a **base** plus **layers**: each layer is additive deltas on what is under it (§3d AnimStudio,
  `animation-systems` §2), so the base can be rebuilt and Joey's edits ride along. A **scenario variant** (tired,
  limping, carrying) is a layer, not a copy. Events and foot contacts are data on the clip. **Layers built
  2026-12-13** (`core/src/clip.ts`, project v5), as Maya's additive layers: a layer's rotation keys turn a joint
  further in its own frame (base · change), its position keys move it further; its weight (0–1) takes its changes that
  far; between and past its keys a change is sampled like the base, so one key holds over the whole clip. The project
  names where keys go (a layer or the base); `key.pose` there stores what makes the clip show the pose, every other
  layer as it is — a layer takes keys at weight 1 only; by default it keys what was posed away from the clip and what
  it already keys. Commands `layer.add`, `layer.select`, `layer.set` (name, weight), `layer.remove` (joints only it
  moved go back to rest); the Clip panel has them, and its key marks show where keys go. Re-importing a base
  (`import_clip.ts --replace`) keeps the layers — checked: a head tilt keyed over a walk stayed exact (4·10⁻¹⁵°) on
  a jog swapped in under it. Override layers (Maya's other mode) wait for a need.
- **Precision floor** (`animation-systems` §1): source at 60 frames a second or more, full-precision rotations; the
  game export alone is compressed, checked against the source.

## 4. The agent's side — making the base ⚠
Our own clips are the goal; Quaternius's Universal Animation Library may serve as a clip's starting base, labelled and
replaced over time (README, Joey 2026-12-13). **Import built 2026-12-13** (`core/src/retarget.ts`,
`tools/import_clip.ts`, checked by `tools/check_clip.ts`): joints matched by name in any case; each joint's world-space
turn from the source's rest given to ours from our rest. Only where the rests differ in pose — arms from the shoulder
and legs from the hip, fingers included (their T-pose and straight legs against our A-pose) — is our bone first turned
to point like theirs; pelvis, spine, clavicles, neck, head and feet keep our shape (aligning them tipped our pelvis
35–47° and sank toes into the floor — found 2026-12-13). The hips travel as the source's hip joints do, scaled by hip
height. Then a leg pass (`core/src/ik.ts`, two-bone, least change, about the knee's own axis) puts each toe at the
source toe's height above rest, fading out 0.1 m from the floor either way (Holden's contact height): a foot in the
air keeps the copied bend, and an in-place jump's take-off, toe far below the floor, is left as the source has it.
Keys where the source's are, on the 60 Hz clock; a loop's duplicate last key dropped. Written as a project in the data
folder, labelled with its source and licence (shown in the Clip panel). **Starter set imported 2026-12-13** — Walk,
Idle, Jog, Sprint, Jump start/air/land, Interact on all five bodies (`ual-<clip>-<body>`): every joint's turn exact
(10⁻¹³°); planted toes on their target height; the leg pass changes a knee 1.5–8° (11° on the template's short shin at
take-off); toes go under the floor only where Quaternius's do (jog, sprint 4–9 mm; jump take-off, theirs ~8 cm) — those
are fixes for our edit layers, not the import. `node tools/import_clip.ts SOURCE.glb CLIP human-base-<body> PROJECT
--licence "…"`. Our own from: video Joey films, traced into key poses (MediaPipe body tracking, Apache-2.0 —
§3b); procedural motion (two-pose stride by distance, springs — §2); retargeting between our own families by chains
(§1); later, our own capture (FreeMoCap with MediaPipe, after a test) and a pose model trained on our own clips
(§3f). Mesh2Motion's library is studied for rigs and timing, never imported (`~/Desktop/mesh2motion-library`).

## 5. Joey's side — editing by eye ⚠
- **Drag a point, the body follows:** hips first, then limbs or the whole body (§3f); the family's named settings
  keep it natural; **mirror** on for symmetrical moves, off for one side.
- **The slider family** on keys and poses, −1…1 live: breakdown, blend to neighbour, ease, push/pull, offset, scale,
  time offset (§3g).
- **Pose library** applied whole or partly, mirrored; **paste flipped**; **dope sheet and curves**; **motion paths**
  editable in the viewport; a **retime curve** (§3g).
- **Checks shown, never blocking:** foot sliding, contacts, loop seam, joint limits, precision — reported on the
  timeline for Joey to judge (as his rule for the map tools: report instead of blocking — the-enclosure's
  AGENTS.md).

## 5a. The interface (Joey's direction 2026-12-13; draft pictures shown — research §3n, §3o)
- **A professional desktop app**, mouse and keyboard, the character centre stage. **Workspaces by task** — tabs
  Character · Pose · Animate (Ctrl+PageUp/PageDown, as Blender): each shows only what its task needs (no timeline
  in Pose). File, Edit and View menus; undo and redo, the project and its unsaved mark on the top bar; a status bar with
  what just happened and the keys of what is under the pointer; **Search commands (F3)** runs any command by name.
  Panels fixed at the sides, resizable and collapsible (Figma's measured result over floating panels). Typeface Geist
  (SIL OFL 1.1, read 2026-12-13: may be bundled with software), icons Lucide (ISC, Feather-derived ones MIT; read).
- **Focus on the picked joint** (Joey): once a joint is picked only it shows — the other dots and lines go — with a soft
  glow on it; nothing big drawn over the character.
- **The posing pad replaces the gizmo** (Joey: "nine different buttons … like a classic Nintendo", "a half circular
  button … rotation", more buttons where they make sense): directions are **the character's own**, as anatomy and glTF
  name them (+Y up, +Z its front, its own left and right — a character facing you has its left on your right). ▲▼ toward
  head/feet, ◀▶ its left/right, diagonals both, Front/Back, two half-circle twist buttons (about the part's own length),
  centre = press and drag freely. Rotate turns the joint so its far end goes that way; Move moves the point (the limb
  follows by the solver). A button that can't apply greys out. Steps 1° / 5° / 15° and 0.5 / 2 / 10 cm (STARTING
  VALUES); hold repeats, Shift fine, one undo step per hold; number pad as the pad, + − front/back, / * twist. A small
  figure in the view turns with the character and shows its front and its L and R.
- **Built in stages, each shown to Joey:** (1) the frame; (2) the pad with the legend, the glow and focus on the picked
  joint; (3) the properties panel; (4) the timeline along the bottom; (5) command search, which also finds a joint by
  name. **Cut 2026-12-13** (Joey: no excess or redundant features): the skeleton panel — a list of every joint's name
  with a filter. Joints are picked by their dots in the view; a list of names "gets in the way", and a filter kept
  between sessions isn't wanted. A joint is found by name through command search when its dot is hard to click (the
  finger dots crowd round the hand).
  **Stage 1 built 2026-12-13** (`app/src/shell.ts`): top bar — File (open a project or character, import a model,
  save as), Edit (undo, redo, reset and flip pose; greyed when they can't apply), View (side panels, Ctrl+\), the tabs,
  the project and its unsaved mark, undo and redo; side panels resized by dragging their edge or with the arrow keys,
  widths, panels and workspace kept for the next session; status bar with the message and each workspace's keys;
  Ctrl+S saves from anywhere. Character shows no skeleton panel; the clip controls stay in Animate's right panel until
  stage 4. Menus are popovers anchored to their buttons (CSS anchor positioning — the tool runs in Chrome).
  **Stage 2 built 2026-12-13:** the gizmo is gone. `core/src/nudge.ts` (tested): the character's own axes (glTF's,
  turned as its root has turned from rest, so a Z-up exporter's root turn doesn't skew them), a bone's direction (to the
  child carrying its chain), `turnToward` (the end goes that way, stopping when it points there; null — the button
  greys — when it already does), `twistJoint`, `turnBy`. `app/src/pad.ts`: Rotate/Move (R/G), half-circle twists, the
  8-way cross with its centre (press and drag: a turn about the camera's up and right, or a move across the screen),
  Front/Back, Fine/Normal/Coarse; a press is a step at once, a hold repeats (400 ms, then every 80 ms — STARTING
  VALUES), Shift fine, and the release is one command (one undo step — checked: one hold, one undo); hovering a button
  shows its arrow in the view and says what it will do; number pad as the pad (+ − front/back, / * twist); P pins, M
  mirrors. `app/src/legend.ts`: the figure in the view's corner — facing you, away or side on, and on which side of
  the screen its own left is. The view: with a joint picked only it (glowing) and the pinned joints show; Esc or a
  click on empty space shows them all again.

## 6. Order to build — each a step shown to Joey ⚠
1. Core skeleton, pose and clip data; load a rigged glTF; draw it; commands with undo; save and open a project.
   **Built 2026-12-12** (clips wait for step 2, where keys arrive): the skeleton, forward kinematics, the project
   file (version 1) and its commands (`model.open`, `pose.rotate`, `pose.reset-joint`, `pose.reset`) in `core`; the
   command list in `commands`; the file server in `server` (projects and GLB models in `~/Desktop/animation-tool-data`,
   guarded against other web pages); the page — open a .glb, pick a joint by its dot or name, turn it with the rotate
   gizmo, undo and redo (buttons, Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y), reset, save and open. **Revised after driving it
   (2026-12-12):** opening a model starts a new project (undo can't take it back to no model); the view draws the
   model the project names, so undo, redo and opening never leave a stale model on screen; opening a model or a
   project, or closing the tab, asks before unsaved work is lost, and Save asks before replacing another project;
   "unsaved" compares content, not objects; a joint's angle reads from its rest rotation; a press on the gizmo that
   turns nothing is no edit and keeps the pick; the view is lit by three.js's RoomEnvironment, baked once.
2. Posing: drag points with the solver stack, mirror, keys on a timeline, playback; export GLB. In five pieces, each
   shown to Joey before the next (2026-12-12):
   - **2a — the skeleton read from the file itself. Built 2026-12-12.** `core/src/gltf.ts` reads the .glb container
     and the joints its skins name, in the scene three.js shows, with the file's own names and node indices (three.js's
     loader strips `.`, `:`, `/`, `[`, `]` and spaces — 70 of the 71 joints of a Rigify human; the page now finds each
     bone by node through the loader's `parser.associations`). Each joint keeps `between`: the nodes above it that are
     not joints, such as an exporter's armature node. A node stored as a `matrix` is read as its translation, rotation
     and scale (the spec requires it to decompose). Project file version 2. Checked on real files: joint positions by
     the core's forward kinematics against three.js's bones — within 2.5e-7 m on the Rigify human, 9.2e-6 m on
     Mesh2Motion's horse, whose joints carry Blender's float noise of ~1e-7 in uneven scales (all scales set to 1:
     5e-7 m). The core carries scale per axis without shear, as game runtimes do; a rig with real uneven scale under a
     turned child would show that gap larger.
   - **2b** clips and keys — 60 frames a second, a rotation track per joint and a position track where a joint travels;
     log-space Hermite curves, Catmull-Rom tangents, monotone clamp (`animation-systems` §3); a timeline to key, scrub,
     play and loop. **Core built 2026-12-13** (`core/src/clip.ts`, project version 4): keys at whole frames; a clip's
     length and loop flag (a loop's last frame is its first, the last key leading into the first with no seam); an
     end that doesn't loop holds still. Commands `clip.new`, `clip.set`, `frame.set` (keyed joints take the clip's
     values, unkeyed joints keep their pose, as in Blender), `key.pose` (default: every joint posed or keyed; a
     position only where a joint travels), `key.delete`, `pose.move`; the view now applies positions too. Tests: keys hit
     exactly, no overshoot at a held key (fails with the clamp removed), same speed through a key and through a loop's
     seam, the short way round, stable at no rotation, round-trip through a saved file. One clip per project for now;
     how clips gather into a library is decided when the library is built. **Timeline built 2026-12-13**
     (`app/src/timeline.ts`): a Clip section — new clip (length, loop), a frame bar with the keys marked under it (the
     picked joint's highlighted), step a frame or to the next/previous key, play and stop, Key pose, Key joint, Delete
     key, length and loop. Keys as Blender's: Space, ← →, I. Scrubbing and playback only preview (sampled between
     frames, no undo step per frame) and settle with one `frame.set` when the gesture ends; any edit or undo stops
     playback first. Playback runs before the springs each frame, so hair reacts to the motion.
   - **2c** export a GLB — the original file with our clip added, sampled at 60 Hz as LINEAR keys (glTF's cubic spline
     works per component, so it can't hold log-space curves; spec "Animation Samplers"), targeting nodes by index; a
     joint stored as a `matrix` written back as its translation, rotation and scale (only those can be animated — spec
     "Animation Channels"); checked by reading it back against our own evaluation. **Built 2026-12-13** — the body's
     file and clips, the game dressing it from the package (Joey, 2026-12-13, over one merged file):
     `core/src/gltf-export.ts` (base and layers, every frame 0…length, so a loop's last key closes it; quaternions
     kept on one side; a borrowed clip's source and licence in the animation's `extras`), `tools/export_glb.ts NAME
     PROJECT…` → `<data>/exports/NAME.glb`, one animation per project, named after it; the file's `extras` name the
     package, the body's hash and the outfit worn. Refused: test-only pieces worn, projects on different bodies or
     outfits, a body file whose skeleton changed. Checked: the template's eight starter clips read back within
     5·10⁻⁶° and 3·10⁻⁸ m of the tool's own evaluation (float32); Khronos glTF-Validator 2.0.0-dev.3.10: 0 errors,
     its one warning the body's own (skinned mesh under an identity `skeleton` node — harmless). 1.9 MB, the body
     1.16 of it: uncompressed; compression waits for a game's size budget (§3 precision floor). A panel button waits
     for the agent's bridge (step 3) or Joey's ask.
   - **2d** mirror — pairs found by Blender's left/right naming rules and confirmed by mirrored rest positions; each
     bone's turn from rest, in model space, reflected across the body's middle and put on the partner over its own rest
     (works whatever way each bone's axes point); copy a side, flip the pose, mirror switch on edits. **Built
     2026-12-13** (`core/src/mirror.ts`, command `pose.mirror` flip / left-to-right / right-to-left, three buttons
     under Edit): pairs by Blender's side rules (`_l`, `.L`, `L_`, left/right), kept only where rest positions mirror
     within 0.1 mm (measured: our five bodies exact, Quaternius's rig 0.0004 mm), which also finds the axis and plane.
     Correction found while testing: reflecting each bone's world turn is right for a flip but mirrors a copied side
     about the world, not the body, when the hips are turned — so each joint's own change (its local turn seen in model
     axes with its parents at rest) is what is reflected. Checked: flip twice exact (10⁻¹⁵ m); a rig whose right arm
     has other local axes mirrors exactly; refused, the naive copy-by-name fails the tests. Quaternius's walk and jog
     aren't left/right symmetric (flip of frame f against f + half: 7.6 cm and 22.9 cm on their own rig), so mirroring
     a borrowed half-cycle is an edit, not a no-op. The mirror switch for live edits came with 2e.
   - **2e** drag to pose. **Built 2026-12-13** (`core/src/reach.ts`, command `pose.reach`; `pose.rotate` takes the
     same `pinned` and `mirror`): a dragged joint's two joints above it bend by Holden's two-bone solve as the least
     change to the pose, the joint keeping the way it faces; a joint with fewer than two above it (the hips) moves
     itself. The hinge is the plane the chain bends in at rest, turned as the middle joint has turned — measured: our
     five bodies' knees are bent 6–8° and elbows 39–47° at rest, so no pole target or per-body data is needed; a
     chain straight at rest is refused until the family's preferred bend exists. Past full stretch it eases over 5 mm
     (Holden). **Pins** (session only, not saved): each pinned joint goes back where it was, position and facing, by
     its own two joints — reached exactly where the limb already reached (the rest arm is within 4 mm of full stretch,
     so easing it would leave a pin 0.1 mm off), eased only beyond. **Mirror edits** carry the edit's change, reflected,
     to the partner joints and add it to what they already do (on a symmetric pose the result is symmetric; on a
     walk's frame the other arm keeps its swing); joints the edit changed on both sides keep their own. One function
     (`editPose`: edit → mirror → pins) serves the live preview and the command, so they can't differ. View: Rotate /
     Move (R / G, as Blender), a move handle at the joint, the limb following live, one undo step per drag; a Pin
     button and pinned dots in blue; "Mirror edits" under Edit. Checked on all five bodies (idle and walk frames):
     hand on its point within 3·10⁻¹⁶ m; hips 10 cm down with feet pinned, feet within 10⁻¹⁵ m and 10⁻¹³°; 0.2 ms
     an edit. Tests fail when the hinge isn't turned, the facing isn't kept, the mirror isn't reflected or copies the
     whole pose, or pins are eased. **Next piece:** chains longer than two (spine, neck, tail) by FABRIK, rotations
     rebuilt as the smallest turn from the pose. Stiffness and limits wait for the human base family's data.
3. The agent's bridge to the same commands.
4. The slider family, pose library, curves, motion paths, retime.
5. Layers and scenario variants; checks on the timeline.
6. Making the base: procedural stride, video tracing, retargeting between families.
7. Later: physics on top (Jolt's ragdoll follow — §3h), faces (§3i), learned posing, capture.

## 7. Decided (Joey, 2026-12-12: "let's do what makes the most sense" — the agent's reading of each, from the research)
1. **Name:** later ("I'm not really worried about the name for now").
2. **Stack — both, as Joey asked ("maybe both 3JS and Babylon's built in retargeting"):** TypeScript and Vite; three.js
   draws. Babylon's retargeting (read 2026-12-12, its docs) is per bone by name: each key moved from the source bone's
   rest frame into the target's (`v_dst = W_target · (W_src⁻¹ · (v_src · P_src)) · P_target⁻¹`), the root's travel
   scaled by hip height, an optional ground correction — no chains of different lengths, no foot locking. So our core
   does that step itself and adds chains and foot locking (§1, `animation-systems` §5); Babylon runs beside it without
   a screen (its `NullEngine` loads glTF in Node — its docs) as a second answer to compare. ⚠ Exporting from Babylon
   in Node is checked when it is first used.
3. **A page in the browser, served on this machine,** with a small local server that reads and writes the project's
   files and carries the agent's bridge (as AnimStudio — §3d): the fastest to build, any browser. A desktop wrapper
   only if a need shows.
4. **The map editor's share:** the command list, transactions, saving and the agent bridge are their own package in
   this repository with nothing about animation in them; the map editor uses that package when its work starts. ⚠
5. **The first skeleton family: the human base,** Joey's own proportions ("we can even use my body, or my proportions,
   or my face").
6. **GitHub: a public repository** ("we cannot keep using GitHub with private repos as a cost of money"). What follows
   from public: `development.md` §Public.
