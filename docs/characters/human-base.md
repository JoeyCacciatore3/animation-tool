# The human base — a core rigging system, not a character
_What every human character is built on: topology, skeleton, weights, face shapes, the rules for making garments and
hair, and the checks — nothing that defines a subject (Joey, 2026-12-13: "We're building a base core rigging system
that we can build upon"; "To already build things into the base character, that defines our subjects is not
correct"). Age, gender, height, face and looks belong to each character, built on it later. From research `../research.md`
§3l–§3m and Joey's decisions (research §4, README). Lines still marked ⚠ are proposals; the rest is decided or
measured. When approved, the numbers and names move into one config file the build scripts read
(`blender-game-characters` §1)._

## 1. What it must do (Joey, 2026-12-13)
Be understood and built properly first — "how to handle all the different triangles and meshes and all the different
features" — and run well in a browser. Change hair; open and close the mouth; open and close the eyes; change clothes — built right from the start, every
variation tested early. Normal human proportions; the hard areas (hair, eyes, tongue, jaw) kept simple: "these
details often take too much time and never look great and are not always noticeable." Readable over detailed
(README): clear, obvious motions and emotions players understand. Free and open
material as the base, no paid assets.

## 2. The body
- **Topology: MakeHuman hm08** (CC0): the body 13,378 quads, closed, mirror-symmetric, with eye openings, real lids
  and a mouth bag; its own UV layout. Its helper pieces give the eyeballs, teeth and tongue. Build-time helpers
  (joint cubes, tights and skirt shells, the hair shell) never ship.
- **Shape belongs to the character, not the base.** A character's body is the base plus shape settings — hm08's CC0
  macro targets (gender, age, muscle, weight, race, proportions, height — MPFB's macro.json in its targets folder;
  weights computed as in MPFB's `targetservice.py`, read 2026-12-13) and later a wrap onto the character's own shape.
  One topology for everyone, so UVs, weights, face shapes and the piece rules hold for every body. The targets move
  every joint cube but the ground's, both eyes, the teeth and the tongue (measured on the male race-gender-age
  targets), so the skeleton and face pieces follow any shape. MPFB applies breast targets without the gender factor
  (its own comment); ours weight them by the female share. `base.obj` untargeted is the template's own shape, not a
  person (it reads as a woman — Joey, 2026-12-13, on piece 1's renders).
- **What the base is tested on: open** (asked 2026-12-13) — the template's own shape, or several contrasting test
  bodies (test cases, not characters) on which every check must pass.
- **Rest pose:** hm08's A-pose (upper arms ~50° below horizontal, elbows slightly bent, legs ~8° apart — measured
  from its joint cubes). One rest pose for the whole family (`animation-systems` §1).
- **Units:** metres; hm08 as shipped is 1.67 m. Height is a character's setting.
- **Triangle budget: open** — "a browser friendly character" (Joey, 2026-12-13); the budget is measured in a browser
  on the devices we target, not guessed. Full hm08 detail (~26.8k body triangles)
  until a budget exists; lighter versions are a later step that must keep the face and joint loops.

## 3. The skeleton
- **Core: the Unreal mannequin layout, 53 joints, with its names** — the layout MakeHuman's `game_engine` rig and
  Quaternius's packs share joint for joint (research §3l), so clips retarget by name to the widest set of tools:
  `root` (on the ground, for root motion) → `pelvis` → `spine_01..03` → `neck_01` → `head`; per side `clavicle`,
  `upperarm`, `lowerarm`, `hand`, three joints per finger (`thumb`, `index`, `middle`, `ring`, `pinky` `_01..03`);
  `thigh`, `calf`, `foot`, `ball`. Side suffix `_l`/`_r` — Blender's mirror tools read it (its manual: an underscore
  and lower-case l/r is a valid pair).
- **No face joints** — the face moves by shapes only (§4). Characters are built by script from one config, so a joint
  added later is a rebuild, and clips never keyed a joint that didn't exist.
- **Twist joints:** extra children of the upper arm, forearm, thigh and calf, their rotation baked into every clip;
  how many is set by a roll test on our mesh (skill `blender-game-characters`, its limb-twist reference §3), not chosen
  now.
- **Placed from hm08's joint cubes**, so the joints follow every reshaped body.
- **Mapped once to VRM's humanoid names** (`hips`, `leftUpperArm` …) as a table, for tools that read VRM.
- Gameplay points (hand, weapon, tool, bow — DESIGN §3) wait for the first game.

