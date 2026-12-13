import { describe, expect, it } from "vitest";
import type { GltfAnimation } from "./gltf.ts";
import { retargetClip } from "./retarget.ts";
import { angleBetween, quatExp, type Quat, type Vec3 } from "./rotation.ts";
import { forwardKinematics, IDENTITY, type Skeleton } from "./skeleton.ts";
import { sampleClip } from "./clip.ts";

const about = (axis: Vec3, deg: number): Quat => {
  const h = (deg * Math.PI) / 360;
  return quatExp([axis[0] * h, axis[1] * h, axis[2] * h]);
};
const joint = (name: string, node: number, parent: number, t: Vec3, r: Quat = [0, 0, 0, 1]) => ({
  name,
  node,
  parent,
  between: IDENTITY,
  restTranslation: t,
  restRotation: r,
  restScale: [1, 1, 1] as Vec3,
});
// Source: arm straight out sideways at rest (T-pose), bones along their local +Y, a turned root (Z-up export).
const source: Skeleton = {
  joints: [
    joint("root", 0, -1, [0, 0, 0], about([1, 0, 0], -90)),
    joint("pelvis", 1, 0, [0, 0, 1], about([1, 0, 0], 90)),
    joint("upperarm_l", 2, 1, [0.2, 0.5, 0], about([0, 0, 1], -90)),
    joint("hand_l", 3, 2, [0, 0.3, 0]),
  ],
};
// Ours: the arm hangs 50° below horizontal at rest (A-pose), bones along local +X, a different hip height.
const target: Skeleton = {
  joints: [
    joint("root", 10, -1, [0, 0, 0]),
    joint("pelvis", 11, 0, [0, 0.9, 0]),
    joint("upperarm_l", 12, 1, [0.18, 0.45, 0], about([0, 0, 1], -50)),
    joint("Hand_L", 13, 2, [0.28, 0, 0]),
  ],
};
const raise = (deg: number) => about([0, 0, 1], -90 + deg); // the source arm lifted by `deg` from horizontal
const animation: GltfAnimation = {
  name: "Wave_Loop",
  channels: [
    { node: 2, path: "rotation", interpolation: "LINEAR", times: [0, 0.5, 1], values: [raise(0), raise(60), raise(0)] },
    {
      node: 1,
      path: "translation",
      interpolation: "LINEAR",
      times: [0, 0.5, 1],
      values: [
        [0, 0, 1],
        [0, 0, 1.1],
        [0, 0, 1],
      ],
    }, // up 10 cm in the world (the root is turned)
  ],
};
const dir = (world: ReturnType<typeof forwardKinematics>, a: number, b: number): Vec3 => {
  const p = world[a]?.translation ?? [0, 0, 0];
  const q = world[b]?.translation ?? [0, 0, 0];
  const d: Vec3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const n = Math.hypot(...d);
  return [d[0] / n, d[1] / n, d[2] / n];
};

describe("retargetClip", () => {
  const { clip, report } = retargetClip(source, animation, target, { loop: true });

  it("matches joints by name, any case, and keys them on the 60 Hz clock", () => {
    expect(report.mapped).toBe(4);
    expect(report.unmatchedTarget).toEqual([]);
    expect(clip.frames).toBe(60);
    expect(clip.tracks["upperarm_l"]?.rotation?.map((k) => k.frame)).toEqual([0, 30]); // a loop's end is its start
  });

  it("points our arm where the source's points, despite a T-pose against an A-pose and different local axes", () => {
    expect(report.worstBoneDegrees).toBeLessThan(1e-4);
    const world = forwardKinematics(target, sampleClip(clip, 30));
    const src = forwardKinematics(source, { rotations: { upperarm_l: raise(60) } });
    const ours = dir(world, 2, 3);
    const theirs = dir(src, 2, 3);
    expect(Math.hypot(ours[0] - theirs[0], ours[1] - theirs[1], ours[2] - theirs[2])).toBeLessThan(1e-9);
    // At the source's rest our arm is straight out too (a T-pose), not left hanging at its A-pose.
    expect(dir(forwardKinematics(target, sampleClip(clip, 0)), 2, 3)[1]).toBeCloseTo(0, 9);
  });

  it("moves the hips by the source's travel scaled to our hip height", () => {
    expect(report.hipScale).toBeCloseTo(0.9, 9);
    const up = forwardKinematics(target, sampleClip(clip, 30))[1]?.translation[1] ?? 0;
    expect(up).toBeCloseTo(0.9 + 0.1 * 0.9, 9);
  });
});

