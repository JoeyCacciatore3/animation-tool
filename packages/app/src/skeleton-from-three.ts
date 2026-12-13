// A loaded model's bones as the core's skeleton, and the core's pose put back onto the bones. Every Bone in the scene
// counts, skinned or not, in the scene's own depth-first order — so a parent always comes before its children, as the
// core requires — each with the nearest Bone above it as its parent. The rest transform is each bone's TRS as the
// file sets it (glTF's node transforms).
import { skeletonProblems, type Joint, type Project, type Skeleton } from "@anim/core";
import type { Bone, Object3D } from "three";

export type BoundSkeleton = { readonly skeleton: Skeleton; readonly bones: ReadonlyMap<string, Bone> };

function isBone(object: Object3D): object is Bone {
  return "isBone" in object && object.isBone === true;
}

export function skeletonFromScene(root: Object3D): BoundSkeleton {
  const joints: Joint[] = [];
  const bones = new Map<string, Bone>();
  const index = new Map<Bone, number>();
  root.traverse((object) => {
    if (!isBone(object)) return;
    let above = object.parent;
    while (above && !isBone(above)) above = above.parent;
    const { position: p, quaternion: q, scale: s } = object;
    index.set(object, joints.length);
    bones.set(object.name, object);
    joints.push({
      name: object.name,
      parent: above ? (index.get(above) ?? -1) : -1,
      restTranslation: [p.x, p.y, p.z],
      restRotation: [q.x, q.y, q.z, q.w],
      restScale: [s.x, s.y, s.z],
    });
  });
  const skeleton: Skeleton = { joints };
  const problems = skeletonProblems(skeleton);
  if (joints.length === 0) problems.unshift("the model has no bones");
  if (problems.length > 0) throw new Error(problems.join("; "));
  return { skeleton, bones };
}

/** Sets every bone the project's skeleton names to its pose rotation, or its rest rotation where the pose has none. */
export function applyPose(bound: BoundSkeleton, project: Project): void {
  for (const joint of project.skeleton?.joints ?? []) {
    const bone = bound.bones.get(joint.name);
    if (!bone) continue;
    const [x, y, z, w] = project.pose.rotations[joint.name] ?? joint.restRotation;
    bone.quaternion.set(x, y, z, w);
  }
}
