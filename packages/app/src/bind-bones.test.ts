import { IDENTITY, newProject, type Joint, type Project, type Skeleton } from "@anim/core";
import { Bone, Group, Mesh, type Object3D } from "three";
import { describe, expect, it } from "vitest";
import { applyPose, bindSkeleton } from "./bind-bones.ts";

function joint(name: string, node: number, parent: number): Joint {
  return {
    name,
    node,
    parent,
    between: IDENTITY,
    restTranslation: [0, 0, 0],
    restRotation: [0, 0, 0, 1],
    restScale: [1, 1, 1],
  };
}

/** The file's skeleton: real names with dots, as core reads them. */
const skeleton: Skeleton = { joints: [joint("hips", 1, -1), joint("thigh.L", 3, 0)] };

/** A scene as three.js's loader builds one from that file: names stripped of dots, each object's node recorded. */
function loaded(): { scene: Group; nodeOf: Map<Object3D, { nodes?: number }> } {
  const scene = new Group();
  const hips = new Bone();
  hips.name = "hips";
  const holder = new Group();
  const thigh = new Bone();
  thigh.name = "thighL";
  scene.add(hips, new Mesh());
  hips.add(holder);
  holder.add(thigh);
  const nodeOf = new Map<Object3D, { nodes?: number }>([
    [hips, { nodes: 1 }],
    [holder, { nodes: 2 }],
    [thigh, { nodes: 3 }],
  ]);
  return { scene, nodeOf };
}

describe("bindSkeleton", () => {
  it("finds each joint's bone by its node, whatever three.js named it", () => {
    const { scene, nodeOf } = loaded();
    const bound = bindSkeleton(skeleton, scene, nodeOf);
    expect(bound.bones.get("thigh.L")?.name).toBe("thighL");
    expect(bound.bones.get("hips")?.name).toBe("hips");
  });

  it("refuses, naming it, a joint whose node the scene has no bone for", () => {
    const { scene, nodeOf } = loaded();
    const more: Skeleton = { joints: [...skeleton.joints, joint("tail", 7, 0)] };
    expect(() => bindSkeleton(more, scene, nodeOf)).toThrow(/no bone for tail \(node 7\)/);
  });

  it("puts the pose on the bones, and rest where the pose names none", () => {
    const { scene, nodeOf } = loaded();
    const bound = bindSkeleton(skeleton, scene, nodeOf);
    const posed: Project = {
      ...newProject(),
      model: "x.glb",
      skeleton,
      pose: { rotations: { "thigh.L": [0, 0, Math.SQRT1_2, Math.SQRT1_2] }, translations: { hips: [0, 0.9, 0.3] } },
    };
    bound.bones.get("hips")?.quaternion.set(1, 0, 0, 0);
    bound.bones.get("thigh.L")?.position.set(5, 5, 5);
    applyPose(bound, posed);
    expect(bound.bones.get("thigh.L")?.quaternion.toArray()).toEqual([0, 0, Math.SQRT1_2, Math.SQRT1_2]);
    expect(bound.bones.get("hips")?.quaternion.toArray()).toEqual([0, 0, 0, 1]);
    expect(bound.bones.get("hips")?.position.toArray()).toEqual([0, 0.9, 0.3]);
    const thigh = skeleton.joints.find((j) => j.name === "thigh.L")?.restTranslation;
    expect(bound.bones.get("thigh.L")?.position.toArray()).toEqual(thigh ? [...thigh] : null);
  });
});
