// A clip: keys per joint on a 60 Hz frame clock, and how to sample it between them (skill animation-systems §1, §3).
// Rotation keys are local rotations, interpolated as Hermite curves in log space; position keys (a joint that travels,
// like the hips) as Hermite curves per axis. Tangents are Catmull-Rom — the mean of the two neighbouring slopes —
// clamped monotone per component, so a joint coming to rest at a key doesn't overshoot it and swing back (Holden,
// "Cubic Interpolation of Quaternions"). Frames are whole numbers; sampling takes any time in frames.
import { quatAbs, quatExp, quatInverse, quatLog, quatMul, quatNormalize, type Quat, type Vec3 } from "./rotation.ts";

/** Frames per second of every clip: the floor for processing motion (Holden, "Let's talk about Animation Quality"). */
export const CLIP_RATE = 60;

export type Key<T> = { readonly frame: number; readonly value: T };

export type Track = {
  /** Local rotation keys, in frame order, at most one per frame. */
  readonly rotation?: readonly Key<Quat>[];
  /** Local translation keys (metres, the parent's space), in frame order, at most one per frame. */
  readonly translation?: readonly Key<Vec3>[];
};

export type Clip = {
  /** Length in frames: the clip runs from frame 0 to `frames`. */
  readonly frames: number;
  /** A looping clip's frame `frames` is its frame 0 again: the last key leads on into the first. */
  readonly loop: boolean;
  readonly tracks: { readonly [joint: string]: Track };
  /** Where the clip's base came from when it isn't ours: file, clip name and licence, shown with it (README: borrowed
   * clips are labelled and replaced by our own over time). */
  readonly source?: { readonly file: string; readonly clip: string; readonly licence: string };
};

type Numbers = readonly number[];

/** Hermite basis on x in [0, 1]: start value, end value, start tangent, end tangent. */
function hermite(x: number): [number, number, number, number] {
  const x2 = x * x;
  const x3 = x2 * x;
  return [2 * x3 - 3 * x2 + 1, 3 * x2 - 2 * x3, x3 - 2 * x2 + x, x3 - x2];
}

/** The per-frame tangent at a key between slopes `before` and `after` (per frame), clamped monotone per component: 0
 * where the slopes change sign or one is flat, otherwise at most 3× the smaller slope's size. */
function tangent(before: Numbers | null, after: Numbers | null): number[] {
  if (!before || !after) return (before ?? after ?? []).map(() => 0); // an end that doesn't loop holds still
  return before.map((b, i) => {
    const a = after[i] ?? 0;
    if (b * a <= 0) return 0;
    const mean = (b + a) / 2;
    const limit = 3 * Math.min(Math.abs(b), Math.abs(a));
    return Math.sign(mean) * Math.min(Math.abs(mean), limit);
  });
}

/** The keys a sample at `t` needs: the segment's two keys and one more on each side (null past a non-looping end),
 * with their frames unwrapped around a loop so they increase. */
function neighbours<T>(keys: readonly Key<T>[], t: number, clip: Clip) {
  const n = keys.length;
  const at = (i: number): Key<T> | null => {
    if (!clip.loop && (i < 0 || i >= n)) return null;
    const wraps = Math.floor(i / n);
    const k = keys[i - wraps * n];
    return k ? { frame: k.frame + wraps * clip.frames, value: k.value } : null;
  };
  let i = keys.findIndex((k) => k.frame > t) - 1; // the key at or before t
  if (i === -2) i = n - 1; // past the last key
  return { prev: at(i - 1), k0: at(i), k1: at(i + 1), next: at(i + 2) };
}

/** Where `t` falls in the clip: wrapped into [0, frames) for a loop, held at the ends otherwise. */
function clipTime(clip: Clip, t: number): number {
  if (clip.loop) return ((t % clip.frames) + clip.frames) % clip.frames;
  return Math.min(Math.max(t, 0), clip.frames);
}

