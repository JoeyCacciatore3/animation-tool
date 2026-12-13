// Small steps for the posing pad (docs/DESIGN.md §5a; research §3o): the character's own directions — up toward its
// head, its own left and right, its front — as glTF and anatomy name them (+Y up, +Z front, −X its right, so +X its
// left), carried by how the character's root has turned from rest; a joint turned so the far end of its bone goes a
// given way, never past it; and a twist about the bone's own length. The pad's Move steps need nothing new: they are
// `reachPose` to the joint's point plus a step.
import { quatExp, quatInverse, quatMul, quatRotate, type Quat, type Vec3 } from "./rotation.ts";
import { compose, forwardKinematics, IDENTITY, toLocal, type Pose, type Skeleton, type Transform } from "./skeleton.ts";

export type CharacterAxes = { readonly up: Vec3; readonly left: Vec3; readonly front: Vec3 };

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const length = (v: Vec3): number => Math.hypot(v[0], v[1], v[2]);
const unit = (v: Vec3): Vec3 | null => {
  const n = length(v);
  return n > 1e-12 ? [v[0] / n, v[1] / n, v[2] / n] : null;
};
/** The turn of `angle` radians about the unit `axis`. */
const aboutAxis = (axis: Vec3, angle: number): Quat =>
  quatExp([(axis[0] * angle) / 2, (axis[1] * angle) / 2, (axis[2] * angle) / 2]);

function indexOf(skeleton: Skeleton, joint: string): number {
  const i = skeleton.joints.findIndex((j) => j.name === joint);
  if (i < 0) throw new Error(`no joint "${joint}"`);
  return i;
}

/** The character's up, its own left and its front in model space: glTF's axes turned as its root has turned from rest. */
export function characterAxes(skeleton: Skeleton, pose: Pose): CharacterAxes {
  const now = forwardKinematics(skeleton, pose)[0]?.rotation ?? [0, 0, 0, 1];
  const rest = forwardKinematics(skeleton, { rotations: {} })[0]?.rotation ?? [0, 0, 0, 1];
  const turn = quatMul(now, quatInverse(rest));
  return { up: quatRotate(turn, [0, 1, 0]), left: quatRotate(turn, [1, 0, 0]), front: quatRotate(turn, [0, 0, 1]) };
}

/** The way the joint's bone points in the pose: to the child that carries its chain on (the one with the most joints
 * below it), or on from the parent for a joint with none; null for a joint alone. */
export function boneDirection(skeleton: Skeleton, pose: Pose, joint: string): Vec3 | null {
  const i = indexOf(skeleton, joint);
  const world = forwardKinematics(skeleton, pose);
  const below = skeleton.joints.map(() => 0);
  for (let k = skeleton.joints.length - 1; k > 0; k -= 1) {
    const p = skeleton.joints[k]?.parent ?? -1;
    if (p >= 0) below[p] = (below[p] ?? 0) + 1 + (below[k] ?? 0);
  }
  let child = -1;
  skeleton.joints.forEach((j, k) => {
    if (j.parent === i && (child < 0 || (below[k] ?? 0) > (below[child] ?? 0))) child = k;
  });
  const at = (k: number): Vec3 => world[k]?.translation ?? [0, 0, 0];
  const parent = skeleton.joints[i]?.parent ?? -1;
  if (child >= 0) return unit(sub(at(child), at(i)));
  return parent >= 0 ? unit(sub(at(i), at(parent))) : null;
}

/** The local rotation that puts the joint at model-space rotation `rotation`, its parents as they are. */
function localFor(skeleton: Skeleton, world: readonly Transform[], i: number, rotation: Quat): Quat {
  const j = skeleton.joints[i];
  const frame = j ? compose(world[j.parent] ?? IDENTITY, j.between) : IDENTITY;
  return toLocal(frame, rotation, world[i]?.translation ?? [0, 0, 0]).rotation;
}

/** The joint's new local rotation after turning it up to `angle` radians so its bone's far end goes toward the unit
 * model-space `toward` — stopping when it points that way, never past it; null when it already does (the pad's button
 * for that way can't apply). */
export function turnToward(skeleton: Skeleton, pose: Pose, joint: string, toward: Vec3, angle: number): Quat | null {
  const i = indexOf(skeleton, joint);
  const bone = boneDirection(skeleton, pose, joint);
  const target = unit(toward);
  if (!bone || !target) return null;
  const between = Math.atan2(length(cross(bone, target)), dot(bone, target));
  if (between < 1e-9) return null;
  // Pointing straight away the turn has no one plane; any axis square to the bone takes the end round.
  const axis =
    unit(cross(bone, target)) ??
    unit(cross(bone, Math.abs(bone[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])) ??
    ([0, 0, 1] as const);
  const world = forwardKinematics(skeleton, pose);
  const now = world[i]?.rotation ?? [0, 0, 0, 1];
  return localFor(skeleton, world, i, quatMul(aboutAxis(axis, Math.min(angle, between)), now));
}

/** The joint's new local rotation after turning it by the model-space `turn` about itself — the pad's free drag. */
export function turnBy(skeleton: Skeleton, pose: Pose, joint: string, turn: Quat): Quat {
  const i = indexOf(skeleton, joint);
  const world = forwardKinematics(skeleton, pose);
  return localFor(skeleton, world, i, quatMul(turn, world[i]?.rotation ?? [0, 0, 0, 1]));
}

/** The joint's new local rotation after twisting it `angle` radians about its bone's own length (positive: counter-
 * clockwise looking back down the bone from its far end); null for a joint with no bone. */
export function twistJoint(skeleton: Skeleton, pose: Pose, joint: string, angle: number): Quat | null {
  const bone = boneDirection(skeleton, pose, joint);
  return bone ? turnBy(skeleton, pose, joint, aboutAxis(bone, angle)) : null;
}
