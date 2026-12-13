import { describe, expect, it } from "vitest";
import { forwardKinematics, IDENTITY, skeletonProblems, type Joint, type Skeleton } from "./skeleton.ts";

const QUARTER_Z = [0, 0, Math.SQRT1_2, Math.SQRT1_2] as const;
const NONE = [0, 0, 0, 1] as const;
const ONE = [1, 1, 1] as const;

function joint(name: string, node: number, parent: number, restTranslation: Joint["restTranslation"]): Joint {
  return { name, node, parent, between: IDENTITY, restTranslation, restRotation: NONE, restScale: ONE };
}

/** A hip, a thigh hanging 1 m below it, a shin 1 m below that. */
const leg: Skeleton = {
  joints: [joint("hip", 0, -1, [0, 2, 0]), joint("thigh", 1, 0, [0, -1, 0]), joint("shin", 2, 1, [0, -1, 0])],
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
      joints: [{ ...joint("root", 0, -1, [0, 0, 0]), restScale: [2, 2, 2] }, joint("tip", 1, 0, [0, 1, 0])],
    };
    expect(forwardKinematics(scaled, { rotations: {} })[1]?.translation).toEqual([0, 2, 0]);
  });

  it("goes through the nodes between a joint and its parent, and above a root", () => {
    // Above the hip, a node turned a quarter about Z and scaled to half; between thigh and shin, a node 1 m along X.
    const between: Skeleton = {
      joints: [
        {
          ...joint("hip", 0, -1, [0, 2, 0]),
          between: { translation: [0, 0, 0], rotation: QUARTER_Z, scale: [0.5, 0.5, 0.5] },
        },
        joint("thigh", 1, 0, [0, -1, 0]),
        { ...joint("shin", 3, 1, [0, -1, 0]), between: { ...IDENTITY, translation: [1, 0, 0] } },
      ],
    };
    const world = forwardKinematics(between, { rotations: {} });
    // In the turned, halved frame: hip (0, 2) → (−1, 0); thigh (0, 1) → (−0.5, 0); shin (1, 0) → (0, 0.5).
    const expected = [
      [-1, 0, 0],
      [-0.5, 0, 0],
      [0, 0.5, 0],
    ];
    expected.forEach((point, j) => point.forEach((v, axis) => expect(world[j]?.translation[axis]).toBeCloseTo(v, 12)));
  });
});

describe("skeletonProblems", () => {
  it("finds nothing wrong with a good skeleton", () => {
    expect(skeletonProblems(leg)).toEqual([]);
  });

  it("names a parent after its child, a repeated name or node, and a rotation that isn't unit", () => {
    const bad: Skeleton = {
      joints: [
        joint("a", 4, 1, [0, 0, 0]),
        { ...joint("a", 4, 0, [0, 0, 0]), restRotation: [0, 0, 0, 2] },
        { ...joint("b", 5, 0, [0, 0, 0]), between: { ...IDENTITY, rotation: [0, 0, 0, 3] } },
      ],
    };
    const problems = skeletonProblems(bad);
    expect(problems.some((p) => p.includes("does not come before it"))).toBe(true);
    expect(problems.some((p) => p.includes("used twice"))).toBe(true);
    expect(problems.some((p) => p.includes("node 4 is used by two joints"))).toBe(true);
    expect(problems.some((p) => p.includes("rest rotation of length 2"))).toBe(true);
    expect(problems.some((p) => p.includes("rotation above it of length 3"))).toBe(true);
  });
});
