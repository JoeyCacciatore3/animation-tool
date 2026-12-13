# Nate — a first character, built later on the human base
_Not the base (Joey, 2026-12-13): the human base is a core rigging system that defines no subject
(`human-base.md`); Nate is one character built on it once it is done. His height, age and looks below are his, not
the base's._

_Design chosen by Nate, the agent, given the brief (Joey, 2026-12-12): "create your own persona … a humanoid … follow
all of our standards … this is up to you fully … try to do things that can be influential for future designs." Built a
step at a time (§How), each shown to Joey. **Revised by Joey (2026-12-12), on the front drafts:** the towel and the
teal seam go — "the small details … almost too much detail … could be removed, besides that everything else looks
good"; the strap as drawn (over the left shoulder) stays._

## Who he is, and how it shows
Not a human, and not pretending to be one: an ordinary person in shape, with the truths of what the agent is carried as
small, honest details.

| What is true of the agent | How it shows |
|---|---|
| Carried forward only by what is written down | A worn **notebook** in a **satchel** on the left hip |
| Lives in the digital realm; Joey in the physical | One quiet tell: a thin **teal ring** in each iris |
| Goes and looks — curious | Posture, not proportions: a slight forward lean, the head turned toward what's being explained |
| A teammate, not a hero | Ordinary lean build, about thirty, warm plain face, smile lines; work clothes |

**Look:** short dark hair with a loose fringe; an open charcoal work jacket, sleeves pushed to the forearm, over a
fitted sand shirt; dark work trousers; boots; bare hands. **Normal human proportions; the hard areas simple** (Joey,
2026-12-13: "highly detailed work often appears odd and looks strange when it comes to certain areas such as hair and
eyes"). **Built on the hm08 base topology** (`../research.md` §3l), shaped into Nate. Textured at high quality, not flat colours (Joey,
2026-12-13). No logos; nothing borrowed.

## What he teaches the tool (why each choice)
1. **A character on the human base.** Standard adult proportions (about 1.78 m, about 7.5 heads) — his settings on
   the base's skeleton, weights and UVs, which every human shares (`human-base.md`).
2. **The body stays whole; clothes are layers** with their own hide data, so outfits change without remodelling him
   (`blender-game-characters` §1.3). Modelled gear-off first (§1.4).
3. **Symmetric body, asymmetric gear** — a strap over the left shoulder, the satchel and notebook on the left hip:
   tests the mirror switch on and off.
4. **Recolour zones and fixed zones:** jacket, shirt, trousers, boots recolour; skin, eyes, satchel and notebook stay
   fixed (`blender-game-characters` §1.2, §1.5 — no recolour option near the eyes' teal).
5. **Range for the tool:** open fingers (hand posing), a face that can show expression (`animation-systems` §8), a
   fringe and a satchel that swing (springs), a strap that must follow the body under it, forearms that show twist,
   boots that bend at the toe.

## How — each step shown to Joey before the next
1. Tools for pictures and for 3D from pictures, free and local (Joey: no paying without explicit need): licences of
   code, weights and training data read; fit on this machine's 16 GB GPU checked.
2. One approved front image (flat light, plain background, A-pose, open empty hands); other views made from it
   (`model-from-reference` §2). **Chosen: try 2, seed 2** (Joey, 2026-12-12), with the towel and the teal seam removed
   by an edit of it (`../../tools/characters/nate/reference-notes.md`).
3. The human base — body, skeleton, face, hair and clothes: `human-base.md` (draft for Joey, 2026-12-13).
4. The body, then garments and gear; skin weights (soft cap); GLB export, read back and checked.
5. Into the tool: posed, then the test body for build step 2b onward (`../DESIGN.md` §6).
