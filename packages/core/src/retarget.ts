// A clip from another skeleton brought onto ours (docs/DESIGN.md §4; skill animation-systems §2, blender-game-characters
// §2): joints matched by name; each joint's motion taken as its turn in world space away from the source's rest
// pose and given to our joint from ours, so differences in each joint's local axes don't matter (Babylon.js 9's
// retargeting works the same way). Where the two rests differ in pose rather than shape — a T-pose source's arms and
// straight legs against our A-pose — our bones are first turned to point where the source's rest bones point;
// everywhere else our own rest shape is kept, since turning a pelvis to point at a spine placed elsewhere, or a foot to
// another foot's slope, tips the body instead of posing it. The hips travel as the source's do, scaled by the ratio of
// hip heights — measured at the hip joints the legs hang from, not the pelvis point, since one tilt moves hip joints
// set above and below a pelvis differently. Then each leg on the floor is bent the least it takes to put its toe at the source
// toe's height above rest, scaled the same way: legs built in other proportions bend to other heights from the same
// joint turns, which sinks planted feet or lifts them (skill animation-systems §5). The pass fades out as the toe
// leaves the floor, so a foot in the air keeps the copied bend; hips are left alone. Keys land where the source's keys
// are, on our 60 Hz frame clock.
import { CLIP_RATE, type Clip, type Key, type Track } from "./clip.ts";
import type { GltfAnimation, GltfChannel } from "./gltf.ts";
import { solveTwoBone } from "./ik.ts";
import {
  angleBetween,
  quatAbs,
  quatFromTo,
  quatInverse,
  quatMul,
  quatNormalize,
  quatRotate,
  type Quat,
  type Vec3,
} from "./rotation.ts";
import { compose, forwardKinematics, IDENTITY, type Pose, type Skeleton, type Transform } from "./skeleton.ts";

export type RetargetOptions = {
  /** Joints whose position is carried over (scaled), not only their rotation. */
  readonly travel?: readonly string[];
  /** Whether the clip loops; a loop's last key, a copy of its first, is dropped. */
  readonly loop: boolean;
  /** Our joints whose rest differs from the source's in pose, each with everything below it but the feet: turned to
   * point where the source's rest bones point. Feet never are — both rests stand flat on the floor, which fixes the
   * foot's pose, so a different slope from ankle to toe is its shape. */
  readonly aligned?: readonly string[];
  /** The two legs as hip, knee, ankle and toe joints; the toe's height is kept. A leg missing from either skeleton is
   * left as copied. */
  readonly legs?: readonly (readonly [string, string, string, string])[];
  /** Metres over which a leg reaching full stretch slows to it, rather than stopping hard. */
  readonly legSoftening?: number;
  /** Distance in metres of the source's toe from its rest height, up or down, at which the leg pass has faded out: a
   * foot in the air keeps the copied bend, since only a foot on the floor shows a wrong height; a toe far below the
   * floor is an in-place clip leaving the lift to the game (a jump's take-off), not a foot on it. */
  readonly contactHeight?: number;
};

// T-pose against A-pose: the arms from the shoulder down, fingers too, and legs straight down against ours apart.
const ALIGNED = ["upperarm_l", "upperarm_r", "thigh_l", "thigh_r"];
const LEGS: readonly (readonly [string, string, string, string])[] = [
  ["thigh_l", "calf_l", "foot_l", "ball_l"],
  ["thigh_r", "calf_r", "foot_r", "ball_r"],
];
const LEG_SOFTENING = 0.005; // Holden's softening for a leg's extension clamp (skill animation-systems §5)
const CONTACT_HEIGHT = 0.1; // Holden's toe height for a contact (skill animation-systems §5)

