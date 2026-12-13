// Mirroring a pose across the body's middle (docs/DESIGN.md §6 step 2d; skill animation-systems §5b). Left and right
// partners are found by name, as Blender's rules flip them (a side letter after or before a separator — `hand_l`,
// `Hand.L`, `L_hand` — or the word left/right), and kept only where their rest positions mirror each other: that also
// finds the mirror axis and plane. Each joint's own change from its rest — its local turn, seen in the model's axes
// as it would be with everything above it at rest — is reflected and given to its partner the same way, so it works
// whatever way each bone's local axes point, and a side copied onto the other mirrors about the body, not the world,
// when the hips are turned. A joint that travels has its move from rest reflected the same way. Joints on the middle
// reflect onto themselves. An edit made with mirroring on (step 2e) carries its change, reflected, to the other side,
// added to what that side already does.
import { angleBetween, quatInverse, quatMul, quatNormalize, quatRotate, type Quat, type Vec3 } from "./rotation.ts";
import {
  compose,
  forwardKinematics,
  IDENTITY,
  type Joint,
  type Pose,
  type Skeleton,
  type Transform,
} from "./skeleton.ts";

/** How far a named pair's rest positions may be from mirroring each other, in metres: float rounding (measured
 * 2026-12-13: our five bodies exact, Quaternius's rig 3.7·10⁻⁷ m), far below any real asymmetry. A pair past it is
 * reported, never mirrored. */
const MIRROR_TOLERANCE = 1e-4;

export type MirrorMode = "flip" | "left-to-right" | "right-to-left";

export type Mirror = {
  /** Each paired joint's partner, both ways. */
  readonly partner: ReadonlyMap<string, string>;
  /** Joints on the left (by name). */
  readonly left: ReadonlySet<string>;
  /** The model axis across the body: 0 x, 1 y, 2 z. */
  readonly axis: 0 | 1 | 2;
  /** Where the middle lies along that axis, in metres. */
  readonly middle: number;
};

const SEPARATORS = "._- ";
const WORDS: readonly (readonly [string, string])[] = [
  ["left", "right"],
  ["Left", "Right"],
  ["LEFT", "RIGHT"],
];

/** The name of `name`'s other side and whether `name` is the left one; null for a name with no side. */
export function otherSide(name: string): { name: string; left: boolean } | null {
  const last = name.at(-1) ?? "";
  if (name.length > 2 && SEPARATORS.includes(name.at(-2) ?? "") && "LRlr".includes(last)) {
    const flipped = { L: "R", R: "L", l: "r", r: "l" }[last] ?? last;
    return { name: name.slice(0, -1) + flipped, left: last === "L" || last === "l" };
  }
  const head = name[0] ?? "";
  if (name.length > 2 && SEPARATORS.includes(name[1] ?? "") && "LRlr".includes(head)) {
    const flipped = { L: "R", R: "L", l: "r", r: "l" }[head] ?? head;
    return { name: flipped + name.slice(1), left: head === "L" || head === "l" };
  }
  for (const [l, r] of WORDS) {
    if (name.includes(l)) return { name: name.replace(l, r), left: true };
    if (name.includes(r)) return { name: name.replace(r, l), left: false };
  }
  return null;
}

/** The skeleton's mirror: pairs by name confirmed by rest positions, and the axis and plane they mirror across.
 * Throws when no pair is found, or naming each pair whose positions don't mirror. */
