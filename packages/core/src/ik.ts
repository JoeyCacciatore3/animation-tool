// Two-bone IK as the least change to an existing pose (skill animation-systems §5; Holden, "Inverse Kinematics and
// Foot Locking", 2026, and "Simple Two Joint IK"): the middle joint turns about its own hinge axis — the knee's side
// axis, not a pole vector, so a straight leg stays stable — by the smaller of the two turns that put the chain's end
// at the target's distance, then the whole chain swings about its first joint onto the target. A target past the
// chain's reach is approached softly, so a leg near straight doesn't snap.
import { quatExp, quatFromTo, quatRotate, type Quat, type Vec3 } from "./rotation.ts";

export type TwoBoneTurns = {
  /** World-space turn about the middle joint, applied to it and everything below it (before `rootTurn`). */
  readonly midTurn: Quat;
  /** World-space turn about the first joint, applied to the whole chain. */
  readonly rootTurn: Quat;
  /** Where the chain's end lands. */
  readonly end: Vec3;
};

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const length = (v: Vec3): number => Math.hypot(v[0], v[1], v[2]);
const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle)); // into −π…π
const unit = (v: Vec3): Vec3 => {
  const n = length(v) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
};

/** `d` held below `limit`, eased over the last `softening` metres instead of stopping hard: continuous in value and
 * slope, so a target moving past the reach slows the chain's end down rather than jolting it. */
export function softLimit(d: number, limit: number, softening: number): number {
  const start = limit - softening;
  if (softening <= 0) return Math.min(d, limit);
  return d <= start ? d : limit - softening * Math.exp(-(d - start) / softening);
}

/** The turns that bring `c` — the end of the chain a→b→c, in world space — onto `target`, bending at `b` about the
 * unit `axis`. Reach is held under the chain's length, eased over its last `softening` metres. */
export function solveTwoBone(a: Vec3, b: Vec3, c: Vec3, axis: Vec3, target: Vec3, softening: number): TwoBoneTurns {
  const u = sub(b, a);
  const v = sub(c, b);
  const lu = length(u);
  const lv = length(v);
  // The easing starts where the chain already reaches, if that is nearer full stretch: a pose is never pulled in.
  const reach = lu + lv;
  const now = Math.min(length(sub(c, a)), reach);
  const start = Math.max(now, reach - softening);
  const d = Math.max(Math.abs(lu - lv), softLimit(length(sub(target, a)), reach, reach - start));
  // |u + R(φ)v|² = d², R a turn about `axis`: by Rodrigues, u·R(φ)v = P cos φ + Q sin φ + K — solved in closed form,
  // so the hinge need not lie square to the chain's plane.
  const ku = dot(axis, u);
  const kv = dot(axis, v);
  const p = dot(u, v) - ku * kv;
  const q = dot(u, cross(axis, v));
  const r = Math.hypot(p, q);
  let phi = 0;
  if (r > 1e-12) {
    const want = (d * d - lu * lu - lv * lv) / 2 - ku * kv;
    const spread = Math.acos(Math.min(1, Math.max(-1, want / r)));
    const base = Math.atan2(q, p);
    const [one, two] = [wrap(base + spread), wrap(base - spread)];
    phi = Math.abs(one) <= Math.abs(two) ? one : two;
  }
  const midTurn = quatExp([(axis[0] * phi) / 2, (axis[1] * phi) / 2, (axis[2] * phi) / 2]);
  const bent = add(b, quatRotate(midTurn, v));
  const rootTurn = quatFromTo(unit(sub(bent, a)), unit(sub(target, a)));
  return { midTurn, rootTurn, end: add(a, quatRotate(rootTurn, sub(bent, a))) };
}