export type RetargetReport = {
  readonly mapped: number;
  /** Our joints with no joint of the same name in the source: they stay at rest. */
  readonly unmatchedTarget: readonly string[];
  /** Source joints we have no joint for (fingertip ends and the like). */
  readonly unmatchedSource: readonly string[];
  readonly hipScale: number;
  /** Largest angle in degrees between a source joint's turn from rest and ours at a key, before the leg pass — 0 when
   * the transfer is exact. */
  readonly worstBoneDegrees: number;
  readonly worstBoneJoint: string;
  /** Angle in degrees between a loop's last pose and its first, over all joints — a seam the source already had. */
  readonly loopSeamDegrees: number;
  /** Legs whose toe height was kept. */
  readonly legs: number;
  /** Largest change in degrees the leg pass made to a knee at a key — how much it had to alter the copied pose. */
  readonly legKneeDegrees: number;
  /** Largest distance in metres a toe ended from its target height — above 0 only where a leg was too short. */
  readonly legMissMetres: number;
};

const FRAME_TOLERANCE = 1e-3; // a source key this close to a whole 60 Hz frame is on it

function slerp(a: readonly number[], b: readonly number[], x: number): readonly number[] {
  let dot = a.reduce((sum, v, i) => sum + v * (b[i] ?? 0), 0);
  const bb = dot < 0 ? b.map((v) => -v) : b;
  dot = Math.abs(dot);
  if (dot > 0.9995) return quatNormalize(a.map((v, i) => v + ((bb[i] ?? 0) - v) * x)) ?? a;
  const theta = Math.acos(Math.min(1, dot));
  const s = Math.sin(theta);
  const wa = Math.sin((1 - x) * theta) / s;
  const wb = Math.sin(x * theta) / s;
  return quatNormalize(a.map((v, i) => v * wa + (bb[i] ?? 0) * wb)) ?? a;
}

