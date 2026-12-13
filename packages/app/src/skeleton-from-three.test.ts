import { newProject, type Project } from "@anim/core";
import { Bone, Group, Mesh } from "three";
import { describe, expect, it } from "vitest";
import { applyPose, skeletonFromScene } from "./skeleton-from-three.ts";

/** A scene as a glTF loads one: a group, a hip bone, a non-bone node between, then two leg bones. */
function scene(): Group {
  const root = new Group();
  const hips = new Bone();
  hips.name = "hips";
  hips.position.set(0, 1, 0);
  const holder = new Group(); // e.g. a node the exporter put between bones
  const thigh = new Bone();
  thigh.name = "thigh";
  thigh.position.set(0.1, -0.1, 0);
  const shin = new Bone();
  shin.name = "shin";
  shin.position.set(0, -0.45, 0);
  root.add(hips, new Mesh());
  hips.add(holder);
  holder.add(thigh);
  thigh.add(shin);
  return root;
}

describe("skeletonFromScene", () => {
  it("reads bones parent first, skipping nodes that aren't bones", () => {
    const { skeleton } = skeletonFromScene(scene());
    expect(skeleton.joints.map((j) => [j.name, j.parent])).toEqual([
      ["hips", -1],
      ["thigh", 0],
      ["shin", 1],
    ]);
    expect(skeleton.joints[2]?.restTranslation).toEqual([0, -0.45, 0]);
  });

  it("refuses a model with no bones", () => {
    expect(() => skeletonFromScene(new Group())).toThrow(/no bones/);
  });

  it("puts the pose on the bones, and rest where the pose names none", () => {
    const root = scene();
    const bound = skeletonFromScene(root);
    const posed: Project = {
      ...newProject(),
      model: "x.glb",
      skeleton: bound.skeleton,
      pose: { rotations: { thigh: [0, 0, Math.SQRT1_2, Math.SQRT1_2] } },
    };
    bound.bones.get("shin")?.quaternion.set(1, 0, 0, 0);
    applyPose(bound, posed);
    expect(bound.bones.get("thigh")?.quaternion.toArray()).toEqual([0, 0, Math.SQRT1_2, Math.SQRT1_2]);
    expect(bound.bones.get("shin")?.quaternion.toArray()).toEqual([0, 0, 0, 1]);
  });
});
