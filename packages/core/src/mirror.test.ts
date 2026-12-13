import { describe, expect, it } from "vitest";
import { findMirror, mirrorPose, otherSide } from "./mirror.ts";
import { quatExp, quatInverse, quatRotate, type Quat, type Vec3 } from "./rotation.ts";
import { forwardKinematics, IDENTITY, type Pose, type Skeleton } from "./skeleton.ts";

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
// The left arm's bones run along their local +X; the right arm's rest is a half turn about Y, so its bones run along
// local +X too but every local axis points another way than its partner's mirror — as in rigs built by hand.
const skeleton: Skeleton = {
  joints: [
    joint("root", 0, -1, [0, 0, 0]),
    joint("pelvis", 1, 0, [0, 1, 0]),
    joint("upperarm_l", 2, 1, [0.2, 0.4, 0]),
    joint("lowerarm_l", 3, 2, [0.3, 0, 0]),
    joint("hand_l", 4, 3, [0.25, 0, 0]),
    joint("upperarm_r", 5, 1, [-0.2, 0.4, 0], about([0, 1, 0], 180)),
    joint("lowerarm_r", 6, 5, [0.3, 0, 0]),
    joint("hand_r", 7, 6, [0.25, 0, 0]),
  ],
};
const mirror = findMirror(skeleton);
const at = (pose: Pose, name: string): Vec3 =>
  forwardKinematics(skeleton, pose)[skeleton.joints.findIndex((j) => j.name === name)]?.translation ?? [0, 0, 0];
const mirrored = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];
const gap = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// The left arm raised forward and bent, the hips moved to the left and turned.
const posed: Pose = {
  rotations: {
    upperarm_l: about([0, 1, 0], -40),
    lowerarm_l: about([0, 0, 1], 70),
    pelvis: about([0, 1, 0], 15),
  },
  translations: { pelvis: [0.1, 0.95, 0.05] },
};

describe("otherSide", () => {
  it("flips the side as Blender's rules do, and leaves a name with no side", () => {
    expect(otherSide("hand_l")).toEqual({ name: "hand_r", left: true });
    expect(otherSide("Hand.R")).toEqual({ name: "Hand.L", left: false });
    expect(otherSide("L_foot")).toEqual({ name: "R_foot", left: true });
    expect(otherSide("mixamorig:LeftArm")).toEqual({ name: "mixamorig:RightArm", left: true });
    expect(otherSide("spine_01")).toBeNull();
    expect(otherSide("pelvis")).toBeNull(); // ends in "s", no separator before it
  });
});

describe("findMirror", () => {
  it("pairs by name, confirmed by rest positions: the axis across the body and the middle plane", () => {
    expect(mirror.axis).toBe(0);
    expect(mirror.middle).toBeCloseTo(0, 12);
    expect(mirror.partner.get("hand_l")).toBe("hand_r");
    expect(mirror.partner.get("hand_r")).toBe("hand_l");
    expect(mirror.partner.has("pelvis")).toBe(false);
  });

  it("refuses a rig whose named pairs don't mirror, saying by how much", () => {
    const bent = {
      joints: skeleton.joints.map((j) =>
        j.name === "upperarm_r" ? { ...j, restTranslation: [-0.2, 0.41, 0] as Vec3 } : j,
      ),
    };
    expect(() => findMirror(bent)).toThrow(/10\.00 mm off/);
  });
});

describe("mirrorPose", () => {
  it("flip: each side takes the other's pose reflected, whatever its local axes; the hips' move and turn reflect", () => {
    const flipped = mirrorPose(skeleton, mirror, posed, "flip");
    for (const [l, r] of [
      ["lowerarm_l", "lowerarm_r"],
      ["hand_l", "hand_r"],
    ] as const) {
      expect(gap(at(flipped, r), mirrored(at(posed, l)))).toBeLessThan(1e-12);
      expect(gap(at(flipped, l), mirrored(at(posed, r)))).toBeLessThan(1e-12);
    }
    expect(gap(at(flipped, "pelvis"), mirrored(at(posed, "pelvis")))).toBeLessThan(1e-12);
  });

  it("flip twice is the pose again", () => {
    const twice = mirrorPose(skeleton, mirror, mirrorPose(skeleton, mirror, posed, "flip"), "flip");
    for (const j of skeleton.joints) expect(gap(at(twice, j.name), at(posed, j.name))).toBeLessThan(1e-12);
  });

  it("left-to-right copies the left onto the right and leaves the left and the middle as they are", () => {
    const copied = mirrorPose(skeleton, mirror, { rotations: posed.rotations }, "left-to-right");
    expect(copied.rotations["upperarm_l"]).toEqual(posed.rotations["upperarm_l"]);
    expect(copied.rotations["pelvis"]).toEqual(posed.rotations["pelvis"]);
    // With the hips turned 15°, the right arm mirrors the left about the hips' own middle, not the world's: seen
    // from the hips, the hands are each other's mirror.
    const world = forwardKinematics(skeleton, copied);
    const hips = world[1];
    const fromHips = (name: string): Vec3 => {
      const p = world[skeleton.joints.findIndex((j) => j.name === name)]?.translation ?? [0, 0, 0];
      const q = hips?.translation ?? [0, 0, 0];
      return quatRotate(quatInverse(hips?.rotation ?? [0, 0, 0, 1]), [p[0] - q[0], p[1] - q[1], p[2] - q[2]]);
    };
    for (const [l, r] of [
      ["lowerarm_l", "lowerarm_r"],
      ["hand_l", "hand_r"],
    ] as const)
      expect(gap(fromHips(r), mirrored(fromHips(l)))).toBeLessThan(1e-12);
  });
});
