import { describe, expect, it } from "vitest";
import { sampleRotation, sampleTranslation, type Clip, type Key } from "./clip.ts";
import { angleBetween, quatExp, type Quat, type Vec3 } from "./rotation.ts";

const about = (axis: Vec3, degrees: number): Quat => {
  const half = (degrees * Math.PI) / 360;
  return quatExp([axis[0] * half, axis[1] * half, axis[2] * half]);
};
const deg = (q: Quat, from: Quat) => (angleBetween(from, q) * 180) / Math.PI;
const clip = (frames: number, loop: boolean): Clip => ({ frames, loop, tracks: {}, layers: [] });
const Z: Vec3 = [0, 0, 1];
const REST: Quat = [0, 0, 0, 1];

describe("rotation keys", () => {
  const keys: Key<Quat>[] = [
    { frame: 0, value: REST },
    { frame: 10, value: about(Z, 40) },
    { frame: 20, value: about(Z, 90) },
    { frame: 40, value: about(Z, 90) }, // held: a stop
  ];
  const c = clip(40, false);
  const speed = (a: number, b: number) => deg(sampleRotation(keys, c, b), sampleRotation(keys, c, a)) / (b - a);

  it("passes through every key exactly", () => {
    for (const k of keys) expect(angleBetween(sampleRotation(keys, c, k.frame), k.value)).toBeLessThan(1e-9);
  });

  it("never overshoots a held key (the monotone clamp)", () => {
    for (let t = 0; t <= 40; t += 0.25) expect(deg(sampleRotation(keys, c, t), REST)).toBeLessThanOrEqual(90 + 1e-6);
  });

  it("moves smoothly through a key: the same speed leaving as arriving", () => {
    const e = 1e-4;
    expect(speed(10 - e, 10)).toBeCloseTo(speed(10, 10 + e), 3);
  });

  it("is still at the ends of a clip that doesn't loop, and holds past them", () => {
    expect(deg(sampleRotation(keys, c, 0.01), REST)).toBeLessThan(0.01);
    expect(angleBetween(sampleRotation(keys, c, 55), about(Z, 90))).toBeLessThan(1e-9);
  });

  it("is stable at no rotation and treats q and −q as one rotation", () => {
    const flipped: Key<Quat>[] = [
      { frame: 0, value: REST },
      { frame: 10, value: [-0, -0, -0, -1] },
    ];
    for (let t = 0; t <= 10; t++) {
      const q = sampleRotation(flipped, c, t);
      expect(q.every(Number.isFinite)).toBe(true);
      expect(deg(q, REST)).toBeLessThan(1e-6);
    }
  });

  it("takes the short way round between keys more than half a turn apart as stored", () => {
    const k: Key<Quat>[] = [
      { frame: 0, value: about(Z, 170) },
      { frame: 10, value: about(Z, -170) }, // 20° apart the short way
    ];
    expect(deg(sampleRotation(k, c, 5), about(Z, 170))).toBeCloseTo(10, 6);
  });
});

describe("a looping clip", () => {
  const c = clip(60, true);
  const keys: Key<Quat>[] = [
    { frame: 0, value: REST },
    { frame: 30, value: about(Z, 60) },
  ];

  it("leads from the last key back into the first, with no jump at the seam", () => {
    const before = sampleRotation(keys, c, 60 - 1e-6);
    expect(angleBetween(before, sampleRotation(keys, c, 0))).toBeLessThan(1e-6);
    expect(deg(sampleRotation(keys, c, 45), REST)).toBeCloseTo(30, 6); // halfway back, symmetric
  });

  it("moves through the seam at the same speed it arrives", () => {
    const e = 1e-4;
    const leave = deg(sampleRotation(keys, c, e), sampleRotation(keys, c, 0));
    const arrive = deg(sampleRotation(keys, c, 60), sampleRotation(keys, c, 60 - e));
    expect(leave).toBeCloseTo(arrive, 6);
  });

  it("repeats: frame t and t + length are the same pose", () => {
    for (const t of [7, 23.5, 51])
      expect(angleBetween(sampleRotation(keys, c, t), sampleRotation(keys, c, t + 60))).toBeLessThan(1e-9);
  });
});

describe("translation keys", () => {
  const c = clip(30, false);
  const keys: Key<Vec3>[] = [
    { frame: 0, value: [0, 1, 0] },
    { frame: 10, value: [0, 0.9, 0.2] },
    { frame: 20, value: [0, 1, 0.4] },
    { frame: 30, value: [0, 1, 0.4] },
  ];

  it("passes through the keys and stays between held values", () => {
    for (const k of keys) expect(sampleTranslation(keys, c, k.frame)).toEqual(k.value);
    for (let t = 20; t <= 30; t += 0.5) expect(sampleTranslation(keys, c, t)[2]).toBeLessThanOrEqual(0.4 + 1e-12);
  });

  it("dips no lower than its lowest key (no overshoot in a bob)", () => {
    for (let t = 0; t <= 20; t += 0.25) expect(sampleTranslation(keys, c, t)[1]).toBeGreaterThanOrEqual(0.9 - 1e-12);
  });
});
