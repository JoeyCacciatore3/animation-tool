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
   **Built 2026-12-12** (clips wait for step 2, where keys arrive): the skeleton, forward kinematics, the project
   file (version 1) and its commands (`model.open`, `pose.rotate`, `pose.reset-joint`, `pose.reset`) in `core`; the
   command list in `commands`; the file server in `server` (projects and GLB models in `~/Desktop/animation-tool-data`,
   guarded against other web pages); the page — open a .glb, pick a joint by its dot or name, turn it with the rotate
   gizmo, undo and redo (buttons, Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y), reset, save and open. **For the export step:**
   three.js's loader strips `.`, `:`, `/`, `[`, `]` and spaces from node names (`upperarm.l` → `upperarml`), so the
   tool's joint names can differ from the file's; the export maps them back to the file's own names.
2. Posing: drag points with the solver stack, mirror, keys on a timeline, playback; export GLB.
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