## 4. Face (Joey, 2026-12-13 — research §4): three shapes, `blink_l`, `blink_r`, `mouth_open`
Shape names follow the joints' style; `_l`/`_r` is the character's own side.
| Part | How it moves | Data |
|---|---|---|
| Eyeballs | **still — they look ahead** (Joey, 2026-12-13: eyes simple) | separate pieces, rigid on `head`; flat painted white, iris colour and pupil — no wet layers, reflections or lid-follow |
| Lids | `blink_l`, `blink_r` | hm08's eye-closure targets — tested: clean closure, lashes follow |
| Lashes and brows | lashes ride the lid shapes; brows painted on the skin | — |
| Mouth | shape `mouth_open` (Joey, 2026-12-13: "Even jaw may be too much") — used short of full, which reads as a yell | hm08's mouth-open target — tested: the lower teeth and tongue go with it, nothing pokes through |
| Teeth | upper still; lower carried by the mouth shape | hm08 helper pieces, rigid on `head` |
| Tongue | **static**, carried by the mouth shape | no joints or shapes of its own |
| Talking, emotions | later, only when needed: a few clear, readable shapes | each ~0.46 MB of GPU memory per distinct body in three.js r187; the three above ~1.4 MB |

## 5. Hair
One solid sculpted piece per style, on `head`. Long locks add a spring chain: the style's file carries the shared
skeleton plus its own chain joints under `head` and the spring settings (VRMC_springBone's data: stiffness, gravity,
drag, hit radius); the body carries the colliders once (head sphere, neck and chest capsules) for every style. Springs
run at a fixed step. Under headgear, the hair is cut by the headgear's cover volume (skill `blender-game-characters`, its garments
reference §6).

## 6. Clothes and gear
- The body stays whole; each garment is its own mesh on the same skeleton, weights copied from the body, a hide mask
  in the body's UV space for the skin it covers, an integer layer, and a squash shape for inner layers (skill
  `blender-game-characters`, its garments reference §1–3). **The body's UVs freeze when the first garment exists.**
- Slots: `top`, `bottom`, `shoes`, `hair`, plus gear. One base shape per slot; other styles
  of that slot keep its fixed zones (waist, ankle, collar) so any top works with any bottom (§8 there).
