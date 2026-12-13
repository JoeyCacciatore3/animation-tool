import { describe, expect, it } from "vitest";
import {
  angleBetween,
  fromScaledAngleAxis,
  quatAbs,
  quatExp,
  quatLog,
  quatMul,
  toScaledAngleAxis,
  type Quat,
} from "./rotation.ts";

/** A seeded generator, so a failing case can be run again exactly. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function randomUnitQuat(rand: () => number): Quat {
  const q = [rand() - 0.5, rand() - 0.5, rand() - 0.5, rand() - 0.5] as const;
  const n = Math.hypot(...q);
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

function expectQuatClose(a: Quat, b: Quat, digits = 12): void {
  a.forEach((value, i) => expect(value).toBeCloseTo(b[i] ?? Number.NaN, digits));
}

describe("rotation log and exp", () => {
  it("exp undoes log for any rotation", () => {
    const rand = lcg(7);
    for (let i = 0; i < 1000; i += 1) {
      const q = quatAbs(randomUnitQuat(rand));
      expectQuatClose(quatExp(quatLog(q)), q);
    }
  });

  it("gives a quarter turn about Y as a scaled angle-axis of π/2", () => {
    const q: Quat = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
    const v = toScaledAngleAxis(q);
    expect(v[0]).toBeCloseTo(0, 12);
    expect(v[1]).toBeCloseTo(Math.PI / 2, 12);
    expect(v[2]).toBeCloseTo(0, 12);
    expectQuatClose(fromScaledAngleAxis(v), q);
  });

  it("stays finite and exact at and near no rotation", () => {
    for (const angle of [0, 1e-12, 1e-9, 1e-6]) {
      const v = toScaledAngleAxis(fromScaledAngleAxis([angle, 0, 0]));
      expect(Number.isFinite(v[0])).toBe(true);
      expect(v[0]).toBeCloseTo(angle, 12);
    }
  });

  it("measures the turn between two rotations, not from no rotation", () => {
    const rand = lcg(11);
    for (let i = 0; i < 200; i += 1) {
      const rest = randomUnitQuat(rand);
      const angle = rand() * Math.PI;
      const turned = quatMul(rest, fromScaledAngleAxis([0, angle, 0]));
      expect(angleBetween(rest, turned)).toBeCloseTo(angle, 9);
      expect(angleBetween(rest, rest)).toBeCloseTo(0, 12);
      // −q is the same rotation: still the shorter way.
      const negated: Quat = [-turned[0], -turned[1], -turned[2], -turned[3]];
      expect(angleBetween(rest, negated)).toBeCloseTo(angle, 9);
    }
  });

  it("reads q and −q as the same rotation", () => {
    const q: Quat = [0.1, -0.2, 0.3, -0.927];
    const neg: Quat = [-0.1, 0.2, -0.3, 0.927];
    expect(toScaledAngleAxis(q)).toEqual(toScaledAngleAxis(neg));
  });
});
