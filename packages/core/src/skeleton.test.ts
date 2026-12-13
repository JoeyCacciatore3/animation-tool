import { describe, expect, it } from "vitest";
import { forwardKinematics, skeletonProblems, type Skeleton } from "./skeleton.ts";

const QUARTER_Z = [0, 0, Math.SQRT1_2, Math.SQRT1_2] as const;
const NONE = [0, 0, 0, 1] as const;
const ONE = [1, 1, 1] as const;

/** A hip, a thigh hanging 1 m below it, a shin 1 m below that. */
const leg: Skeleton = {
  joints: [
    { name: "hip", parent: -1, restTranslation: [0, 2, 0], restRotation: NONE, restScale: ONE },
    { name: "thigh", parent: 0, restTranslation: [0, -1, 0], restRotation: NONE, restScale: ONE },
    { name: "shin", parent: 1, restTranslation: [0, -1, 0], restRotation: NONE, restScale: ONE },
  ],
};

describe("forwardKinematics", () => {
  it("places joints at rest by their offsets", () => {
    const world = forwardKinematics(leg, { rotations: {} });
    expect(world.map((t) => t.translation)).toEqual([
      [0, 2, 0],
      [0, 1, 0],
      [0, 0, 0],
    ]);
  });

  it("swings the children of a rotated joint around it", () => {
    // A quarter turn about Z at the hip sends "down" (−Y) to +X.
    const world = forwardKinematics(leg, { rotations: { hip: QUARTER_Z } });
    const shin = world[2]?.translation ?? [Number.NaN, Number.NaN, Number.NaN];
    expect(shin[0]).toBeCloseTo(2, 12);
    expect(shin[1]).toBeCloseTo(2, 12);
    expect(shin[2]).toBeCloseTo(0, 12);
  });

  it("carries a parent's scale into its children's offsets", () => {
    const scaled: Skeleton = {
      joints: [
        { name: "root", parent: -1, restTranslation: [0, 0, 0], restRotation: NONE, restScale: [2, 2, 2] },
        { name: "tip", parent: 0, restTranslation: [0, 1, 0], restRotation: NONE, restScale: ONE },
      ],
    };
    expect(forwardKinematics(scaled, { rotations: {} })[1]?.translation).toEqual([0, 2, 0]);
  });
});

describe("skeletonProblems", () => {
  it("finds nothing wrong with a good skeleton", () => {
    expect(skeletonProblems(leg)).toEqual([]);
  });

  it("names a parent that comes after its child, a repeated name and a rotation that isn't unit", () => {
    const bad: Skeleton = {
      joints: [
        { name: "a", parent: 1, restTranslation: [0, 0, 0], restRotation: NONE, restScale: ONE },
        { name: "a", parent: 0, restTranslation: [0, 0, 0], restRotation: [0, 0, 0, 2], restScale: ONE },
      ],
    };
    const problems = skeletonProblems(bad);
    expect(problems.some((p) => p.includes("does not come before it"))).toBe(true);
    expect(problems.some((p) => p.includes("used twice"))).toBe(true);
    expect(problems.some((p) => p.includes("length 2"))).toBe(true);
  });
});