- A piece with joints of its own (a coat tail) works like hair (§5), its chain under the nearest core joint.
- **Styles belong to each game** (Joey, 2026-12-13: "There will be different clothes and or armour depending on
  games"): the base carries the machinery for every kind of piece — tight layers, loose cloth with ease, rigid armour
  plates — and proves each with test pieces; the actual clothes and armour are made per game. Skin-lifted shells
  (§7, piece 2a and the trousers) can only be a second skin, so they test the pipeline, not a garment (Joey,
  2026-12-13: "skin tight … wouldnt work for actual pants in-game").

## 7. First build — rough, every feature present (approved 2026-12-13)
Before any polish: hm08 with the skeleton above; blink and mouth shapes; plain painted eyeballs; two
hairstyles (one short and rigid, one with a spring chain); two tops and one bottom with hide masks. Exported to GLB,
read back and checked (joint names and rest, `mesh.weights` all zero, hide masks), then loaded in our tool: swap hair,
swap tops, blink, open the mouth, play a test pose. What breaks is fixed and written down before step 8.

In three pieces, each shown to Joey: (1) the body, (2) two hairstyles and two tops, (3) loading it all in our tool.
**Piece 1 built 2026-12-13** — `../../tools/characters/build_human_base.py` with `human_base.json` (every tunable value),
review renders by `render_human_base.py`; output in `~/Desktop/animation-tool-data/characters/human-base/rough-v1/`
(its build.json holds the metrics). hm08 scaled uniformly to 1.78 m; 53 joints from its joint cubes; MakeHuman's
`game_engine` weights, soft-capped to 4 (608 vertices were over); shapes `blink_l` (186 vertices), `blink_r` (186),
`mouth_open` (1,328); 14,136 vertices, 28,044 triangles (body 26,756); one mesh, one skin, 7 materials. The GLB is
read back and gated: joint names, shape names, zero default weights, at most 4 influences, weights summing to 1 within
storage rounding. Renders: the test pose bends shoulder, elbow, hip and knee cleanly; `blink_l` closes the character's
own left eye. **Wrong body:** piece 1 used `base.obj` with no macro targets, which reads as a woman — the agent saw
it on these renders, wrote it off as "MakeHuman's neutral" without checking (false: MakeHuman's neutral applies
macro targets), and built piece 2a on it. Piece 1 and 2a are rebuilt on a defined male body before anything else
(§2). Also open: the lash strips, flat dark, read as a heavy black band; the eyeballs' 70 faces make the
painted iris coarse; the mouth's inside is skin-coloured (hm08 marks no mouth group — colour zones in §8).

**Rebuilt as rough-v2 on five test bodies, 2026-12-13** (Joey: "Proceed as you recommend" — option b): the template's
own shape, male, female, heavy (max weight and muscle) and thin (min weight and muscle) — test cases, not characters;
`human_base.json` `test_bodies`; all five built and reviewed by `../../tools/characters/build_human_base_all.sh`, output
in `~/Desktop/animation-tool-data/characters/human-base/rough-v2/`. The base now carries no subject value: no height
(hm08's units are decimetres, scale 0.1), MakeHuman's default macro values under each body's overrides, face shapes
blended over the three face types by the body's own mix. Every gate passes on all five; feet within 1.5 mm of the
ground; heights 1.59 (female) to 1.73 m (male). Found and fixed on the way: weight alone at average muscle moves a vertex
at most 3 cm — heavy and thin looked alike, so they take muscle too (up to 9 cm); on the heavy body the long sleeve had
holes at both elbows (a cut per arm bone) — now every bone before the cuff bone is covered whole; necklines and cuffs
went ragged on reshaped bodies (planes recomputed per shape) — **which faces a garment covers is now base data, decided
once on the template**: every body gets the same garment faces and a byte-identical hide mask (checked), and a body
whose faces differ from the template's is refused. Then a stepped notch showed at the side of the long sleeve's
neckline on every body, at rest too: a cutting plane crossed hm08's rings at a slant. **Garment openings now follow
the mesh's own edge rings:** each opening (neck, hem, both cuffs) is the closed edge ring nearest its cut and wrapped
round it, and the top is the region between its rings, flooded from the chest; no ring near a cut stops the build.
Renders: clean neckline and cuffs on all five bodies, at rest and posed; masks still byte-identical. Lash strips
dropped (Joey, 2026-12-13: "proceed as you recommend") — they read as a heavy black band; blinks still close cleanly.

**The bottom — loose `trousers`, built 2026-12-13** (the "one bottom" of this section). A first version lifted from
the skin was skin tight (Joey: it "wouldnt work for actual pants in-game"), so the trousers are the first **loose**
piece: their own mesh (`../../tools/characters/loose_garment.py`, `kind: "loose"` in `human_base.json`). Rings round
the hips from just above the crotch to the waist, then down each leg to the hem; each ring is the body's convex
outline there (what a tape measure follows) scaled to its girth plus the style's **ease** — straight trousers: waist
+2.5 cm, hip +5, thigh +4, knee +10, hem 44.5 cm round, crotch 2 cm below the body (pattern-drafting sources in the
config; other styles are other rows). The legs share the hip ring's halves and a crotch seam, so it is one piece of
quads with three openings, 5,024 triangles with its 4 mm thickness; same topology on every body. **Fit:** every ring
keeps 3 mm from the body's outline, faces included; a leg's cloth never crosses the centre line; then every skin
point it hides is pushed clear (garments reference §2 step 3) — an outward ray must meet the cloth at least 3 mm
away, unless it meets the body first (skin facing skin: heavy inner thighs, the crotch), tested with the openings
capped so a ray can't leave through a hem. The build fails if any hidden skin point is left; a control 10 cm too
small fails with 869. **Weights** as Robust Skin Weights Transfer: a cloth vertex within 5 % of the garment's size of
the skin and facing the same way (30°) copies the skin's weights (1,226–1,241 of 1,255), the rest (the crotch) are
filled from their neighbours — smoothing every weight instead let the skin at the hip crease poke through when the
thigh lifted. Hide mask: the body faces between its rings, as before. Renders on all five bodies, at rest and in the
test pose (thigh up 60°, knee bent 90°, spine turned): no skin through the cloth, clean knee, hems and waistband.
**The tops, loose too (2026-12-13).** A tight shell over loose trousers cut through their waist when posed, so the
tee and long sleeve became loose pieces of shape `region`: the body's own region between their openings (it already
has the shirt's form — body, two sleeves, neck), each point lifted by its ease radius (girth ease / 2π: classic knit
tee chest +10 cm, sleeve +4; classic woven shirt +12 and +7.5 — sources in the config), never downwards (a
down-facing point under the chest folded under the ones above it); below the armpits the torso then **hangs** from
the widest point above it in its sector and **spans** each height's convex outline, as cloth falls from the chest and
shoulder blades and bridges the hollows; then Taubin smoothing (no shrinking). Built in layer order: the tops are fitted
over the trousers' outer surface where they overlap, as well as over the skin. Thickness is a plain offset: "even
thickness" shot a tee vertex 23 cm out where faces nearly fold back — a gate now fails any point moved more than 1.5×
the thickness (proved on that setting). Renders, all five bodies, posed: no cut-through at the waist, tops hang as
cloth. Placeholders judged on renders: the hang sector, span rounds, thicknesses.
**Armour waits for a game** (Joey, 2026-12-13: "Id focus on more specific details such as animations and altering
our designs when needed"): rigid pieces (helmet, bracer, pauldron as a rigid blend — garments reference §5) are built
when a game needs them, not as test pieces now; the focus moves to animation (DESIGN §6 step 2).

**Piece 3 — into our tool, in four steps (Joey, 2026-12-13: "Start"):** 3a the character as data, 3b seeing it, 3c
springs running, 3d the panel. **3a built 2026-12-13.** A **character package** per test body
(`../../tools/characters/package_human_base.py`, run by `build_human_base_all.sh`; written to
`~/Desktop/animation-tool-data/packages/human-base-<body>/`): body.glb, each piece's GLB and hide mask, and a
manifest — the body's file, hash and face shapes (read from its GLB), its colliders in glTF axes, and each piece's slot,
file, hash, hide mask, test-only flag, joints of its own with their parents, and spring. A piece built for another body
build is refused; every package is read back by the app's own reader with every file's hash checked
(`../../tools/characters/check_package.ts`) — both proven to fail on a planted fault. Core (`packages/core/src/character.ts`):
the manifest reader, checked whole. Project file version 3: a project opens a model or a character; a character keeps
its package's catalogue (pieces and slots, shapes), what is worn per slot and each shape's weight. Commands
`character.open`, `piece.wear` (replaces what its slot held), `piece.remove`, `shape.set` (0–1; 0 is rest) — each
refuses with a reason and changes nothing when it can't apply or would change nothing. Server: packages are read-only —
a list, a manifest (checked, then sent as the file has it, for the page reads it with the same reader — fixed
2026-12-13: it was sent already read, and the page refused every package, so no character was ever drawn), and only
the files a manifest lists.
**3b built 2026-12-13 (with a first panel, so Joey can try it).** `../../packages/app/src/dress.ts`: a piece's skinned
meshes get a skeleton of the body's bones by joint name, keeping their own inverse binds, and its own joints move under
the body joint the package names; the skin under worn garments is hidden by reading each mask at every triangle's UV
centre — the kept triangles written into the skin's one index buffer with the draw range cut to them (a new index per
change would stay held by the WebGPU renderer, three.js r187 `Geometries`); face shapes set by name on every mesh that
has them. `character-view.ts` brings the view in line with the project (loads once, drops late answers). The panel:
open a character package; a list per slot; a slider per shape (one command on release); worn test-only pieces named in
a red "TEST ONLY — never for a game" note. Gates: the build now also checks each mask per triangle (Blender's own
triangulation, the one the glTF exporter writes); **the load test** (`dress.packages.test.ts`, run by the packager on
every package): each piece bound to its body deforms as on its own skeleton under a pose bending shoulders, elbows,
neck, spine and the hair chain — 20 of 20 within 1e-5 m; with the binding planted wrong, all 20 fail by 19–42 cm.
The pose also bends both hips, a knee, an ankle and the lower spine: 25 of 25 within 1e-5 m, the loose trousers
included.
Export refuses test-only pieces worn (`tools/export_glb.ts`, built 2026-12-13 — DESIGN §6 step 2c).
**3c built 2026-12-13 — springs running.** Core `../../packages/core/src/spring.ts`: VRMC_springBone 1.0's reference
algorithm on a whole chain, root to tip, at a fixed 60 steps a second (a frame longer than 0.25 s is cut to it), time
counted in steps so rounding can't drop one. Two departures from the spec's non-normative pseudocode, each measured:
its capsule code reads `delta` before setting it (set first here); and its single push-then-length-correction left a
tail pressed into the body 0.7–2 cm inside a collider when the joint sits on the collider's surface (a hair root on
the scalp) — the pair is repeated, at most 16 rounds (8 left 0.24 mm, 16 left 0.0014 mm, more changed nothing).
Starting settings where a package has null: three-vrm's defaults (stiffness 1, gravity 0, drag 0.4, hit radius 0;
`pixiv/three-vrm`, MIT) — to tune by eye. App `spring-rig.ts`: the body's colliders as offsets on their joints, the
chain stepped each frame from where its parent joint is. **Colliders are inscribed in the skin** (build: rays from 1 m
outside, aimed across the bone, first hit is the outer skin): the chest capsule sized by the median skin distance
(13–16 cm; the torso is wider than deep) held every test tail 7.6–9.9 cm inside it at rest, swinging 23–45° with
nothing moving; inscribed, the capsules measure 2.0–4.6 cm (neck) and 3.5–4.0 cm (chest). Gates on real packages
(`springs.packages.test.ts`, run by the packager): with no colliders the rest pose holds to float precision; no tail
starts inside a collider; after a 40° turn and a 50° tip of the head the tail swings and settles back within 0.01 rad;
pressed into the body (a push of twice the stiffness toward the front) it stays out — and the same press without
collisions must go 1 cm+ in, the built-in control (a head turn alone never reached a collider: with collisions off
it still passed). **Open:** on the male body the pressed tail wedges between the head sphere and the neck capsule at
the nape, 3.4 mm in — alternating pushes don't resolve a wedge; colliders shaped for the nape will. With gravity 0 the
test tail stands off the head like a stiff antenna; gravity and the rest are look settings for Joey to tune by eye.

