import { describe, expect, it } from "vitest";
import { angleBetween, quatFromTo, quatRotate, type Quat, type Vec3 } from "./rotation.ts";
import { SPRING_DEFAULTS, SpringChain, type ChainRoot, type WorldCollider } from "./spring.ts";

const REST: Quat = [0, 0, 0, 1];
/** Three joints hanging straight down, 10 cm each. */
const CHAIN = [0, 1, 2].map(() => ({ restRotation: REST, tailOffset: [0, -0.1, 0] as Vec3 }));
const ROOT: ChainRoot = { position: [0, 1.6, 0], parentRotation: REST };
/** A quarter turn about Z: the chain's parent swings it sideways. */
const TURNED: ChainRoot = { position: [0, 1.6, 0], parentRotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] };

function maxAngleFromRest(rotations: readonly Quat[]): number {
  return Math.max(...rotations.map((q) => angleBetween(REST, q)));
}

describe("the shortest rotation between two directions", () => {
  it("turns `from` onto `to`, including opposite directions", () => {
    const cases: [Vec3, Vec3][] = [
      [
        [0, -1, 0],
        [1, 0, 0],
      ],
      [
        [0, 0, 1],
        [0, 0, 1],
      ],
      [
        [1, 0, 0],
        [-1, 0, 0],
      ],
      [
        [0, 1, 0],
        [0, -1, 0],
      ],
    ];
    for (const [from, to] of cases) {
      const turned = quatRotate(quatFromTo(from, to), from);
      expect(turned.map((v, i) => Math.abs(v - (to[i] ?? Number.NaN))).every((d) => d < 1e-12)).toBe(true);
    }
  });
});

describe("a spring chain", () => {
  it("stays at rest when nothing moves it", () => {
    const chain = new SpringChain(CHAIN, SPRING_DEFAULTS);
    chain.reset(ROOT);
    expect(maxAngleFromRest(chain.advance(2, ROOT, []))).toBeLessThan(1e-9);
  });

  it("swings when its parent turns, then settles back to rest in the parent's frame", () => {
    const chain = new SpringChain(CHAIN, SPRING_DEFAULTS);
    chain.reset(ROOT);
    const swinging = chain.advance(1 / 60, TURNED, []);
    expect(maxAngleFromRest(swinging)).toBeGreaterThan(0.5); // left behind by inertia, about a quarter turn
    let settled = swinging;
    for (let frame = 0; frame < 600; frame += 1) settled = chain.advance(1 / 60, TURNED, []);
    expect(maxAngleFromRest(settled)).toBeLessThan(1e-3);
  });

  it("gives the same result for the same time, however the frames fall", () => {
    const even = new SpringChain(CHAIN, SPRING_DEFAULTS);
    const uneven = new SpringChain(CHAIN, SPRING_DEFAULTS);
    even.reset(ROOT);
    uneven.reset(ROOT);
    let a: Quat[] = [];
    for (let f = 0; f < 60; f += 1) a = even.advance(1 / 60, TURNED, []);
    let b: Quat[] = [];
    // One second in frames of every length up to the clamp.
    for (const s of [0.1, 1 / 30, 0.2, 0.05, 0.25, 1 / 60, 0.25, 0.1]) b = uneven.advance(s, TURNED, []);
    expect(b).toEqual(a);
  });

  it("is pushed out of a collider and stays at its bone length", () => {
    const params = { ...SPRING_DEFAULTS, hitRadius: 0.01 };
    const chain = new SpringChain(CHAIN.slice(0, 1), params);
    chain.reset(ROOT);
    // A ball whose surface the hanging tail sits 2 cm inside of.
    const ball: WorldCollider = { sphere: { centre: [0.05, 1.5, 0], radius: 0.05 } };
    const [rotation] = chain.advance(1, ROOT, [ball]);
    const tail = quatRotate(rotation ?? REST, [0, -0.1, 0]);
    const tip: Vec3 = [tail[0], 1.6 + tail[1], tail[2]];
    // One push then the length correction left the tail 0.0115 mm in here (the reference algorithm); the repeated
    // rounds take it out to float precision.
    expect(Math.hypot(tip[0] - 0.05, tip[1] - 1.5, tip[2])).toBeGreaterThan(0.06 - 1e-9);
    expect(Math.hypot(tail[0], tail[1], tail[2])).toBeCloseTo(0.1, 12);
  });

  it("cuts a stalled frame to the longest it steps through", () => {
    const stalled = new SpringChain(CHAIN, SPRING_DEFAULTS);
    const clamped = new SpringChain(CHAIN, SPRING_DEFAULTS);
    stalled.reset(ROOT);
    clamped.reset(ROOT);
    expect(stalled.advance(10, TURNED, [])).toEqual(clamped.advance(0.25, TURNED, []));
  });
});
