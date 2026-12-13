// Posing by dragging a point (docs/DESIGN.md §6 step 2e; skill animation-systems §5, §5a). A joint with two joints
// above it reaches by bending them as the least change to the pose — the two-bone solve about the middle joint's own
// hinge, the plane the chain bends in at rest carried by that joint's turn from rest, so no pole target is needed and
// a limb never flips to bend the other way — and keeps the way it faces in the model. A joint with fewer above it (the
// hips, the root) moves itself. Pinned joints then go back to where they were, each by bending the two joints above
// it, so dragging the hips keeps planted feet planted; a pin out of reach is approached, not reached (a little slide
// beats a leg snapped straight — Holden).
import { solveTwoBone } from "./ik.ts";
import { findMirror, mirrorEdit } from "./mirror.ts";
import { quatInverse, quatMul, quatRotate, type Quat, type Vec3 } from "./rotation.ts";
import { compose, forwardKinematics, IDENTITY, toLocal, type Pose, type Skeleton, type Transform } from "./skeleton.ts";

/** Metres over which a chain nearing full stretch slows to it rather than snapping straight: Holden's softening for
 * the leg's extension clamp (skill animation-systems §5), used for every chain. */
export const REACH_SOFTENING = 0.005;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

type Posed = { rotations: { [joint: string]: Quat }; translations: { [joint: string]: Vec3 } };

function copy(pose: Pose): Posed {
  return { rotations: { ...pose.rotations }, translations: { ...pose.translations } };
}

function indexOf(skeleton: Skeleton, joint: string): number {
  const i = skeleton.joints.findIndex((j) => j.name === joint);
  if (i < 0) throw new Error(`no joint "${joint}"`);
  return i;
}

/** The frame a joint's local values are in: its parent's model-space transform composed with the nodes between. */
function parentFrame(skeleton: Skeleton, world: readonly Transform[], i: number): Transform {
  const j = skeleton.joints[i];
  return j ? compose(world[j.parent] ?? IDENTITY, j.between) : IDENTITY;
}

/** Bends the two joints above joint `c` so it reaches `target`, `c` keeping its model-space rotation `facing`. The
 * easing toward full stretch starts no nearer than `exactTo` metres from the chain's first joint: a place the chain
 * already reached is reached exactly. */
function bend(
  skeleton: Skeleton,
  pose: Posed,
  c: number,
  target: Vec3,
  facing: Quat,
  softening: number,
  exactTo = 0,
): void {
  const b = skeleton.joints[c]?.parent ?? -1;
  const a = skeleton.joints[b]?.parent ?? -1;
  const [ja, jb, jc] = [skeleton.joints[a], skeleton.joints[b], skeleton.joints[c]];
  if (!ja || !jb || !jc) throw new Error(`"${jc?.name ?? c}" has no two joints above it to bend`);
  const world = forwardKinematics(skeleton, pose);
  const rest = forwardKinematics(skeleton, { rotations: {} });
  const [wa, wb, wc, ra, rb, rc] = [world[a], world[b], world[c], rest[a], rest[b], rest[c]];
  if (!wa || !wb || !wc || !ra || !rb || !rc) throw new Error("the skeleton's chain is incomplete");
  // The hinge: the normal of the plane the chain bends in at rest, turned as the middle joint has turned since.
  const u = sub(rb.translation, ra.translation);
  const v = sub(rc.translation, rb.translation);
  const n = cross(u, v);
  const size = Math.hypot(...n);
  // Straight at rest to float precision: the bend direction is unknown (it waits for the family's preferred bend).
  if (size <= 1e-9 * Math.hypot(...u) * Math.hypot(...v))
    throw new Error(`"${jb.name}" is straight at rest, so which way it bends is not known yet`);
  const hinge = quatRotate(quatMul(wb.rotation, quatInverse(rb.rotation)), [n[0] / size, n[1] / size, n[2] / size]);
  const reach = Math.hypot(...sub(wb.translation, wa.translation)) + Math.hypot(...sub(wc.translation, wb.translation));
  const soft = Math.min(softening, Math.max(0, reach - exactTo));
  const { midTurn, rootTurn } = solveTwoBone(wa.translation, wb.translation, wc.translation, hinge, target, soft);
  const upper = quatMul(rootTurn, wa.rotation);
  const middle = quatMul(quatMul(rootTurn, midTurn), wb.rotation);
  const newA: Transform = { ...wa, rotation: upper };
  const newB: Transform = {
    ...wb,
    rotation: middle,
    translation: add(wa.translation, quatRotate(rootTurn, sub(wb.translation, wa.translation))),
  };
  pose.rotations[ja.name] = toLocal(parentFrame(skeleton, world, a), upper, wa.translation).rotation;
  pose.rotations[jb.name] = toLocal(compose(newA, jb.between), middle, newB.translation).rotation;
  pose.rotations[jc.name] = toLocal(compose(newB, jc.between), facing, [0, 0, 0]).rotation;
}