// Legs in other proportions: the source's thigh and shin are equal with a high ankle and a long, shallow foot; ours
// have a short thigh, a long shin and a short, steep foot — both standing flat-footed at rest, Y up.
const legs = (thigh: number, shin: number, foot: Vec3, hip: number, side: number, from: number) => [
  joint(`thigh_${side > 0 ? "l" : "r"}`, from, 1, [0.1 * side, hip, 0]),
  joint(`calf_${side > 0 ? "l" : "r"}`, from + 1, from, [0, -thigh, 0]),
  joint(`foot_${side > 0 ? "l" : "r"}`, from + 2, from + 1, [0, -shin, 0]),
  joint(`ball_${side > 0 ? "l" : "r"}`, from + 3, from + 2, foot),
];
const walker = (pelvis: number, thigh: number, shin: number, foot: Vec3, hip: number): Skeleton => ({
  joints: [
    joint("root", 0, -1, [0, 0, 0]),
    joint("pelvis", 1, 0, [0, pelvis, 0]),
    ...legs(thigh, shin, foot, hip, 1, 2),
    ...legs(thigh, shin, foot, hip, -1, 6),
  ],
});
const sourceLegs = walker(1, 0.45, 0.45, [0, -0.08, 0.12], 0); // ankle 0.1 m up, toe 0.02
const ourLegs = walker(0.9, 0.3, 0.45, [0, -0.1, 0.1], -0.02); // ankle 0.13 m up, toe 0.03
const bend = Math.acos(0.8 / 0.9); // the source's crouch: hips down 0.1 m, ankle straight below the hip, foot flat
const crouch = { thigh: about([1, 0, 0], (-bend * 180) / Math.PI), calf: about([1, 0, 0], (2 * bend * 180) / Math.PI) };
const footFlat = about([1, 0, 0], (-bend * 180) / Math.PI);
const lifted = about([1, 0, 0], -40); // left leg swung forward, straight: its toe well off the floor
const still: Quat = [0, 0, 0, 1];
const legAnimation: GltfAnimation = {
  name: "Crouch",
  channels: [
    {
      node: 1,
      path: "translation",
      interpolation: "LINEAR",
      times: [0, 0.5, 1],
      values: [
        [0, 1, 0],
        [0, 0.9, 0],
        [0, 1, 0],
      ],
    },
    ...[2, 6].map((n) => ({
      node: n,
      path: "rotation" as const,
      interpolation: "LINEAR" as const,
      times: [0, 0.5, 1],
      values: [still, crouch.thigh, n === 2 ? lifted : still],
    })),
    ...[3, 7].map((n) => ({
      node: n,
      path: "rotation" as const,
      interpolation: "LINEAR" as const,
      times: [0, 0.5, 1],
      values: [still, crouch.calf, still],
    })),
    ...[4, 8].map((n) => ({
      node: n,
      path: "rotation" as const,
      interpolation: "LINEAR" as const,
      times: [0, 0.5, 1],
      values: [still, footFlat, still],
    })),
  ],
};
const hipMid = (w: ReturnType<typeof forwardKinematics>) =>
  [0, 1, 2].map((k) => ((w[2]?.translation[k] ?? 0) + (w[6]?.translation[k] ?? 0)) / 2);
const toeHeight = (skeleton: Skeleton, c: ReturnType<typeof retargetClip>["clip"], frame: number, toe: number) =>
  forwardKinematics(skeleton, sampleClip(c, frame))[toe]?.translation[1] ?? 0;

describe("retargetClip legs", () => {
  const { clip: legClip, report: legReport } = retargetClip(sourceLegs, legAnimation, ourLegs, { loop: false });

  it("keeps our own rest shape where only shapes differ: pelvis and legs untouched, feet flat", () => {
    for (const i of [1, 2, 3, 4, 6, 7, 8]) {
      const j = ourLegs.joints[i];
      const rotation = legClip.tracks[j?.name ?? ""]?.rotation?.[0]?.value ?? still;
      expect(angleBetween(rotation, j?.restRotation ?? still)).toBeLessThan(1e-9);
    }
    expect(toeHeight(ourLegs, legClip, 0, 5)).toBeCloseTo(0.03, 12);
  });

  it("puts a planted toe at the source toe's height, where the copied bends alone sink it", () => {
    expect(legReport.legs).toBe(2);
    expect(toeHeight(ourLegs, legClip, 30, 5)).toBeCloseTo(0.03, 9);
    expect(toeHeight(ourLegs, legClip, 30, 9)).toBeCloseTo(0.03, 9);
    // The copied bends alone put our ankle at 0.79 − 0.75·(0.8/0.9) = 0.123 m, the toe 6.7 mm into the floor: the
    // leg pass had to bend the knee to lift it.
    expect(legReport.legKneeDegrees).toBeGreaterThan(1);
  });

  it("carries the hip joints along the source's path, not the pelvis point, so a pelvis tilt doesn't move the legs", () => {
    // The source's hip joints sit level with its pelvis, ours 2 cm below: a 20° tilt leaves theirs in place.
    const tilt: GltfAnimation = {
      name: "Tilt",
      channels: [
        { node: 1, path: "rotation", interpolation: "LINEAR", times: [0, 0.5], values: [still, about([1, 0, 0], 20)] },
      ],
    };
    const tilted = retargetClip(sourceLegs, tilt, ourLegs, { loop: false }).clip;
    const now = hipMid(forwardKinematics(ourLegs, sampleClip(tilted, 30)));
    const rest = hipMid(forwardKinematics(ourLegs, { rotations: {} }));
    expect(Math.hypot(...now.map((v, k) => v - (rest[k] ?? 0)))).toBeLessThan(1e-12);
  });

  it("leaves a foot in the air as copied", () => {
    const ours = forwardKinematics(ourLegs, sampleClip(legClip, 60));
    const theirs = forwardKinematics(sourceLegs, { rotations: { thigh_l: lifted } });
    expect(theirs[5]?.translation[1] ?? 0).toBeGreaterThan(0.1 + 0.02); // past the fade, in the source's metres
    for (const [from, to] of [
      [2, 3],
      [3, 4],
    ] as const) {
      const [o, t] = [dir(ours, from, to), dir(theirs, from, to)];
      expect(Math.hypot(o[0] - t[0], o[1] - t[1], o[2] - t[2])).toBeLessThan(1e-9);
    }
  });
});