export function findMirror(skeleton: Skeleton): Mirror {
  const rest = forwardKinematics(skeleton, { rotations: {} });
  const index = new Map(skeleton.joints.map((j, i) => [j.name, i]));
  const pairs: [number, number][] = [];
  const left = new Set<string>();
  for (const [i, j] of skeleton.joints.entries()) {
    const other = otherSide(j.name);
    const k = other ? index.get(other.name) : undefined;
    if (!other || k === undefined || !other.left) continue;
    pairs.push([i, k]);
    left.add(j.name);
  }
  if (pairs.length === 0) throw new Error("the skeleton has no left and right joints named as pairs");
  const at = (i: number): Vec3 => rest[i]?.translation ?? [0, 0, 0];
  // The axis: the one along which every pair sits on opposite sides of one plane, level on the other two.
  let best: { axis: 0 | 1 | 2; middle: number; worst: number; joint: string } | null = null;
  for (const axis of [0, 1, 2] as const) {
    const middle = pairs.reduce((s, [a, b]) => s + (at(a)[axis] + at(b)[axis]) / 2, 0) / pairs.length;
    let worst = 0;
    let joint = "";
    for (const [a, b] of pairs) {
      const p = at(a);
      const q = at(b);
      const e = Math.hypot(...([0, 1, 2] as const).map((c) => (c === axis ? p[c] + q[c] - 2 * middle : p[c] - q[c])));
      if (e > worst) [worst, joint] = [e, skeleton.joints[a]?.name ?? ""];
    }
    if (!best || worst < best.worst) best = { axis, middle, worst, joint };
  }
  if (!best || best.worst > MIRROR_TOLERANCE)
    throw new Error(
      `the left and right joints don't mirror at rest: "${best?.joint}" is ${((best?.worst ?? 0) * 1000).toFixed(2)} mm off its partner's mirror`,
    );
  const partner = new Map<string, string>();
  for (const [a, b] of pairs) {
    const na = skeleton.joints[a]?.name ?? "";
    const nb = skeleton.joints[b]?.name ?? "";
    partner.set(na, nb);
    partner.set(nb, na);
  }
  return { partner, left, axis: best.axis, middle: best.middle };
}

/** A rotation reflected across the plane square to `axis`: its axis turns as a pseudovector, so the component along
 * `axis` stays and the other two change sign. */
function reflectTurn(q: Quat, axis: 0 | 1 | 2): Quat {
  return [axis === 0 ? q[0] : -q[0], axis === 1 ? q[1] : -q[1], axis === 2 ? q[2] : -q[2], q[3]];
}

function reflectMove(v: Vec3, axis: 0 | 1 | 2): Vec3 {
  return [axis === 0 ? -v[0] : v[0], axis === 1 ? -v[1] : v[1], axis === 2 ? -v[2] : v[2]];
}

/** A joint's own change from its rest, seen in the model's axes through its parent frame at rest (`frame`). */
function ownTurn(joint: Joint, frame: Transform, pose: Pose): Quat {
  const local = pose.rotations[joint.name] ?? joint.restRotation;
  const p = frame.rotation;
  return quatMul(quatMul(p, quatMul(local, quatInverse(joint.restRotation))), quatInverse(p));
}

/** The local rotation whose own change is `turn` — what `ownTurn` undoes. */
function fromOwnTurn(joint: Joint, frame: Transform, turn: Quat): Quat {
  const p = frame.rotation;
  return quatNormalize(quatMul(quatMul(quatMul(quatInverse(p), turn), p), joint.restRotation)) ?? joint.restRotation;
}

/** A travelling joint's move from its rest, in the model's axes through its parent frame at rest; null when the
 * pose doesn't move it. */
function ownMove(joint: Joint, frame: Transform, pose: Pose): Vec3 | null {
  const t = pose.translations?.[joint.name];
  if (!t) return null;
  const s = frame.scale;
  const r = joint.restTranslation;
  return quatRotate(frame.rotation, [(t[0] - r[0]) * s[0], (t[1] - r[1]) * s[1], (t[2] - r[2]) * s[2]]);
}

/** The local position whose move from rest is `move` — what `ownMove` undoes. */
function fromOwnMove(joint: Joint, frame: Transform, move: Vec3): Vec3 {
  const m = quatRotate(quatInverse(frame.rotation), move);
  const r = joint.restTranslation;
  const s = frame.scale;
  return [r[0] + m[0] / s[0], r[1] + m[1] / s[1], r[2] + m[2] / s[2]];
}

/** Each joint's parent frame at rest: its own change is seen in the model's axes through it. */
function restFrames(skeleton: Skeleton): Transform[] {
  const rest = forwardKinematics(skeleton, { rotations: {} });
  return skeleton.joints.map((j) => compose(rest[j.parent] ?? IDENTITY, j.between));
}

/** `pose` mirrored: `flip` swaps the sides (the middle reflected onto itself); `left-to-right` puts the left side's
 * pose, reflected, on the right, leaving the left and the middle as they are (and the reverse). Every joint whose
 * result is not its rest is in the pose returned. */