/** The rotation of `keys` at frame `t`. */
export function sampleRotation(keys: readonly Key<Quat>[], clip: Clip, t: number): Quat {
  const first = keys[0];
  if (!first) throw new Error("a rotation track has no keys");
  if (keys.length === 1) return first.value;
  t = clipTime(clip, t);
  const { prev, k0, k1, next } = neighbours(keys, t, clip);
  if (!k0) return first.value; // before the first key of a clip that doesn't loop
  if (!k1) return k0.value; // after the last
  const slope = (a: Key<Quat>, b: Key<Quat>): Vec3 => {
    const d = quatLog(quatAbs(quatMul(b.value, quatInverse(a.value))));
    const h = b.frame - a.frame;
    return [(2 * d[0]) / h, (2 * d[1]) / h, (2 * d[2]) / h];
  };
  const s01 = slope(k0, k1);
  const v0 = tangent(prev ? slope(prev, k0) : null, s01);
  const v1 = tangent(s01, next ? slope(k1, next) : null);
  const h = k1.frame - k0.frame;
  const [, w1, w2, w3] = hermite((t - k0.frame) / h);
  const v = [0, 1, 2].map((c) => (w1 * (s01[c] ?? 0) * h + w2 * (v0[c] ?? 0) * h + w3 * (v1[c] ?? 0) * h) / 2);
  return quatNormalize(quatMul(quatExp([v[0] ?? 0, v[1] ?? 0, v[2] ?? 0]), k0.value)) ?? k0.value;
}

/** The translation of `keys` at frame `t`. */
export function sampleTranslation(keys: readonly Key<Vec3>[], clip: Clip, t: number): Vec3 {
  const first = keys[0];
  if (!first) throw new Error("a translation track has no keys");
  if (keys.length === 1) return first.value;
  t = clipTime(clip, t);
  const { prev, k0, k1, next } = neighbours(keys, t, clip);
  if (!k0) return first.value;
  if (!k1) return k0.value;
  const slope = (a: Key<Vec3>, b: Key<Vec3>): Vec3 => {
    const h = b.frame - a.frame;
    return [(b.value[0] - a.value[0]) / h, (b.value[1] - a.value[1]) / h, (b.value[2] - a.value[2]) / h];
  };
  const s01 = slope(k0, k1);
  const v0 = tangent(prev ? slope(prev, k0) : null, s01);
  const v1 = tangent(s01, next ? slope(k1, next) : null);
  const h = k1.frame - k0.frame;
  const [w0, w1, w2, w3] = hermite((t - k0.frame) / h);
  const at = (c: 0 | 1 | 2) => w0 * k0.value[c] + w1 * k1.value[c] + (w2 * (v0[c] ?? 0) + w3 * (v1[c] ?? 0)) * h;
  return [at(0), at(1), at(2)];
}

/** Every tracked joint's local rotation and translation at frame `t`. */
export function sampleClip(clip: Clip, t: number) {
  const rotations: { [joint: string]: Quat } = {};
  const translations: { [joint: string]: Vec3 } = {};
  for (const [joint, track] of Object.entries(clip.tracks)) {
    if (track.rotation?.length) rotations[joint] = sampleRotation(track.rotation, clip, t);
    if (track.translation?.length) translations[joint] = sampleTranslation(track.translation, clip, t);
  }
  return { rotations, translations };
}

/** `keys` with `value` at `frame`, replacing a key already there, in frame order. */
export function withKey<T>(keys: readonly Key<T>[], frame: number, value: T): Key<T>[] {
  return [...keys.filter((k) => k.frame !== frame), { frame, value }].toSorted((a, b) => a.frame - b.frame);
}

/** What is wrong with `clip`, one line each; empty when nothing is. */
export function clipProblems(clip: Clip): string[] {
  const problems: string[] = [];
  if (!Number.isInteger(clip.frames) || clip.frames < 1)
    problems.push(`the clip's length ${clip.frames} is not a whole number of frames above 0`);
  for (const [joint, track] of Object.entries(clip.tracks)) {
    for (const [what, keys] of [
      ["rotation", track.rotation ?? []],
      ["translation", track.translation ?? []],
    ] as const) {
      let last = -1;
      for (const k of keys) {
        if (!Number.isInteger(k.frame) || k.frame < 0 || k.frame > clip.frames)
          problems.push(`${joint}'s ${what} key at ${k.frame} is not a frame of the clip`);
        if (k.frame <= last) problems.push(`${joint}'s ${what} keys are not in frame order at ${k.frame}`);
        last = k.frame;
        if (!k.value.every(Number.isFinite)) problems.push(`${joint}'s ${what} key at ${k.frame} is not a number`);
      }
      if (clip.loop && keys.some((k) => k.frame === clip.frames))
        problems.push(`${joint}'s ${what} has a key at frame ${clip.frames}, which a loop shares with frame 0`);
    }
  }
  return problems;
}