/** A glTF channel's value at `t` seconds (LINEAR or STEP; held past its ends). */
function sampleChannel(c: GltfChannel, t: number): readonly number[] {
  if (c.interpolation !== "LINEAR" && c.interpolation !== "STEP")
    throw new Error(`a ${c.interpolation} channel can't be read yet (LINEAR and STEP only)`);
  const last = c.times.length - 1;
  if (t <= (c.times[0] ?? 0)) return c.values[0] ?? [];
  if (t >= (c.times[last] ?? 0)) return c.values[last] ?? [];
  const i = c.times.findIndex((time) => time > t) - 1;
  const [t0 = 0, t1 = 0] = [c.times[i], c.times[i + 1]];
  const [v0 = [], v1 = []] = [c.values[i], c.values[i + 1]];
  if (c.interpolation === "STEP") return v0;
  const x = (t - t0) / (t1 - t0);
  if (c.path === "rotation") return slerp(v0, v1, x);
  return v0.map((v, k) => v + ((v1[k] ?? 0) - v) * x);
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function unit(v: Vec3): Vec3 {
  const n = Math.hypot(...v) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
}

function mid(a: Vec3, b: Vec3): Vec3 {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}

function at(world: readonly Transform[], i: number): Vec3 {
  return world[i]?.translation ?? [0, 0, 0];
}

function height(world: readonly Transform[], i: number | undefined): number {
  return i === undefined ? 0 : (world[i]?.translation[1] ?? 0);
}

/** For each joint, the child that carries on its chain (most descendants), among those `keep` accepts. */
function chainChild(skeleton: Skeleton, keep: (i: number) => boolean): (number | null)[] {
  const descendants = skeleton.joints.map(() => 0);
  for (let i = skeleton.joints.length - 1; i >= 0; i -= 1) {
    const p = skeleton.joints[i]?.parent ?? -1;
    if (p >= 0) descendants[p] = (descendants[p] ?? 0) + 1 + (descendants[i] ?? 0);
  }
  return skeleton.joints.map((_, i) => {
    let best: number | null = null;
    skeleton.joints.forEach((j, c) => {
      if (j.parent === i && keep(c) && (best === null || (descendants[c] ?? 0) > (descendants[best] ?? 0))) best = c;
    });
    return best;
  });
}

/** `world`'s rotation and position as local values under `parentFrame` (the parent's world transform composed with
 * the nodes between). */
function toLocal(parentFrame: Transform, rotation: Quat, position: Vec3): { rotation: Quat; translation: Vec3 } {
  const inv = quatInverse(parentFrame.rotation);
  const p = quatRotate(inv, sub(position, parentFrame.translation));
  const s = parentFrame.scale;
  return {
    rotation: quatAbs(quatNormalize(quatMul(inv, rotation)) ?? rotation),
    translation: [p[0] / s[0], p[1] / s[1], p[2] / s[2]],
  };
}

/** `animation` (on `source`) as a clip on `target`, with a report of what matched and how faithful it is. */
export function retargetClip(
  source: Skeleton,
  animation: GltfAnimation,
  target: Skeleton,
  options: RetargetOptions,
): { clip: Clip; report: RetargetReport } {
  const travel = new Set(options.travel ?? ["pelvis"]);
  const srcIndex = new Map(source.joints.map((j, i) => [j.name.toLowerCase(), i]));
  const match = target.joints.map((j) => srcIndex.get(j.name.toLowerCase()) ?? null);
  const matched = new Set(match.filter((m): m is number => m !== null));
  const byNode = new Map(source.joints.map((j, i) => [j.node, i]));
  const channels = new Map<string, GltfChannel>();
  for (const c of animation.channels) {
    const i = byNode.get(c.node);
    if (i !== undefined) channels.set(`${i}:${c.path}`, c);
  }

  // Key times: every source key, each on a whole 60 Hz frame.
  const times = [...new Set(animation.channels.flatMap((c) => c.times))].toSorted((a, b) => a - b);
  if (times.length === 0) throw new Error(`"${animation.name}" has no keys`);
  const t0 = times[0] ?? 0;
  const frames = times.map((t) => {
    const f = (t - t0) * CLIP_RATE;
    if (Math.abs(f - Math.round(f)) > FRAME_TOLERANCE)
      throw new Error(`"${animation.name}" has a key at ${t} s, between ${CLIP_RATE} Hz frames`);
    return Math.round(f);
  });

  const sourcePose = (t: number): Pose => {
    const rotations: { [joint: string]: Quat } = {};
    const translations: { [joint: string]: Vec3 } = {};
    source.joints.forEach((j, i) => {
      const r = channels.get(`${i}:rotation`);
      const p = channels.get(`${i}:translation`);
      if (r) rotations[j.name] = quatNormalize(sampleChannel(r, t)) ?? j.restRotation;
      if (p) {
        const [x = 0, y = 0, z = 0] = sampleChannel(p, t);
        translations[j.name] = [x, y, z];
      }
    });
    return { rotations, translations };
  };

  // Rest: both skeletons' world transforms, and for each joint in an aligned part the turn that points our rest bone
  // along the source's; none elsewhere.
  const srcRest = forwardKinematics(source, { rotations: {} });
  const tgtRest = forwardKinematics(target, { rotations: {} });
  const tgtIndex = new Map(target.joints.map((j, i) => [j.name.toLowerCase(), i]));
  const legNames = options.legs ?? LEGS;
  const feet = new Set(legNames.flatMap((names) => [names[2], names[3]].map((n) => tgtIndex.get(n.toLowerCase()))));
  const alignRoots = new Set((options.aligned ?? ALIGNED).map((n) => n.toLowerCase()));
  const aligned: boolean[] = [];
  target.joints.forEach((j, i) =>
    aligned.push(!feet.has(i) && (alignRoots.has(j.name.toLowerCase()) || (aligned[j.parent] ?? false))),
  );
  const tgtChild = chainChild(target, (c) => match[c] !== null);
  const align: Quat[] = [];
  target.joints.forEach((j, i) => {
    const s = match[i] ?? null;
    const c = tgtChild[i] ?? null;
    const sc = c === null ? null : (match[c] ?? null);
    if (!aligned[i]) {
      align.push([0, 0, 0, 1]);
      return;
    }
    if (s === null || c === null || sc === null) {
      align.push(align[j.parent] ?? [0, 0, 0, 1]); // no chain to point along: turn as the parent does
      return;
    }
    const ours = unit(sub(tgtRest[c]?.translation ?? [0, 0, 0], tgtRest[i]?.translation ?? [0, 0, 0]));
    const theirs = unit(sub(srcRest[sc]?.translation ?? [0, 0, 0], srcRest[s]?.translation ?? [0, 0, 0]));
    align.push(quatFromTo(ours, theirs));
  });
  const pelvisT = target.joints.findIndex((j) => travel.has(j.name));
  const pelvisS = pelvisT >= 0 ? match[pelvisT] : null;
  const hipScale =
    pelvisS === null || pelvisS === undefined ? 1 : height(tgtRest, pelvisT) / height(srcRest, pelvisS) || 1;

  // Legs: joint indices on both skeletons, and the knee's hinge — the side axis through the hips at rest, carried in
  // each knee's own frame so it turns with the leg.
  const legs = legNames.flatMap((names) => {
    const t = names.map((n) => tgtIndex.get(n.toLowerCase()));
    const s = names.map((n) => srcIndex.get(n.toLowerCase()));
    const [hip, knee, ankle, toe] = t;
    const [sourceHip, , , sourceToe] = s;
    if (
      hip === undefined ||
      knee === undefined ||
      ankle === undefined ||
      toe === undefined ||
      sourceHip === undefined ||
      sourceToe === undefined
    )
      return [];
    return [{ hip, knee, ankle, toe, sourceHip, sourceToe }];
  });
  const [legA, legB] = legs;
  const side =
    legA && legB
      ? unit(sub(tgtRest[legA.hip]?.translation ?? [0, 0, 0], tgtRest[legB.hip]?.translation ?? [0, 0, 0]))
      : null;
  // The legs hang from the hip joints, so where both hang from the travelling joint it is placed to carry their
  // midpoint along the source's path, scaled — not its own point: one pelvis tilt moves hip joints set above the
  // pelvis and hip joints set below it by different amounts, and the feet would follow. Their midpoint in its frame:
  const inPelvis = (i: number): Vec3 => {
    const j = target.joints[i];
    if (!j) return [0, 0, 0];
    const local = { translation: j.restTranslation, rotation: j.restRotation, scale: j.restScale };
    return compose(j.between, local).translation;
  };
  const hipsHang =
    legA && legB && target.joints[legA.hip]?.parent === pelvisT && target.joints[legB.hip]?.parent === pelvisT
      ? { a: legA, b: legB, offset: mid(inPelvis(legA.hip), inPelvis(legB.hip)) }
      : null;
  const legSoftening = options.legSoftening ?? LEG_SOFTENING;
  const contactHeight = options.contactHeight ?? CONTACT_HEIGHT;
  let kneeWorst = 0;
  let missWorst = 0;

  const rotKeys = target.joints.map((): Key<Quat>[] => []);
  const posKeys = target.joints.map((): Key<Vec3>[] => []);
  let worstBone = 0;
  let worstJoint = "";
  times.forEach((t, k) => {
    const frame = frames[k] ?? 0;
    const src = forwardKinematics(source, sourcePose(t));
    const world: Transform[] = [];
    target.joints.forEach((j, i) => {
      const parentFrame = compose(world[j.parent] ?? IDENTITY, j.between);
      const s = match[i];
      const rest = tgtRest[i];
      if (s === null || s === undefined || !rest) {
        world.push(
          compose(parentFrame, { translation: j.restTranslation, rotation: j.restRotation, scale: j.restScale }),
        );
        return;
      }
      const delta = quatMul(src[s]?.rotation ?? [0, 0, 0, 1], quatInverse(srcRest[s]?.rotation ?? [0, 0, 0, 1]));
      const rotation = quatNormalize(quatMul(quatMul(delta, align[i] ?? [0, 0, 0, 1]), rest.rotation)) ?? rest.rotation;
      let position = compose(parentFrame, { translation: j.restTranslation, rotation, scale: j.restScale }).translation;
      if (travel.has(j.name) && i === pelvisT && hipsHang) {
        const { a, b, offset } = hipsHang;
        const moved = sub(
          mid(at(src, a.sourceHip), at(src, b.sourceHip)),
          mid(at(srcRest, a.sourceHip), at(srcRest, b.sourceHip)),
        );
        const restMid = mid(at(tgtRest, a.hip), at(tgtRest, b.hip));
        const scale = compose(parentFrame, { translation: j.restTranslation, rotation, scale: j.restScale }).scale;
        const hang = quatRotate(rotation, [offset[0] * scale[0], offset[1] * scale[1], offset[2] * scale[2]]);
        position = [
          restMid[0] + moved[0] * hipScale - hang[0],
          restMid[1] + moved[1] * hipScale - hang[1],
          restMid[2] + moved[2] * hipScale - hang[2],
        ];
      } else if (travel.has(j.name)) {
        const moved = sub(src[s]?.translation ?? [0, 0, 0], srcRest[s]?.translation ?? [0, 0, 0]);
        position = [
          rest.translation[0] + moved[0] * hipScale,
          rest.translation[1] + moved[1] * hipScale,
          rest.translation[2] + moved[2] * hipScale,
        ];
      }
      const local = toLocal(parentFrame, rotation, position);
      rotKeys[i]?.push({ frame, value: local.rotation });
      if (travel.has(j.name)) posKeys[i]?.push({ frame, value: local.translation });
      world.push(
        compose(parentFrame, { translation: local.translation, rotation: local.rotation, scale: j.restScale }),
      );
    });
    // Faithfulness: every matched joint has turned from its (aligned) rest as the source's turned from its rest.
    target.joints.forEach((_, i) => {
      const s = match[i] ?? null;
      const ours = world[i]?.rotation;
      const rest = tgtRest[i]?.rotation;
      if (s === null || !ours || !rest) return;
      const turned = quatMul(ours, quatInverse(quatMul(align[i] ?? [0, 0, 0, 1], rest)));
      const theirs = quatMul(src[s]?.rotation ?? [0, 0, 0, 1], quatInverse(srcRest[s]?.rotation ?? [0, 0, 0, 1]));
      const off = (angleBetween(turned, theirs) * 180) / Math.PI;
      if (off > worstBone) {
        worstBone = off;
        worstJoint = target.joints[i]?.name ?? "";
      }
    });
    // Legs: the toe to the source toe's height above rest, scaled; across the floor it stays where the copy put it.
    if (side) {
      for (const leg of legs) {
        const [hipW, kneeW, ankleW, toeW] = [world[leg.hip], world[leg.knee], world[leg.ankle], world[leg.toe]];
        const kneeRest = tgtRest[leg.knee];
        if (!hipW || !kneeW || !ankleW || !toeW || !kneeRest) continue;
        const lift = (height(src, leg.sourceToe) - height(srcRest, leg.sourceToe)) * hipScale;
        const x = Math.min(1, Math.abs(lift) / contactHeight);
        const contact = 1 - x * x * (3 - 2 * x); // smoothstep: 1 on the floor, easing to 0 at contactHeight
        const wanted = height(tgtRest, leg.toe) + lift;
        const toeY = toeW.translation[1] + (wanted - toeW.translation[1]) * contact;
        const toeTarget: Vec3 = [toeW.translation[0], toeY, toeW.translation[2]];
        const heel = sub(ankleW.translation, toeW.translation);
        const ankleTarget: Vec3 = [toeTarget[0] + heel[0], toeTarget[1] + heel[1], toeTarget[2] + heel[2]];
        const hinge = quatRotate(quatMul(kneeW.rotation, quatInverse(kneeRest.rotation)), side);
        const { midTurn, rootTurn, end } = solveTwoBone(
          hipW.translation,
          kneeW.translation,
          ankleW.translation,
          hinge,
          ankleTarget,
          legSoftening,
        );
        // New world rotations: thigh swung; shin bent then swung; foot carried, then re-aimed so its toe points
        // where the copy's did from the ankle that was reached.
        const lower = quatMul(rootTurn, midTurn);
        const hipRot = quatMul(rootTurn, hipW.rotation);
        const kneeRot = quatMul(lower, kneeW.rotation);
        const carriedToe = quatRotate(lower, sub(toeW.translation, ankleW.translation));
        const aim = quatFromTo(unit(carriedToe), unit(sub(toeTarget, end)));
        const ankleRot = quatMul(aim, quatMul(lower, ankleW.rotation));
        const kneePos = quatRotate(rootTurn, sub(kneeW.translation, hipW.translation));
        const hipT: Transform = { translation: hipW.translation, rotation: hipRot, scale: hipW.scale };
        const kneeT: Transform = {
          translation: [
            hipW.translation[0] + kneePos[0],
            hipW.translation[1] + kneePos[1],
            hipW.translation[2] + kneePos[2],
          ],
          rotation: kneeRot,
          scale: kneeW.scale,
        };
        const hipParent = compose(
          world[target.joints[leg.hip]?.parent ?? -1] ?? IDENTITY,
          target.joints[leg.hip]?.between ?? IDENTITY,
        );
        const kneeParent = compose(hipT, target.joints[leg.knee]?.between ?? IDENTITY);
        const ankleParent = compose(kneeT, target.joints[leg.ankle]?.between ?? IDENTITY);
        const locals: [number, Quat][] = [
          [leg.hip, toLocal(hipParent, hipRot, hipT.translation).rotation],
          [leg.knee, toLocal(kneeParent, kneeRot, kneeT.translation).rotation],
          [leg.ankle, toLocal(ankleParent, ankleRot, end).rotation],
        ];
        for (const [i, rotation] of locals) {
          const keys = rotKeys[i];
          const old = keys?.at(-1);
          if (!keys || !old) continue;
          if (i === leg.knee) kneeWorst = Math.max(kneeWorst, (angleBetween(old.value, rotation) * 180) / Math.PI);
          keys[keys.length - 1] = { frame, value: rotation };
        }
        const toeEnd = quatRotate(aim, carriedToe);
        missWorst = Math.max(missWorst, Math.abs(end[1] + toeEnd[1] - toeTarget[1]));
      }
    }
  });

  const length = frames.at(-1) ?? 0;
  let seam = 0;
  const tracks: { [joint: string]: Track } = {};
  target.joints.forEach((j, i) => {
    let rotation = rotKeys[i] ?? [];
    let translation = posKeys[i] ?? [];
    if (rotation.length === 0) return;
    if (options.loop) {
      const first = rotation[0]?.value;
      const last = rotation.at(-1)?.value;
      if (first && last) {
        const d = quatMul(quatInverse(first), last);
        seam = Math.max(seam, (2 * Math.atan2(Math.hypot(d[0], d[1], d[2]), Math.abs(d[3])) * 180) / Math.PI);
      }
      rotation = rotation.filter((key) => key.frame !== length);
      translation = translation.filter((key) => key.frame !== length);
    }
    tracks[j.name] = translation.length > 0 ? { rotation, translation } : { rotation };
  });

  return {
    clip: { frames: length, loop: options.loop, tracks, layers: [] },
    report: {
      mapped: matched.size,
      unmatchedTarget: target.joints.filter((_, i) => match[i] === null).map((j) => j.name),
      unmatchedSource: source.joints.filter((_, i) => !matched.has(i)).map((j) => j.name),
      hipScale,
      worstBoneDegrees: worstBone,
      worstBoneJoint: worstJoint,
      loopSeamDegrees: seam,
      legs: side ? legs.length : 0,
      legKneeDegrees: kneeWorst,
      legMissMetres: missWorst,
    },
  };
}