export function mirrorPose(skeleton: Skeleton, mirror: Mirror, pose: Pose, mode: MirrorMode): Required<Pose> {
  const frames = restFrames(skeleton);
  const index = new Map(skeleton.joints.map((j, i) => [j.name, i]));
  const rotations: { [joint: string]: Quat } = {};
  const translations: { [joint: string]: Vec3 } = {};
  for (const [i, j] of skeleton.joints.entries()) {
    const partner = mirror.partner.get(j.name);
    const isLeft = mirror.left.has(j.name);
    const takes = mode === "flip" || (partner !== undefined && (mode === "left-to-right" ? !isLeft : isLeft));
    if (!takes) {
      const own = pose.rotations[j.name];
      const moved = pose.translations?.[j.name];
      if (own) rotations[j.name] = own;
      if (moved) translations[j.name] = moved;
      continue;
    }
    const s = partner === undefined ? i : (index.get(partner) ?? i);
    const source = skeleton.joints[s] ?? j;
    const frame = frames[i] ?? IDENTITY;
    const sourceFrame = frames[s] ?? IDENTITY;
    const rotation = fromOwnTurn(j, frame, reflectTurn(ownTurn(source, sourceFrame, pose), mirror.axis));
    const d = rotation.reduce((sum, v, k) => sum + v * (j.restRotation[k] ?? 0), 0);
    if (j.name in pose.rotations || 1 - Math.abs(d) > 1e-15) rotations[j.name] = rotation;
    const move = ownMove(source, sourceFrame, pose);
    if (move) translations[j.name] = fromOwnMove(j, frame, reflectMove(move, mirror.axis));
  }
  return { rotations, translations };
}

/** A joint the edit from `before` to `after` turned or moved. */
function edited(joint: Joint, before: Pose, after: Pose): boolean {
  const r0 = before.rotations[joint.name] ?? joint.restRotation;
  const r1 = after.rotations[joint.name] ?? joint.restRotation;
  const t0 = before.translations?.[joint.name] ?? joint.restTranslation;
  const t1 = after.translations?.[joint.name] ?? joint.restTranslation;
  return angleBetween(r0, r1) > 0 || t0.some((v, k) => v !== t1[k]);
}

/** `after` with the edit that made it from `before` carried onto the other side: each paired joint the edit turned or
 * moved gives its partner the same change, reflected — added to the partner's own pose, so on a symmetric pose the
 * result is symmetric and on an asymmetric one (a walk's frame) the partner keeps its own difference. A partner the
 * edit changed too keeps its own change; joints on the middle stay as edited. */
export function mirrorEdit(skeleton: Skeleton, mirror: Mirror, before: Pose, after: Required<Pose>): Required<Pose> {
  const frames = restFrames(skeleton);
  const index = new Map(skeleton.joints.map((j, i) => [j.name, i]));
  const changed = new Set(skeleton.joints.filter((j) => edited(j, before, after)).map((j) => j.name));
  const rotations: { [joint: string]: Quat } = { ...after.rotations };
  const translations: { [joint: string]: Vec3 } = { ...after.translations };
  for (const name of changed) {
    const p = mirror.partner.get(name);
    const i = index.get(name);
    const k = p === undefined ? undefined : index.get(p);
    if (p === undefined || changed.has(p) || i === undefined || k === undefined) continue;
    const [joint, other] = [skeleton.joints[i], skeleton.joints[k]];
    const [frame, otherFrame] = [frames[i] ?? IDENTITY, frames[k] ?? IDENTITY];
    if (!joint || !other) continue;
    const change = quatMul(ownTurn(joint, frame, after), quatInverse(ownTurn(joint, frame, before)));
    const turn = quatMul(reflectTurn(change, mirror.axis), ownTurn(other, otherFrame, after));
    rotations[p] = fromOwnTurn(other, otherFrame, turn);
    const [m0, m1] = [ownMove(joint, frame, before), ownMove(joint, frame, after)];
    if (m0 || m1) {
      const zero: Vec3 = [0, 0, 0];
      const [a, b] = [m0 ?? zero, m1 ?? zero];
      const d = reflectMove([b[0] - a[0], b[1] - a[1], b[2] - a[2]], mirror.axis);
      const own = ownMove(other, otherFrame, after) ?? zero;
      translations[p] = fromOwnMove(other, otherFrame, [own[0] + d[0], own[1] + d[1], own[2] + d[2]]);
    }
  }
  return { rotations, translations };
}