**Piece 2b built 2026-12-13 — two hairstyles of our own** (`../../tools/characters/build_human_base_hair.py`,
settings under `hair` in `human_base.json`): `crop`, the head's surface above a hairline made into one closed solid,
rigid on `head`, thickest on top and tapering to nothing at the rim; `crop_tail`, the crop plus a tapered closed tube
on a chain `hair_tail_01..03` (and an end node `_04`) under `head`, weighted by tent functions along its length, its
spring settings stored in VRMC_springBone 1.0 names (null until tuned on running springs, piece 3). The hairline is a
plane cut exactly through the faces it crosses, decided on the template (each new corner is a point at a fixed
fraction along a body edge), so every body gets the same piece; whole faces kept by their centres had left a stepped
hairline. The back height clears the ears (a lower one put hair on the ear tops). Each body's colliders, in
colliders.json: the head a sphere fitted to the scalp (8.0–8.8 cm on the five bodies; every head-weighted vertex gave
13.5 cm, jaw and neck included), neck and upper chest capsules on their bones. Gates on every body: each piece closed;
the shared joints' inverse binds identical to the body's; the chain hangs from `head`. Renders: clean hairline, the
tail bends smoothly when its chain swings. **Test only, never game quality** (Joey, 2026-12-13: "this head type of hair is only for tests. This is not
something we can ever approve for actual game quality. This looks terrible, but it's fine for now."): a solid shell
with a straight hairline reads as a skull cap. Both styles carry `"test_only": true` in the config and in their
piece.json; real hairstyles are character work at high quality.

**Piece 2a built 2026-12-13 on the wrong body (see piece 1) — two tops of our own** (Joey, 2026-12-13: "always create what we can"):
`../../tools/characters/build_human_base_pieces.py`, settings now under `garments` in `human_base.json`. Each top is the body's
surface where it goes — arm faces up to the cuff by a plane across the bone, everything else between a level hem and a
plane across the neck bone — lifted 3 mm along the body's normals (6 mm since the trousers: tops are layer 2), with the body's weights copied vertex for vertex, so
it bends exactly as the skin under it. It hides the body faces it covers, 2 cm back from every opening, as a 2048²
mask in the body's UV space (hm08's body UVs measured: no texel shared by two faces, 62 % of the square covered).
Gates, all passing: one piece with four openings; the mask read at every body face's UV centre equals the hidden set;
joint names, order and inverse bind matrices identical to the body's GLB; the body GLB's SHA-256 recorded in each
piece.json. Tee 3,336 triangles (hides 1,470 body faces), long sleeve 4,812 (hides 2,188) on that body; on rough-v2's
faces, decided on the template, tee 3,328 (1,476), long sleeve 4,772 (2,186). Renders, worn with the
hidden skin removed: both bend through the test pose without skin showing. Learned on the way: a hem cut by "the bone
that weighs most" zigzags — planes follow hm08's rings; on hm08 the crotch is level with the pelvis joint, so a hem near
it runs into the leg join (leotard look) — the tops' hem sits 6 cm above the pelvis joint. Open: tight shells read as a
base layer (a tee that hangs straight needs the loose fit, garments reference §2); a small notch at the long sleeve's
front hem where hm08's rings aren't level.

## 8. Then
High-quality textures, not flat colours (Joey, 2026-12-13) — the build's flat colours are stand-ins for the base's
review renders only; weights with the soft cap, twist roll test; then characters (Nate first: his shape, a wrap onto
clean-v1),
his own garments and gear, a lighter version once a budget exists.
