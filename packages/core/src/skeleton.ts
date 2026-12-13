// A skeleton as plain data: joints in an order where every parent comes before its children, each with its rest
// transform relative to its parent — glTF's node TRS, metres, Y up. A pose changes local rotations, and the position
// of a joint that travels (the hips); scales stay at rest. Forward kinematics
// turns local transforms into model-space ones, the walk every IK solve, contact check and drawing starts from
// (skill animation-systems §2; the glTF skin tutorial: joint matrix = global transform × inverse bind).
import { quatAbs, quatInverse, quatMul, quatNormalize, quatRotate, type Quat, type Vec3 } from "./rotation.ts";

export type Transform = { readonly translation: Vec3; readonly rotation: Quat; readonly scale: Vec3 };

export const IDENTITY: Transform = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };

export type Joint = {
  readonly name: string;
  /** The joint's node in its model file — what an exported animation targets (glTF "Channel Target"). */
  readonly node: number;
  /** Index of the parent joint, −1 for a root. Always lower than the joint's own index. */
  readonly parent: number;
  /** The nodes between this joint and its parent joint — for a root, every node above it, such as an exporter's
   * armature node — composed into one transform. IDENTITY when there are none. Never animated: glTF animates a
   * joint's own node, so these stay as the file has them. */
  readonly between: Transform;
  readonly restTranslation: Vec3;
  readonly restRotation: Quat;
  readonly restScale: Vec3;
};

export type Skeleton = { readonly joints: readonly Joint[] };

/** Local rotations, and translations of joints that travel, by joint name; a joint not named stays at rest. */
export type Pose = {
  readonly rotations: { readonly [joint: string]: Quat };
  readonly translations?: { readonly [joint: string]: Vec3 };
};

/** `child` expressed in `parent`'s space, carried out to the space `parent` is in. Scale is carried per axis without
 * shear — a parent scaled unevenly with a rotated child is not represented, as in game runtimes. */
export function compose(parent: Transform, child: Transform): Transform {
  const scaled: Vec3 = [
    child.translation[0] * parent.scale[0],
    child.translation[1] * parent.scale[1],
    child.translation[2] * parent.scale[2],
  ];
  const offset = quatRotate(parent.rotation, scaled);
  return {
    translation: [
      parent.translation[0] + offset[0],
      parent.translation[1] + offset[1],
      parent.translation[2] + offset[2],
    ],
    rotation: quatNormalize(quatMul(parent.rotation, child.rotation)) ?? child.rotation,
    scale: [parent.scale[0] * child.scale[0], parent.scale[1] * child.scale[1], parent.scale[2] * child.scale[2]],
  };
}

/** A model-space `rotation` and `position` as local values under `parentFrame` (the parent's model-space transform
 * composed with the nodes between) — what `compose` undoes. */
export function toLocal(parentFrame: Transform, rotation: Quat, position: Vec3): { rotation: Quat; translation: Vec3 } {
  const inv = quatInverse(parentFrame.rotation);
  const d: Vec3 = [
    position[0] - parentFrame.translation[0],
    position[1] - parentFrame.translation[1],
    position[2] - parentFrame.translation[2],
  ];
  const p = quatRotate(inv, d);
  const s = parentFrame.scale;
  return {
    rotation: quatAbs(quatNormalize(quatMul(inv, rotation)) ?? rotation),
    translation: [p[0] / s[0], p[1] / s[1], p[2] / s[2]],
  };
}

function transformValues(t: Transform): number[] {
  return [...t.translation, ...t.rotation, ...t.scale];
}

/** What is wrong with `skeleton`, one line each; empty when nothing is. */
export function skeletonProblems(skeleton: Skeleton): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  const nodes = new Set<number>();
  skeleton.joints.forEach((joint, i) => {
    if (joint.name === "") problems.push(`joint ${i} has no name`);
    if (names.has(joint.name)) problems.push(`joint name "${joint.name}" is used twice`);
    names.add(joint.name);
    if (!Number.isInteger(joint.node) || joint.node < 0)
      problems.push(`joint "${joint.name}" has node ${joint.node}, not a node index`);
    if (nodes.has(joint.node)) problems.push(`node ${joint.node} is used by two joints`);
    nodes.add(joint.node);
    if (!Number.isInteger(joint.parent) || joint.parent < -1 || joint.parent >= i)
      problems.push(`joint "${joint.name}" has parent ${joint.parent}, which does not come before it`);
    const values = [...joint.restTranslation, ...joint.restRotation, ...joint.restScale];
    if (!values.every(Number.isFinite)) problems.push(`joint "${joint.name}" has a rest value that is not a number`);
    if (!transformValues(joint.between).every(Number.isFinite))
      problems.push(`joint "${joint.name}" has a transform above it that is not a number`);
    for (const [what, q] of [
      ["rest rotation", joint.restRotation],
      ["rotation above it", joint.between.rotation],
    ] as const) {
      const len = Math.hypot(...q);
      if (Math.abs(len - 1) > 1e-6) problems.push(`joint "${joint.name}" has a ${what} of length ${len}, not 1`);
    }
  });
  return problems;
}

/** The model-space transform of every joint, in the skeleton's order, with `pose` applied over the rest. */
export function forwardKinematics(skeleton: Skeleton, pose: Pose): Transform[] {
  const world: Transform[] = [];
  for (const joint of skeleton.joints) {
    const local: Transform = {
      translation: pose.translations?.[joint.name] ?? joint.restTranslation,
      rotation: pose.rotations[joint.name] ?? joint.restRotation,
      scale: joint.restScale,
    };
    world.push(compose(compose(world[joint.parent] ?? IDENTITY, joint.between), local));
  }
  return world;
}
