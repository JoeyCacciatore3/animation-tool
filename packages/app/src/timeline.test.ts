import { newProject, type Project } from "@anim/core";
import { describe, expect, it } from "vitest";
import { previewPose } from "./timeline.ts";

const rest = { between: { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } } as const;
const base: Project = {
  ...newProject(),
  model: "x.glb",
  skeleton: {
    joints: [
      {
        name: "hips",
        node: 0,
        parent: -1,
        restTranslation: [0, 1, 0],
        restRotation: [0, 0, 0, 1],
        restScale: [1, 1, 1],
        ...rest,
      },
      {
        name: "spine",
        node: 1,
        parent: 0,
        restTranslation: [0, 0.2, 0],
        restRotation: [0, 0, 0, 1],
        restScale: [1, 1, 1],
        ...rest,
      },
    ],
  },
  pose: { rotations: { spine: [0, 0, 1, 0] }, translations: {} },
  clip: {
    frames: 10,
    loop: false,
    tracks: {
      hips: {
        translation: [
          { frame: 0, value: [0, 1, 0] },
          { frame: 10, value: [0, 1, 1] },
        ],
      },
    },
    layers: [],
  },
  frame: 0,
};

describe("previewPose", () => {
  it("shows the clip sampled between frames for tracked joints, and the pose for the rest, changing nothing", () => {
    const shown = previewPose(base, 5);
    expect(shown.pose.translations["hips"]?.[2]).toBeCloseTo(0.5, 9); // symmetric ease: halfway at the middle
    expect(shown.pose.rotations["spine"]).toEqual([0, 0, 1, 0]); // unkeyed: the pose as it is
    expect(base.pose.translations).toEqual({});
  });

  it("is the project itself when there is no clip", () => {
    const none = { ...base, clip: null };
    expect(previewPose(none, 3)).toBe(none);
  });
});
