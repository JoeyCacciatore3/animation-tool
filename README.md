# animation-tool (working name)

Our own tool for rigging and animating characters and creatures, for any game we make. **Status: research done,
design in draft (`docs/DESIGN.md`); build step 1 done (2026-12-12) — open a rigged .glb, pick joints, turn them,
undo and redo, save and open projects; step 2 built (2026-12-13) — clips with keys and layers on a timeline, GLB
export, mirror, and posing by dragging a hand, foot or the hips with pinned feet; chains longer than two joints
next.** Run it: the **Animation Tool** icon on the desktop (`~/Desktop/animation-tool.desktop` runs
`tools/launcher/launch.sh`) opens it in its own window and stops everything when that window closes; log in
`~/.cache/animation-tool/launcher.log`. Or by hand: `pnpm install`, then `pnpm dev` → http://127.0.0.1:5180 (only one
of the two at a time — they share the port). Your files go to `~/Desktop/animation-tool-data`. Check everything:
`pnpm check`.

| File                            | Holds                                                                                                                                                     |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/research.md`              | everything read so far, with sources: skeleton families, how studios make lifelike motion, capture, existing tools, posing, editing tools, engines, faces |
| `docs/DESIGN.md`                | the proposed design — a draft until Joey approves it; its §7 holds his answers                                                                            |
| `docs/development.md`           | how the code will be built, checked and committed; what a public repository means                                                                         |
| `docs/characters/human-base.md` | the human base every normal human is built on — body, skeleton, face, hair, clothes (draft for Joey)                                                      |
| `docs/characters/nate.md`       | the first character — Nate's design, what each choice teaches the tool, and how he's built; a character for later, on the human base                      |
| skill `animation-systems`       | the general machinery (rotations, curves, transitions, IK, foot locking, loops, skinning, ragdolls, faces) — any project                                  |
| `~/Desktop/mesh2motion-library` | a CC0 reference library of rigs and clips, studied only                                                                                                   |

## Decided (Joey, 2026-12-12)

- **Our own library:** "creating our own unique animations and rigging so we can truly create our full own library and
  update areas as needed" — our own clips are the goal; borrowed clip libraries are what it replaces.
- **Borrowed clips as starting bases** (Joey, 2026-12-13, option 3: "Can we use animations from quaternius to speed up
  … KayKit as a reference also"): Quaternius's Universal Animation Library (same Unreal-mannequin joint names and human
  proportions as our base) may be brought onto our skeleton as a clip's base, our edits as layers over it, each clip
  labelled with its source and licence and replaced by our own over time. KayKit's clips (a chunky, big-headed rig)
  are reference only. Quaternius's files are under its QAL v1.0 (they arrived 2026-10-14): fine in games we sell, never
  redistributed as assets even modified — they and clips made from them stay in the local data folder, out of this
  public repository and out of any clip pack.
- **Our own tool, both worlds:** "a combination of automated methods plus the method way where I can manipulate and
  edit details … you would create the base and overall animations and I could go through and do fine edits"; "any of
  the tools should be both worlds … Humans can always do edits and use it and AI still has the ability to make edits".
  Mirrored edits where a move is symmetrical, one side where it isn't; values as named settings; variants per
  scenario.
- **Understand the machinery first:** high-end movement "comes out looking bad" when it isn't understood.
- **First, a base core rigging system** (Joey, 2026-12-13): "We're building a base core rigging system that we can
  build upon … so we understand how to handle all the different triangles and meshes and all the different features
  properly. So we can make it a browser friendly character." The base defines no subject — "To already build things
  into the base character, that defines our subjects is not correct": age, gender, height, looks belong to each
  character, built on the base later. Nate is a character for later, not the base.
- **High-quality textures, not flat colours** (Joey, 2026-12-13): "I don't want to put in simple colors … go straight
  to high quality textures and everything at a very high level" — then animation; free textures and assets to speed up
  work and give ideas, our own as the goal ("full creativity and intellectual properties at our hands").
- **Readable over detailed** (Joey, 2026-12-13): "simplified, readable, well understandable animations, are more
  important than having high details that no one really can understand, and that are hard to use or tie in the games
  properly" — clear, obvious motions and emotions read better to players, are easier to tie into a game, and small
  savings "add up … once they're multiplied by many scenarios". Default to the simple version; add detail only where
  it shows.
- **Create characters in it, on the same core rig** (Joey, 2026-12-13): "expand different features of the body but keep
  the same core rigging and skeleton … make a larger head or a different shape torso" for different games; the face's
  features shaped directly, not swapped — "smoothing ears or enlarging ears, or … pull the corner of the ear to make it
  elf-like"; eyes, nose, mouth and ears can be resized or removed. Texturing too, later. Not complex yet, but built
  intelligently.
- **Items stay separate** (Joey, 2026-12-13): hair, clothes, weapons, armour and equipment are each game's own items,
  "always … separate … we can pull each item as needed and understand how everything works fully" — added later, never
  required.
- **A professional app** (Joey, 2026-12-13): "world-class expectations", "easy to use for humans with a mouse and a
  keyboard on a computer screen", "comfortable to use and everything works fully"; "use what you need as you need it,
  but it's not done in an overwhelming fashion" — nothing set up so that one task needs everything. Polish the interface
  first, then add features.
- **Make our own wherever we can** (Joey, 2026-12-13): "We can use free items but the goal is to always create what we
  can so we have freedom of decision" — free and open items only where we can't make the thing yet.
- **No paid assets** (Joey, 2026-12-13): "We are not paying for assets as we want our own. We can use whats free and
  open sourced to advance our work." — free and open material (licence read) as a base we build on; what we make is
  ours.
- **Free and open tools only** unless there is an explicit need to pay; Blender for rigging and keyframing, no
  Cascadeur.
- **Never locked in:** three.js preferred, but no engine chosen without knowing the landscape.
- **Its own project**, the knowledge ported over properly (this folder).
- **Stack, page, first family, public GitHub** — `docs/DESIGN.md` §7.
- **All rights kept, no licence:** a portfolio piece, shared only when paid (`docs/development.md` §Public).

---

Copyright © 2026 Joey. All rights reserved. This repository is public to view; no licence is granted to copy,
modify or distribute any part of it. Third-party files bundled here keep their own licences: the Geist typeface
(`packages/app/src/fonts/`, SIL Open Font License 1.1 — its text beside the fonts).
