import { describe, expect, it } from "vitest";
import type { GltfAnimation } from "./gltf.ts";
import { retargetClip } from "./retarget.ts";
import { quatExp, type Quat, type Vec3 } from "./rotation.ts";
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
