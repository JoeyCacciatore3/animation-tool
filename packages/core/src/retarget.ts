// A clip from another skeleton brought onto ours (docs/DESIGN.md §4; skill animation-systems §2, blender-game-characters
// §2): joints matched by name; each joint's motion taken as its turn in world space away from the source's rest
// pose, and given to our joint after first aligning our bone to point where the source's rest bone points — so a
// source in a T-pose at rest and ours in an A-pose still end up with arms in the same places, and differences in
// each joint's local axes don't matter. A joint that travels (the hips) moves by the source's displacement scaled by
// the ratio of hip heights. Keys land where the source's keys are, on our 60 Hz frame clock.
import { CLIP_RATE, type Clip, type Key, type Track } from "./clip.ts";
import type { GltfAnimation, GltfChannel } from "./gltf.ts";
import {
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
};

export type RetargetReport = {
  readonly mapped: number;
  /** Our joints with no joint of the same name in the source: they stay at rest. */
  readonly unmatchedTarget: readonly string[];
  /** Source joints we have no joint for (fingertip ends and the like). */
  readonly unmatchedSource: readonly string[];
  readonly hipScale: number;
  /** Largest angle in degrees between a source bone's direction and ours at a key — 0 when the transfer is exact. */
  readonly worstBoneDegrees: number;
  readonly worstBoneJoint: string;
  /** Angle in degrees between a loop's last pose and its first, over all joints — a seam the source already had. */
  readonly loopSeamDegrees: number;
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

function angleDeg(a: Vec3, b: Vec3): number {
  const d = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  return (Math.acos(d) * 180) / Math.PI;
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

  // Rest: both skeletons' world transforms, and per joint the turn that points our rest bone along the source's.
  const srcRest = forwardKinematics(source, { rotations: {} });
  const tgtRest = forwardKinematics(target, { rotations: {} });
  const tgtChild = chainChild(target, (c) => match[c] !== null);
  const align: Quat[] = [];
  target.joints.forEach((j, i) => {
    const s = match[i] ?? null;
    const c = tgtChild[i] ?? null;
    const sc = c === null ? null : (match[c] ?? null);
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
      if (travel.has(j.name)) {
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
    // Faithfulness: every matched bone with a matched chain child points where the source's does.
    target.joints.forEach((_, i) => {
      const c = tgtChild[i] ?? null;
      const s = match[i] ?? null;
      const sc = c === null ? null : (match[c] ?? null);
      if (c === null || s === null || sc === null) return;
      if (travel.has(target.joints[c]?.name ?? "")) return; // a link to a travelling joint is not a rigid bone
      const ours = unit(sub(world[c]?.translation ?? [0, 0, 0], world[i]?.translation ?? [0, 0, 0]));
      const theirs = unit(sub(src[sc]?.translation ?? [0, 0, 0], src[s]?.translation ?? [0, 0, 0]));
      const off = angleDeg(ours, theirs);
      if (off > worstBone) {
        worstBone = off;
        worstJoint = target.joints[i]?.name ?? "";
      }
    });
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
    clip: { frames: length, loop: options.loop, tracks },
    report: {
      mapped: matched.size,
      unmatchedTarget: target.joints.filter((_, i) => match[i] === null).map((j) => j.name),
      unmatchedSource: source.joints.filter((_, i) => !matched.has(i)).map((j) => j.name),
      hipScale,
      worstBoneDegrees: worstBone,
      worstBoneJoint: worstJoint,
      loopSeamDegrees: seam,
    },
  };
}
