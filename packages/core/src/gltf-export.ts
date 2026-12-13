// Writing a game file: the body's own .glb with our clips added as glTF animations (docs/DESIGN.md §6 step 2c; Joey,
// 2026-12-13: body and clips, the game dresses it from the package). Each clip — base and layers, as the tool shows it
// — is sampled at every frame of the 60 Hz clock and written as LINEAR keys: glTF's cubic spline interpolates each
// component on its own, so it can't carry our log-space curves (spec "Animation Samplers"). Channels target the
// joints' nodes by index; a joint node stored as a `matrix` is rewritten as translation, rotation and scale, the only
// form an animation can target (spec "Animation Channels"). New data goes after the file's own in its binary chunk.
import { CLIP_RATE, evaluateClip, type Clip } from "./clip.ts";
import type { Glb } from "./gltf.ts";
import type { Quat } from "./rotation.ts";
import type { Skeleton } from "./skeleton.ts";

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const FLOAT = 5126;

export type ExportClip = {
  /** The animation's name in the file — what a game plays it by. */
  readonly name: string;
  readonly clip: Clip;
};

type Json = { [key: string]: unknown };

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function list(json: Json, key: string): unknown[] {
  const value = json[key];
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`the model's ${key} is not a list`);
  return [...value];
}

/** A .glb container from its JSON and binary chunks (spec "GLB File Format": JSON padded with spaces, BIN with
 * zeros, each to 4 bytes). */
export function writeGlb(json: unknown, bin: Uint8Array): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = Math.ceil(text.byteLength / 4) * 4;
  const binLength = Math.ceil(bin.byteLength / 4) * 4;
  const total = 12 + 8 + jsonLength + (binLength > 0 ? 8 + binLength : 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.set(text, 20);
  out.fill(0x20, 20 + text.byteLength, 20 + jsonLength);
  if (binLength > 0) {
    const at = 20 + jsonLength;
    view.setUint32(at, binLength, true);
    view.setUint32(at + 4, CHUNK_BIN, true);
    out.set(bin, at + 8);
  }
  return out;
}

/** `glb` with `clips` added as animations of the joints of `skeleton` (read from that same file), each animation's
 * `extras` naming a borrowed clip's source and licence, and `note` put in the file's `extras` under
 * "animation-tool". Refuses a name already used by an animation in the file. */
export function exportClips(
  glb: Glb,
  skeleton: Skeleton,
  clips: readonly ExportClip[],
  note: { readonly [key: string]: unknown } = {},
): Uint8Array {
  if (!isRecord(glb.json)) throw new Error("the model's glTF is not an object");
  const json: Json = { ...glb.json };
  const extras = json["extras"];
  json["extras"] = { ...(isRecord(extras) ? extras : {}), "animation-tool": note };
  const nodes = list(json, "nodes");
  const buffers = list(json, "buffers");
  const views = list(json, "bufferViews");
  const accessors = list(json, "accessors");
  const animations = list(json, "animations");
  const first = buffers[0];
  if (buffers.length > 0 && (!isRecord(first) || first["uri"] !== undefined))
    throw new Error("the model's first buffer is not the .glb's own binary chunk");
  const names = new Set(animations.map((a) => (isRecord(a) ? a["name"] : undefined)));
  for (const { name } of clips) {
    if (name.trim() === "") throw new Error("an exported clip needs a name");
    if (names.has(name)) throw new Error(`the file already has an animation "${name}"`);
    names.add(name);
  }

  // Joint nodes as TRS: the only form a channel can target.
  for (const joint of skeleton.joints) {
    const node = nodes[joint.node];
    if (!isRecord(node)) throw new Error(`joint "${joint.name}"'s node ${joint.node} is not in the file`);
    if (node["matrix"] === undefined) continue;
    nodes[joint.node] = {
      ...Object.fromEntries(Object.entries(node).filter(([key]) => key !== "matrix")),
      translation: [...joint.restTranslation],
      rotation: [...joint.restRotation],
      scale: [...joint.restScale],
    };
  }

  const old = glb.bin ?? new Uint8Array(0);
  const parts: Uint8Array[] = [old];
  let length = Math.ceil(old.byteLength / 4) * 4;
  if (length > old.byteLength) parts.push(new Uint8Array(length - old.byteLength));
  const add = (values: readonly number[], type: "SCALAR" | "VEC3" | "VEC4", count: number, bounds: boolean): number => {
    const data = new Float32Array(values);
    const bytes = new Uint8Array(data.buffer);
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.byteLength });
    parts.push(bytes);
    length += bytes.byteLength; // whole floats: stays a multiple of 4
    const accessor: Json = { bufferView: views.length - 1, componentType: FLOAT, count, type };
    if (bounds) {
      // An animation's input needs its min and max (spec "Accessors": required for sampler input).
      accessor["min"] = [Math.min(...values)];
      accessor["max"] = [Math.max(...values)];
    }
    accessors.push(accessor);
    return accessors.length - 1;
  };

  for (const { name, clip } of clips) {
    const frames = Array.from({ length: clip.frames + 1 }, (_, f) => f);
    const times = add(
      frames.map((f) => f / CLIP_RATE),
      "SCALAR",
      frames.length,
      true,
    );
    const poses = frames.map((f) => evaluateClip(clip, skeleton, f));
    const samplers: Json[] = [];
    const channels: Json[] = [];
    for (const joint of skeleton.joints) {
      if (poses[0]?.rotations[joint.name]) {
        // Each key on the same side as the one before (q and −q are one turn), so LINEAR goes the short way.
        let prev: Quat | null = null;
        const values = poses.flatMap((p) => {
          let q = p.rotations[joint.name] ?? joint.restRotation;
          if (prev && q[0] * prev[0] + q[1] * prev[1] + q[2] * prev[2] + q[3] * prev[3] < 0)
            q = [-q[0], -q[1], -q[2], -q[3]];
          prev = q;
          return [...q];
        });
        samplers.push({ input: times, output: add(values, "VEC4", frames.length, false), interpolation: "LINEAR" });
        channels.push({ sampler: samplers.length - 1, target: { node: joint.node, path: "rotation" } });
      }
      if (poses[0]?.translations[joint.name]) {
        const values = poses.flatMap((p) => p.translations[joint.name] ?? joint.restTranslation);
        samplers.push({ input: times, output: add(values, "VEC3", frames.length, false), interpolation: "LINEAR" });
        channels.push({ sampler: samplers.length - 1, target: { node: joint.node, path: "translation" } });
      }
    }
    if (channels.length === 0) throw new Error(`clip "${name}" moves no joint`);
    const animation: Json = { name, samplers, channels };
    if (clip.source) animation["extras"] = { source: { ...clip.source } };
    animations.push(animation);
  }

  const bin = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    bin.set(part, at);
    at += part.byteLength;
  }
  const buffer = isRecord(first) ? { ...first, byteLength: length } : { byteLength: length };
  json["nodes"] = nodes;
  json["buffers"] = [buffer, ...buffers.slice(1)];
  json["bufferViews"] = views;
  json["accessors"] = accessors;
  json["animations"] = animations;
  return writeGlb(json, bin);
}
