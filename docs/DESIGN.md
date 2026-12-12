# Design — DRAFT for Joey (2026-12-12), nothing built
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
  limping, carrying) is a layer, not a copy. Events and foot contacts are data on the clip.
- **Precision floor** (`animation-systems` §1): source at 60 frames a second or more, full-precision rotations; the
  game export alone is compressed, checked against the source.

## 4. The agent's side — making the base ⚠
All ours, never borrowed clips (§3b): video Joey films, traced into key poses (MediaPipe body tracking, Apache-2.0 —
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

## 6. Order to build — each a step shown to Joey ⚠
1. Core skeleton, pose and clip data; load a rigged glTF; draw it; commands with undo; save and open a project.
2. Posing: drag points with the solver stack, mirror, keys on a timeline, playback; export GLB.
3. The agent's bridge to the same commands.
4. The slider family, pose library, curves, motion paths, retime.
5. Layers and scenario variants; checks on the timeline.
6. Making the base: procedural stride, video tracing, retargeting between families.
7. Later: physics on top (Jolt's ragdoll follow — §3h), faces (§3i), learned posing, capture.

## 7. For Joey to decide
1. **The name** (`animation-tool` is a working name).
2. **Stack:** TypeScript + Vite + three.js in the browser (as our games), or measure Babylon's built-in retargeting
   first (§3h).
3. **Browser page or desktop app** (both run locally; a desktop app can read and write files directly).
4. **One core with the map editor** — the agent's idea: the command list, transactions, saving and the agent bridge
   written once, used by both tools.
5. **The first skeleton family** — the humanoid base, and how realistic its proportions are (§4 Not decided).
6. **GitHub:** a private repository for backup, when there is code.
