// The skeleton read from the model file (core's `skeletonFromGltf`) tied to the bones three.js built from the same
// file, by node index — three.js's loader records each object's node in `parser.associations` and may rename it, so
// names can't be matched. Then the core's pose is put onto those bones.
import type { Project, Skeleton } from "@anim/core";
import type { Bone, Object3D } from "three";

export type BoundSkeleton = { readonly skeleton: Skeleton; readonly bones: ReadonlyMap<string, Bone> };

/** What the loader recorded for an object: the glTF node it came from. */
type NodeOf = { get(object: Object3D): { nodes?: number } | undefined };

function isBone(object: Object3D): object is Bone {
  return "isBone" in object && object.isBone === true;
}

/** Each joint of `skeleton` with the bone made from its node in `scene`; throws naming any joint that has none. */
export function bindSkeleton(skeleton: Skeleton, scene: Object3D, nodeOf: NodeOf): BoundSkeleton {
  const byNode = new Map<number, Bone>();
  scene.traverse((object) => {
    const node = nodeOf.get(object)?.nodes;
    if (isBone(object) && node !== undefined) byNode.set(node, object);
  });
  const bones = new Map<string, Bone>();
  const missing: string[] = [];
  for (const joint of skeleton.joints) {
    const bone = byNode.get(joint.node);
    if (bone) bones.set(joint.name, bone);
    else missing.push(`${joint.name} (node ${joint.node})`);
  }
  if (missing.length > 0) throw new Error(`the loaded scene has no bone for ${missing.join(", ")}`);
  return { skeleton, bones };
}

/** Sets every bone the project's skeleton names to its pose rotation and position, or rest where the pose has none. */
export function applyPose(bound: BoundSkeleton, project: Project): void {
  for (const joint of project.skeleton?.joints ?? []) {
    const bone = bound.bones.get(joint.name);
    if (!bone) continue;
    const [x, y, z, w] = project.pose.rotations[joint.name] ?? joint.restRotation;
    bone.quaternion.set(x, y, z, w);
    const [tx, ty, tz] = project.pose.translations[joint.name] ?? joint.restTranslation;
    bone.position.set(tx, ty, tz);
  }
}
