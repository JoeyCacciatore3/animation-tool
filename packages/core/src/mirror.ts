// Mirroring a pose across the body's middle (docs/DESIGN.md §6 step 2d; skill animation-systems §5b). Left and right
// partners are found by name, as Blender's rules flip them (a side letter after or before a separator — `hand_l`,
// `Hand.L`, `L_hand` — or the word left/right), and kept only where their rest positions mirror each other: that also
// finds the mirror axis and plane. Each joint's own change from its rest — its local turn, seen in the model's axes
// as it would be with everything above it at rest — is reflected and given to its partner the same way, so it works
// whatever way each bone's local axes point, and a side copied onto the other mirrors about the body, not the world,
// when the hips are turned. A joint that travels has its move from rest reflected the same way. Joints on the middle
// reflect onto themselves.
import { quatInverse, quatMul, quatNormalize, quatRotate, type Quat, type Vec3 } from "./rotation.ts";
import { compose, forwardKinematics, IDENTITY, type Pose, type Skeleton, type Transform } from "./skeleton.ts";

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

/** `pose` mirrored: `flip` swaps the sides (the middle reflected onto itself); `left-to-right` puts the left side's
 * pose, reflected, on the right, leaving the left and the middle as they are (and the reverse). Every joint whose
 * result is not its rest is in the pose returned. */
export function mirrorPose(skeleton: Skeleton, mirror: Mirror, pose: Pose, mode: MirrorMode): Required<Pose> {
  const rest = forwardKinematics(skeleton, { rotations: {} });
  const index = new Map(skeleton.joints.map((j, i) => [j.name, i]));
  // Each joint's parent frame at rest: its own change is seen in the model's axes through it.
  const frame = (i: number): Transform => {
    const j = skeleton.joints[i];
    return j ? compose(rest[j.parent] ?? IDENTITY, j.between) : IDENTITY;
  };
  const turnOf = (i: number): Quat => {
    const j = skeleton.joints[i];
    if (!j) return [0, 0, 0, 1];
    const p = frame(i).rotation;
    const local = pose.rotations[j.name] ?? j.restRotation;
    return quatMul(quatMul(p, quatMul(local, quatInverse(j.restRotation))), quatInverse(p));
  };
  const moveOf = (i: number): Vec3 | null => {
    const j = skeleton.joints[i];
    const t = j ? pose.translations?.[j.name] : undefined;
    if (!j || !t) return null;
    const s = frame(i).scale;
    const r = j.restTranslation;
    return quatRotate(frame(i).rotation, [(t[0] - r[0]) * s[0], (t[1] - r[1]) * s[1], (t[2] - r[2]) * s[2]]);
  };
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
    const p = frame(i);
    const turn = quatMul(quatMul(quatInverse(p.rotation), reflectTurn(turnOf(s), mirror.axis)), p.rotation);
    const rotation = quatNormalize(quatMul(turn, j.restRotation)) ?? j.restRotation;
    const d = rotation.reduce((sum, v, k) => sum + v * (j.restRotation[k] ?? 0), 0);
    if (j.name in pose.rotations || 1 - Math.abs(d) > 1e-15) rotations[j.name] = rotation;
    const move = moveOf(s);
    if (move) {
      const m = quatRotate(quatInverse(p.rotation), reflectMove(move, mirror.axis));
      const r = j.restTranslation;
      translations[j.name] = [r[0] + m[0] / p.scale[0], r[1] + m[1] / p.scale[1], r[2] + m[2] / p.scale[2]];
    }
  }
  return { rotations, translations };
}
