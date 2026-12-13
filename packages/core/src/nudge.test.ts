import { describe, expect, it } from "vitest";
import { boneDirection, characterAxes, turnToward, twistJoint } from "./nudge.ts";
import { angleBetween, quatExp, quatMul, type Quat, type Vec3 } from "./rotation.ts";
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
// A root on the ground turned −90° about X at rest (as a Z-up exporter leaves it), so the root's own axes are not the
// character's; an arm out to the character's left (+X) with its local axes turned another way; a hand with two
// fingers, the longer chain first-found second.
const skeleton: Skeleton = {
  joints: [
    joint("root", 0, -1, [0, 0, 0], about([1, 0, 0], -90)),
    joint("pelvis", 1, 0, [0, 0, 1], about([1, 0, 0], 90)),
    joint("upperarm_l", 2, 1, [0.2, 0.4, 0], about([0, 0, 1], 30)),
    joint("hand_l", 3, 2, [0.5, 0, 0]),
    joint("thumb_l", 4, 3, [0.03, 0, 0.04]),
    joint("index_01_l", 5, 3, [0.08, 0, 0]),
    joint("index_02_l", 6, 5, [0.03, 0, 0]),
  ],
};
const REST: Pose = { rotations: {} };
const at = (pose: Pose, name: string): Vec3 =>
  forwardKinematics(skeleton, pose)[skeleton.joints.findIndex((j) => j.name === name)]?.translation ?? [0, 0, 0];
const gap = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const deg = (a: Vec3, b: Vec3) =>
  (Math.acos(Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / Math.hypot(...a) / Math.hypot(...b))) * 180) /
  Math.PI;
const posed = (name: string, rotation: Quat | null): Pose => ({ rotations: rotation ? { [name]: rotation } : {} });

describe("characterAxes", () => {
  it("is glTF's up, the character's own left and its front at rest, whatever the root's own axes", () => {
    const axes = characterAxes(skeleton, REST);
    for (const [got, want] of [
      [axes.up, [0, 1, 0]],
      [axes.left, [1, 0, 0]],
      [axes.front, [0, 0, 1]],
    ] as const)
      expect(gap(got, want)).toBeLessThan(1e-12);
  });

  it("turns with the character: turned to face its own left, its front is +X and its left is −Z", () => {
    // 90° about the model's up, on top of the root's own rest turn.
    const turned: Pose = {
      rotations: { root: quatMul(about([0, 1, 0], 90), skeleton.joints[0]?.restRotation ?? [0, 0, 0, 1]) },
    };
    const axes = characterAxes(skeleton, turned);
    expect(gap(axes.front, [1, 0, 0])).toBeLessThan(1e-12);
    expect(gap(axes.left, [0, 0, -1])).toBeLessThan(1e-12);
    expect(gap(axes.up, [0, 1, 0])).toBeLessThan(1e-12);
  });
});

describe("boneDirection", () => {
  it("points to the child carrying the chain on, and on from the parent for an end joint", () => {
    const hand = boneDirection(skeleton, REST, "hand_l");
    const toIndex: Vec3 = [
      at(REST, "index_01_l")[0] - at(REST, "hand_l")[0],
      at(REST, "index_01_l")[1] - at(REST, "hand_l")[1],
      at(REST, "index_01_l")[2] - at(REST, "hand_l")[2],
    ];
    expect(hand && deg(hand, toIndex)).toBeLessThan(1e-9); // the index chain (two joints), not the thumb (one)
    expect(boneDirection(skeleton, { rotations: {} }, "thumb_l")).not.toBeNull();
  });
});

describe("turnToward", () => {
  const up = characterAxes(skeleton, REST).up;

  it("turns the joint so its bone's far end goes that way, by the step", () => {
    const before = boneDirection(skeleton, REST, "upperarm_l");
    const pose = posed("upperarm_l", turnToward(skeleton, REST, "upperarm_l", up, (5 * Math.PI) / 180));
    const after = boneDirection(skeleton, pose, "upperarm_l");
    if (!before || !after) throw new Error("no bone");
    expect(deg(before, up) - deg(after, up)).toBeCloseTo(5, 9);
    expect(gap(at(pose, "upperarm_l"), at(REST, "upperarm_l"))).toBeLessThan(1e-12); // turns in place
  });

  it("stops when the bone points that way, never past it, and then can't apply", () => {
    const pose = posed("upperarm_l", turnToward(skeleton, REST, "upperarm_l", up, Math.PI));
    const after = boneDirection(skeleton, pose, "upperarm_l");
    expect(after && deg(after, up)).toBeLessThan(1e-7);
    expect(turnToward(skeleton, pose, "upperarm_l", up, (5 * Math.PI) / 180)).toBeNull();
  });

  it("turns a bone pointing straight away from the way asked, rather than refusing", () => {
    const down: Vec3 = [-up[0], -up[1], -up[2]];
    const hanging = posed("upperarm_l", turnToward(skeleton, REST, "upperarm_l", down, Math.PI));
    const turned = turnToward(skeleton, hanging, "upperarm_l", up, (10 * Math.PI) / 180);
    expect(turned).not.toBeNull();
  });
});

describe("twistJoint", () => {
  it("turns the joint about its own bone: the bone keeps its direction, the joint's frame turns by the angle", () => {
    const twisted = twistJoint(skeleton, REST, "hand_l", (20 * Math.PI) / 180);
    if (!twisted) throw new Error("no twist");
    const pose = posed("hand_l", twisted);
    expect(gap(at(pose, "index_01_l"), at(REST, "index_01_l"))).toBeLessThan(1e-12);
    expect(gap(at(pose, "thumb_l"), at(REST, "thumb_l"))).toBeGreaterThan(0.01); // the thumb goes round
    expect((angleBetween(skeleton.joints[3]?.restRotation ?? [0, 0, 0, 1], twisted) * 180) / Math.PI).toBeCloseTo(
      20,
      9,
    );
  });
});
