import { describe, expect, it } from "vitest";
import { softLimit, solveTwoBone } from "./ik.ts";
import { quatRotate, type Vec3 } from "./rotation.ts";

const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// A leg bent 30° at the knee: hip at 1 m, thigh 0.45, shin 0.4, the knee forward (+Z), hinge across (X).
const a: Vec3 = [0, 1, 0];
const b: Vec3 = [0, 1 - 0.45 * Math.cos(Math.PI / 12), 0.45 * Math.sin(Math.PI / 12)];
const c: Vec3 = [0, b[1] - 0.4 * Math.cos(Math.PI / 12), b[2] - 0.4 * Math.sin(Math.PI / 12)];

describe("solveTwoBone", () => {
  it("puts the end on a reachable target, bones keeping their lengths", () => {
    const target: Vec3 = [0.05, 0.25, 0.1];
    const { midTurn, rootTurn, end } = solveTwoBone(a, b, c, [1, 0, 0], target, 0.005);
    expect(dist(end, target)).toBeLessThan(1e-9);
    const knee = quatRotate(rootTurn, [b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    const shin = quatRotate(rootTurn, quatRotate(midTurn, [c[0] - b[0], c[1] - b[1], c[2] - b[2]]));
    expect(Math.hypot(...knee)).toBeCloseTo(0.45, 12);
    expect(Math.hypot(...shin)).toBeCloseTo(0.4, 12);
  });

  it("changes nothing when the end is already on the target", () => {
    const { midTurn, rootTurn } = solveTwoBone(a, b, c, [1, 0, 0], c, 0.005);
    expect(Math.abs(midTurn[3])).toBeCloseTo(1, 12);
    expect(Math.abs(rootTurn[3])).toBeCloseTo(1, 12);
  });

  it("bends by the smaller of the two turns that reach — the knee stays on its own side", () => {
    const { end, midTurn } = solveTwoBone(a, b, c, [1, 0, 0], [0, 0.3, c[2]], 0.005);
    expect(dist(end, [0, 0.3, c[2]])).toBeLessThan(1e-9);
    // Bending further folds the knee forward the way it already bends: the turn is about +X, under a half turn.
    expect(midTurn[0]).toBeGreaterThan(0);
    expect(Math.abs(midTurn[3])).toBeGreaterThan(Math.cos(Math.PI / 4));
  });

  it("eases toward full stretch instead of stopping hard, and never passes it", () => {
    const far = solveTwoBone(a, b, c, [1, 0, 0], [0, -1, 0], 0.005).end;
    expect(dist(far, a)).toBeLessThanOrEqual(0.85 + 1e-12);
    expect(dist(far, a)).toBeGreaterThan(0.85 - 1e-6);
    const near = solveTwoBone(a, b, c, [1, 0, 0], [0, 1 - 0.848, 0], 0.005).end;
    expect(dist(near, a)).toBeLessThan(0.848); // inside the easing band: held short of the target
  });

  it("never pulls in a chain already straighter than where the easing starts", () => {
    const straight: [Vec3, Vec3, Vec3] = [a, [0, 0.55, 0], [0, 0.15, 0]];
    const { end } = solveTwoBone(...straight, [1, 0, 0], straight[2], 0.005);
    expect(dist(end, straight[2])).toBeLessThan(1e-12);
  });
});

describe("softLimit", () => {
  it("passes values below the easing band and is continuous in value and slope at its start", () => {
    expect(softLimit(0.5, 1, 0.1)).toBe(0.5);
    expect(softLimit(0.9, 1, 0.1)).toBeCloseTo(0.9, 12);
    const h = 1e-6;
    expect((softLimit(0.9 + h, 1, 0.1) - softLimit(0.9, 1, 0.1)) / h).toBeCloseTo(1, 4);
    expect(softLimit(1.05, 1, 0.1)).toBeLessThan(1);
    expect(softLimit(5, 1, 0)).toBe(1);
  });
});
