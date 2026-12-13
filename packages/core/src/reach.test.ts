import { describe, expect, it } from "vitest";
import { findMirror } from "./mirror.ts";
import { editPose, holdPins, reachPose } from "./reach.ts";
import { angleBetween, quatExp, quatMul, type Quat, type Vec3 } from "./rotation.ts";
import { forwardKinematics, IDENTITY, type Pose, type Skeleton, type Transform } from "./skeleton.ts";

const about = (axis: Vec3, deg: number): Quat => {
  const h = (deg * Math.PI) / 360;
  return quatExp([axis[0] * h, axis[1] * h, axis[2] * h]);
};
const joint = (name: string, node: number, parent: number, t: Vec3, r: Quat = [0, 0, 0, 1], between = IDENTITY) => ({
  name,
  node,
  parent,
  between,
  restTranslation: t,
  restRotation: r,
  restScale: [1, 1, 1] as Vec3,
});
const half = about([0, 1, 0], 180);
// A small body: legs bent a little forward at the knee, arms bent at the elbow, as our bodies are at rest. The right
// thigh's local axes are turned a half turn (its bones written in its own axes), and the pelvis hangs under a node
// turned 90° about Y — so the mirror is across Z, and every local value passes through frames that aren't the model's.
const skeleton: Skeleton = {
  joints: [
    joint("root", 0, -1, [0, 0, 0]),
    joint("pelvis", 1, 0, [0, 1, 0], [0, 0, 0, 1], {
      translation: [0, 0.02, 0],
      rotation: about([0, 1, 0], 90),
      scale: [1, 1, 1],
    }),
    joint("thigh_l", 2, 1, [0.1, -0.05, 0]),
    joint("calf_l", 3, 2, [0, -0.45, 0.03]),
    joint("foot_l", 4, 3, [0, -0.42, -0.03]),
    joint("thigh_r", 5, 1, [-0.1, -0.05, 0], half),
    joint("calf_r", 6, 5, [0, -0.45, -0.03]),
    joint("foot_r", 7, 6, [0, -0.42, 0.03]),
    joint("upperarm_l", 8, 1, [0.2, 0.45, 0]),
    joint("lowerarm_l", 9, 8, [0.28, 0, 0]),
    joint("hand_l", 10, 9, [0.24, 0, 0.06]),
    joint("upperarm_r", 11, 1, [-0.2, 0.45, 0]),
    joint("lowerarm_r", 12, 11, [-0.28, 0, 0]),
    joint("hand_r", 13, 12, [-0.24, 0, 0.06]),
  ],
};
const REST: Pose = { rotations: {} };
const index = (name: string) => skeleton.joints.findIndex((j) => j.name === name);
const world = (pose: Pose, name: string): Transform => forwardKinematics(skeleton, pose)[index(name)] ?? IDENTITY;
const at = (pose: Pose, name: string): Vec3 => world(pose, name).translation;
const gap = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const facing = (pose: Pose, name: string) => world(pose, name).rotation;

describe("reachPose", () => {
  // The arm lowered and the elbow bent well past its rest bend: the point is in reach, not at its edge.
  const start: Pose = { rotations: { upperarm_l: about([0, 0, 1], -50), lowerarm_l: about([0, 1, 0], -70) } };
  const wanted = plus(at(start, "hand_l"), [0.05, -0.1, 0.08]);
  const reached = reachPose(skeleton, start, "hand_l", wanted);
  const armLength = 0.28 + Math.hypot(0.24, 0.06);

  it("brings the hand to the point; the bones keep their lengths and the hand the way it faces", () => {
    expect(gap(wanted, at(start, "upperarm_l"))).toBeLessThan(armLength - 0.05);
    expect(gap(at(reached, "hand_l"), wanted)).toBeLessThan(1e-9);
    const len = (p: Pose, a: string, b: string) => gap(at(p, a), at(p, b));
    expect(len(reached, "upperarm_l", "lowerarm_l")).toBeCloseTo(len(start, "upperarm_l", "lowerarm_l"), 12);
    expect(len(reached, "lowerarm_l", "hand_l")).toBeCloseTo(len(start, "lowerarm_l", "hand_l"), 12);
    expect(angleBetween(facing(reached, "hand_l"), facing(start, "hand_l"))).toBeLessThan(1e-9);
  });

  it("changes only the two joints above it and the hand's own rotation", () => {
    const changed = skeleton.joints
      .filter((j) => {
        const r0 = start.rotations[j.name] ?? j.restRotation;
        return angleBetween(r0, reached.rotations[j.name] ?? j.restRotation) > 0;
      })
      .map((j) => j.name);
    expect(changed.toSorted()).toEqual(["hand_l", "lowerarm_l", "upperarm_l"]);
    for (const other of ["hand_r", "foot_l", "foot_r", "pelvis"])
      expect(gap(at(reached, other), at(start, other))).toBe(0);
  });

  it("changes nothing when the hand is already there", () => {
    const same = reachPose(skeleton, start, "hand_l", at(start, "hand_l"));
    for (const j of skeleton.joints) expect(gap(at(same, j.name), at(start, j.name))).toBeLessThan(1e-12);
  });

  it("keeps bending the way the elbow bends at rest, pulled close or stretched", () => {
    const plane = (p: Pose) =>
      cross(sub(at(p, "lowerarm_l"), at(p, "upperarm_l")), sub(at(p, "hand_l"), at(p, "lowerarm_l")));
    const shoulder = at(start, "upperarm_l");
    const hand = at(start, "hand_l");
    const near = plus(shoulder, [
      (hand[0] - shoulder[0]) * 0.5,
      (hand[1] - shoulder[1]) * 0.5,
      (hand[2] - shoulder[2]) * 0.5,
    ]);
    const pulled = reachPose(skeleton, start, "hand_l", near);
    expect(gap(at(pulled, "hand_l"), near)).toBeLessThan(1e-9);
    expect(dot(plane(pulled), plane(start))).toBeGreaterThan(0);
  });

  it("eases toward full stretch for a point out of reach, never past it", () => {
    const far = reachPose(skeleton, start, "hand_l", plus(at(start, "upperarm_l"), [0, -2, 0]));
    const d = gap(at(far, "hand_l"), at(far, "upperarm_l"));
    expect(d).toBeLessThanOrEqual(armLength + 1e-12);
    expect(d).toBeGreaterThan(armLength - 1e-6);
  });

  it("moves the hips themselves — a joint with fewer than two joints above it", () => {
    const to = plus(at(REST, "pelvis"), [0.05, -0.08, 0.04]);
    const moved = reachPose(skeleton, REST, "pelvis", to);
    expect(gap(at(moved, "pelvis"), to)).toBeLessThan(1e-12);
    expect(Object.keys(moved.rotations)).toEqual([]);
  });

  it("refuses a chain straight at rest: which way it bends is not known", () => {
    const straight: Skeleton = {
      joints: [
        joint("a", 0, -1, [0, 0, 0]),
        joint("b", 1, 0, [0, 1, 0]),
        joint("c", 2, 1, [0, 1, 0]),
        joint("d", 3, 2, [0, 1, 0]),
      ],
    };
    expect(() => reachPose(straight, REST, "d", [0.2, 2.5, 0])).toThrow(/straight at rest/);
  });
});

