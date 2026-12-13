// A skeleton as plain data: joints in an order where every parent comes before its children, each with its rest
// transform relative to its parent — glTF's node TRS, metres, Y up. A pose changes local rotations only; positions and
// scales stay at rest (a joint that moves, like the hips travelling, arrives with root motion). Forward kinematics
// turns local transforms into world ones, the walk every IK solve, contact check and drawing starts from
// (skill animation-systems §2; the glTF skin tutorial: joint matrix = global transform × inverse bind).
import { quatMul, quatNormalize, quatRotate, type Quat, type Vec3 } from "./rotation.ts";

export type Joint = {
  readonly name: string;
  /** Index of the parent joint, −1 for a root. Always lower than the joint's own index. */
  readonly parent: number;
  readonly restTranslation: Vec3;
  readonly restRotation: Quat;
  readonly restScale: Vec3;
};

export type Skeleton = { readonly joints: readonly Joint[] };

/** Local rotations by joint name; a joint not named stays at its rest rotation. */
export type Pose = { readonly rotations: { readonly [joint: string]: Quat } };

export type Transform = { readonly translation: Vec3; readonly rotation: Quat; readonly scale: Vec3 };

/** What is wrong with `skeleton`, one line each; empty when nothing is. */
export function skeletonProblems(skeleton: Skeleton): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  skeleton.joints.forEach((joint, i) => {
    if (joint.name === "") problems.push(`joint ${i} has no name`);
    if (seen.has(joint.name)) problems.push(`joint name "${joint.name}" is used twice`);
    seen.add(joint.name);
    if (!Number.isInteger(joint.parent) || joint.parent < -1 || joint.parent >= i)
      problems.push(`joint "${joint.name}" has parent ${joint.parent}, which does not come before it`);
    const values = [...joint.restTranslation, ...joint.restRotation, ...joint.restScale];
    if (!values.every(Number.isFinite)) problems.push(`joint "${joint.name}" has a rest value that is not a number`);
    const len = Math.hypot(...joint.restRotation);
    if (Math.abs(len - 1) > 1e-6) problems.push(`joint "${joint.name}" has a rest rotation of length ${len}, not 1`);
  });
  return problems;
}

/** The world transform of every joint, in the skeleton's order, with `pose` applied over the rest. Scale is carried
 * per axis without shear — a parent scaled unevenly and rotated child is not represented, as in game runtimes. */
export function forwardKinematics(skeleton: Skeleton, pose: Pose): Transform[] {
  const world: Transform[] = [];
  for (const joint of skeleton.joints) {
    const local = pose.rotations[joint.name] ?? joint.restRotation;
    const parent = world[joint.parent];
    if (!parent) {
      world.push({ translation: joint.restTranslation, rotation: local, scale: joint.restScale });
      continue;
    }
    const scaled: Vec3 = [
      joint.restTranslation[0] * parent.scale[0],
      joint.restTranslation[1] * parent.scale[1],
      joint.restTranslation[2] * parent.scale[2],
    ];
    const offset = quatRotate(parent.rotation, scaled);
    world.push({
      translation: [
        parent.translation[0] + offset[0],
        parent.translation[1] + offset[1],
        parent.translation[2] + offset[2],
      ],
      rotation: quatNormalize(quatMul(parent.rotation, local)) ?? local,
      scale: [
        parent.scale[0] * joint.restScale[0],
        parent.scale[1] * joint.restScale[1],
        parent.scale[2] * joint.restScale[2],
      ],
    });
  }
  return world;
}