/** `pose` with `joint` brought to `to` (model space, metres): by bending the two joints above it, keeping the way it
 * faces; a joint with fewer than two joints above it moves itself. */
export function reachPose(
  skeleton: Skeleton,
  pose: Pose,
  joint: string,
  to: Vec3,
  softening = REACH_SOFTENING,
): Required<Pose> {
  const i = indexOf(skeleton, joint);
  const j = skeleton.joints[i];
  if (!j) throw new Error(`no joint "${joint}"`);
  const out = copy(pose);
  const world = forwardKinematics(skeleton, pose);
  const parent = skeleton.joints[j.parent];
  if (!parent || parent.parent < 0) {
    out.translations[joint] = toLocal(parentFrame(skeleton, world, i), [0, 0, 0, 1], to).translation;
    return out;
  }
  bend(skeleton, out, i, to, world[i]?.rotation ?? [0, 0, 0, 1], softening);
  return out;
}

/** One edit to a joint: a new local rotation, or a point (model space, metres) for it to reach. */
export type PoseEdit =
  | { readonly joint: string; readonly rotation: Quat }
  | { readonly joint: string; readonly to: Vec3 };

export type EditOptions = {
  /** Joints that stay where they are — position and facing — whatever the edit moves above them. */
  readonly pinned?: readonly string[];
  /** Carry the edit's change onto the other side, reflected (`mirrorEdit`). */
  readonly mirror?: boolean;
};

/** `pose` after `edit`, then mirrored and the pins held when asked: what a drag shows while it lasts and what the
 * command it ends in makes — one function, so the two can't differ. The edited joint itself is never held by a pin. */
export function editPose(skeleton: Skeleton, pose: Pose, edit: PoseEdit, options: EditOptions = {}): Required<Pose> {
  let after: Required<Pose>;
  if ("to" in edit) after = reachPose(skeleton, pose, edit.joint, edit.to);
  else {
    indexOf(skeleton, edit.joint);
    const out = copy(pose);
    out.rotations[edit.joint] = edit.rotation;
    after = out;
  }
  if (options.mirror) after = mirrorEdit(skeleton, findMirror(skeleton), pose, after);
  const pinned = (options.pinned ?? []).filter((p) => p !== edit.joint);
  return pinned.length > 0 ? holdPins(skeleton, pose, after, pinned) : after;
}

/** `pose` with each of `pinned` put back where it is in `held` — position and facing — by bending the two joints above
 * it; pinned joints are settled from the top of the skeleton down, and a pin whose joint already is there is left. */
export function holdPins(
  skeleton: Skeleton,
  held: Pose,
  pose: Pose,
  pinned: readonly string[],
  softening = REACH_SOFTENING,
): Required<Pose> {
  const out = copy(pose);
  const before = forwardKinematics(skeleton, held);
  const order = [...new Set(pinned.map((p) => indexOf(skeleton, p)))].toSorted((x, y) => x - y);
  for (const i of order) {
    const was = before[i];
    const now = forwardKinematics(skeleton, out)[i];
    const top = skeleton.joints[skeleton.joints[i]?.parent ?? -1]?.parent ?? -1;
    const wasTop = before[top];
    if (!was || !now) continue;
    const moved = Math.hypot(...sub(now.translation, was.translation));
    const d = quatMul(quatInverse(was.rotation), now.rotation);
    if (moved === 0 && Math.hypot(d[0], d[1], d[2]) === 0) continue;
    // Where the pin was, the chain held this extension: it is reached exactly, only beyond it eased.
    const extension = wasTop ? Math.hypot(...sub(was.translation, wasTop.translation)) : 0; // no chain: `bend` refuses
    bend(skeleton, out, i, was.translation, was.rotation, softening, extension);
  }
  return out;
}