describe("holdPins", () => {
  const to = plus(at(REST, "pelvis"), [0.05, -0.08, 0.04]);
  const moved = reachPose(skeleton, REST, "pelvis", to);

  it("keeps pinned feet where they were, facing as they did, when the hips move", () => {
    const held = holdPins(skeleton, REST, moved, ["foot_l", "foot_r"]);
    expect(gap(at(held, "pelvis"), to)).toBeLessThan(1e-12);
    for (const foot of ["foot_l", "foot_r"]) {
      expect(gap(at(held, foot), at(REST, foot))).toBeLessThan(1e-9);
      expect(angleBetween(facing(held, foot), facing(REST, foot))).toBeLessThan(1e-9);
    }
    // Without the pins the feet ride along with the hips.
    expect(gap(at(moved, "foot_l"), at(REST, "foot_l"))).toBeGreaterThan(0.05);
  });

  it("leaves a pin nothing moved", () => {
    const reached = reachPose(skeleton, REST, "hand_l", plus(at(REST, "hand_l"), [0, 0.1, 0]));
    expect(holdPins(skeleton, REST, reached, ["foot_l"])).toEqual(reached);
  });
});

describe("editPose", () => {
  const mirror = findMirror(skeleton);
  const reflect = (v: Vec3): Vec3 => {
    const out: [number, number, number] = [v[0], v[1], v[2]];
    out[mirror.axis] = 2 * mirror.middle - v[mirror.axis];
    return out;
  };

  it("mirror: on a symmetric pose the other hand reaches the reflected point", () => {
    const wanted = plus(at(REST, "hand_l"), [0.06, -0.12, 0.05]);
    const both = editPose(skeleton, REST, { joint: "hand_l", to: wanted }, { mirror: true });
    expect(gap(at(both, "hand_l"), wanted)).toBeLessThan(1e-9);
    expect(gap(at(both, "hand_r"), reflect(wanted))).toBeLessThan(1e-9);
  });

  it("mirror: the partner takes the change and keeps its own difference", () => {
    const turn = about([0, 0, 1], 30);
    const edit = (pose: Pose) =>
      editPose(
        skeleton,
        pose,
        { joint: "upperarm_l", rotation: quatMul(pose.rotations["upperarm_l"] ?? [0, 0, 0, 1], turn) },
        { mirror: true },
      );
    const lopsided: Pose = { rotations: { upperarm_r: about([1, 0, 0], 25) } };
    const before = lopsided.rotations["upperarm_r"] ?? [0, 0, 0, 1];
    const after = edit(lopsided).rotations["upperarm_r"] ?? [0, 0, 0, 1];
    expect((angleBetween(before, after) * 180) / Math.PI).toBeCloseTo(30, 9);
  });

  it("pins hold through a mirrored edit, but never the joint being edited", () => {
    const wanted = plus(at(REST, "hand_l"), [0, 0.1, 0.05]);
    const held = editPose(
      skeleton,
      REST,
      { joint: "hand_l", to: wanted },
      { mirror: true, pinned: ["hand_l", "hand_r"] },
    );
    expect(gap(at(held, "hand_l"), wanted)).toBeLessThan(1e-9);
    expect(gap(at(held, "hand_r"), at(REST, "hand_r"))).toBeLessThan(1e-9);
  });
});
