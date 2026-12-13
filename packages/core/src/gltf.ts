// Reading a model file: the glTF 2.0 binary container (.glb) and the skeleton its skins name, straight from the file —
// its own joint names and node indices, which an exported animation targets (Khronos glTF 2.0 specification, "GLB
// File Format Specification", "Nodes and Hierarchy", "Skins", "Animation Channels"). Read here rather than from a
// renderer's loaded scene, which may rename nodes (three.js strips `.` `:` `/` `[` `]` and spaces).
import { quatNormalize, type Quat, type Vec3 } from "./rotation.ts";
import { compose, IDENTITY, skeletonProblems, type Joint, type Skeleton, type Transform } from "./skeleton.ts";

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"
const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;
/** How far a matrix's last row may be from (0, 0, 0, 1) and still be the affine matrix the spec requires: float32
 * values written as decimals carry about 7 significant digits. */
const MATRIX_EPSILON = 1e-6;

export type Glb = { readonly json: unknown; readonly bin: Uint8Array | null };

/** The JSON and binary chunks of a .glb; throws saying what breaks the container's rules. */
export function readGlb(bytes: Uint8Array): Glb {
  if (bytes.byteLength < HEADER_BYTES) throw new Error("the file is too short to be a .glb");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new Error("not a .glb file (it does not start with glTF)");
  const version = view.getUint32(4, true);
  if (version !== GLB_VERSION) throw new Error(`.glb container version ${version} — this tool reads version 2`);
  const length = view.getUint32(8, true);
  if (length > bytes.byteLength) throw new Error(`the .glb says ${length} bytes but the file has ${bytes.byteLength}`);

  let json: unknown;
  let bin: Uint8Array | null = null;
  let index = 0;
  for (let at = HEADER_BYTES; at < length; index += 1) {
    if (at + CHUNK_HEADER_BYTES > length) throw new Error(`chunk ${index} of the .glb is cut off`);
    const chunkLength = view.getUint32(at, true);
    const type = view.getUint32(at + 4, true);
    const start = at + CHUNK_HEADER_BYTES;
    if (chunkLength % 4 !== 0) throw new Error(`chunk ${index} of the .glb is not a multiple of 4 bytes long`);
    if (start + chunkLength > length) throw new Error(`chunk ${index} of the .glb runs past its end`);
    const data = bytes.subarray(start, start + chunkLength);
    if (index === 0) {
      if (type !== CHUNK_JSON) throw new Error("the .glb's first chunk is not its JSON");
      try {
        json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
      } catch (error) {
        throw new Error(`the .glb's JSON does not read: ${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        });
      }
    } else if (type === CHUNK_JSON) throw new Error("the .glb has a second JSON chunk");
    else if (type === CHUNK_BIN) {
      if (index !== 1) throw new Error("the .glb's binary chunk is not its second chunk");
      bin = data;
    }
    // Chunks of other types are allowed and outside the spec's scope: skipped.
    at = start + chunkLength;
  }
  if (index === 0) throw new Error("the .glb has no chunks");
  return { json, bin };
}

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteList(value: unknown): value is readonly number[] {
  return Array.isArray(value) && value.every((n) => Number.isFinite(n));
}

function numbers(value: unknown, length: number, fallback: readonly number[], what: string): readonly number[] {
  if (value === undefined) return fallback;
  if (!isFiniteList(value) || value.length !== length) throw new Error(`${what} is not ${length} numbers`);
  return value;
}

function vec3(value: unknown, fallback: Vec3, what: string): Vec3 {
  const [x = 0, y = 0, z = 0] = numbers(value, 3, fallback, what);
  return [x, y, z];
}

/** Translation, rotation and scale of a matrix with no shear (glTF's rule for a node's `matrix`). `m` is column-major,
 * as glTF stores it. A negative determinant is a mirror, carried as a negative X scale. */
function decomposeMatrix(m: readonly number[], what: string): Transform {
  const [m0 = 0, m1 = 0, m2 = 0, m3 = 0, m4 = 0, m5 = 0, m6 = 0, m7 = 0] = m;
  const [m8 = 0, m9 = 0, m10 = 0, m11 = 0, m12 = 0, m13 = 0, m14 = 0, m15 = 0] = m.slice(8);
  if (Math.abs(m3) > MATRIX_EPSILON || Math.abs(m7) > MATRIX_EPSILON || Math.abs(m11) > MATRIX_EPSILON)
    throw new Error(`${what}'s matrix has a projection in its last row`);
  if (Math.abs(m15 - 1) > MATRIX_EPSILON) throw new Error(`${what}'s matrix does not end in 1`);
  let sx = Math.hypot(m0, m1, m2);
  const sy = Math.hypot(m4, m5, m6);
  const sz = Math.hypot(m8, m9, m10);
  if (sx === 0 || sy === 0 || sz === 0) throw new Error(`${what}'s matrix has a column of zeros`);
  const det = m0 * (m5 * m10 - m6 * m9) - m4 * (m1 * m10 - m2 * m9) + m8 * (m1 * m6 - m2 * m5);
  if (det < 0) sx = -sx;
  // Rotation matrix entries r_row_col: each column divided by its scale.
  const r00 = m0 / sx;
  const r10 = m1 / sx;
  const r20 = m2 / sx;
  const r01 = m4 / sy;
  const r11 = m5 / sy;
  const r21 = m6 / sy;
  const r02 = m8 / sz;
  const r12 = m9 / sz;
  const r22 = m10 / sz;
  // Shepperd's method: divide by the largest of the four candidates, so no division is by a value near zero.
  const trace = r00 + r11 + r22;
  let q: Quat;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    q = [(r21 - r12) * s, (r02 - r20) * s, (r10 - r01) * s, 0.25 / s];
  } else if (r00 > r11 && r00 > r22) {
    const s = 2 * Math.sqrt(1 + r00 - r11 - r22);
    q = [0.25 * s, (r01 + r10) / s, (r02 + r20) / s, (r21 - r12) / s];
  } else if (r11 > r22) {
    const s = 2 * Math.sqrt(1 + r11 - r00 - r22);
    q = [(r01 + r10) / s, 0.25 * s, (r12 + r21) / s, (r02 - r20) / s];
  } else {
    const s = 2 * Math.sqrt(1 + r22 - r00 - r11);
    q = [(r02 + r20) / s, (r12 + r21) / s, 0.25 * s, (r10 - r01) / s];
  }
  const rotation = quatNormalize(q);
  if (!rotation) throw new Error(`${what}'s matrix holds no rotation`);
  return { translation: [m12, m13, m14], rotation, scale: [sx, sy, sz] };
}

/** A node's local transform: its matrix decomposed, or its TRS with the spec's defaults. */
function nodeTransform(node: { readonly [key: string]: unknown }, what: string): Transform {
  if (node["matrix"] !== undefined) {
    const m = numbers(node["matrix"], 16, [], `${what}'s matrix`);
    return decomposeMatrix(m, what);
  }
  const translation = vec3(node["translation"], [0, 0, 0], `${what}'s translation`);
  const scale = vec3(node["scale"], [1, 1, 1], `${what}'s scale`);
  // The spec requires unit rotations "within the margin of floating-point precision"; normalised here so float32
  // values written as decimals meet the core's tighter check.
  const rotation = quatNormalize(numbers(node["rotation"], 4, [0, 0, 0, 1], `${what}'s rotation`));
  if (!rotation) throw new Error(`${what}'s rotation has no length`);
  return { translation, rotation, scale };
}

function indexList(value: unknown, count: number, what: string): readonly number[] {
  if (!isFiniteList(value) || !value.every((i) => Number.isInteger(i) && i >= 0 && i < count))
    throw new Error(`${what} is not a list of node indices`);
  return value;
}

/** One sampled channel of a glTF animation: key times in seconds and a value per key (4 numbers for rotation, 3 for
 * translation), with the sampler's interpolation. */
export type GltfChannel = {
  readonly node: number;
  readonly path: "rotation" | "translation";
  readonly interpolation: string;
  readonly times: readonly number[];
  readonly values: readonly (readonly number[])[];
};

export type GltfAnimation = { readonly name: string; readonly channels: readonly GltfChannel[] };

const FLOAT = 5126; // glTF componentType for 32-bit floats
const COMPONENTS: { readonly [type: string]: number } = { SCALAR: 1, VEC3: 3, VEC4: 4 };

/** The values of a float accessor, one list per element (glTF "Accessors": byteStride, byteOffset). */
function accessorValues(json: { readonly [key: string]: unknown }, bin: Uint8Array, index: unknown): number[][] {
  const accessors = Array.isArray(json["accessors"]) ? json["accessors"] : [];
  const views = Array.isArray(json["bufferViews"]) ? json["bufferViews"] : [];
  const acc: unknown = typeof index === "number" ? accessors[index] : undefined;
  if (!isRecord(acc)) throw new Error(`accessor ${String(index)} is missing`);
  if (acc["sparse"] !== undefined)
    throw new Error(`accessor ${String(index)} is sparse, which this reader doesn't read`);
  if (acc["componentType"] !== FLOAT) throw new Error(`accessor ${String(index)} is not 32-bit floats`);
  const size = typeof acc["type"] === "string" ? COMPONENTS[acc["type"]] : undefined;
  const count = acc["count"];
  const view: unknown = typeof acc["bufferView"] === "number" ? views[acc["bufferView"]] : undefined;
  if (!size || typeof count !== "number" || !isRecord(view)) throw new Error(`accessor ${String(index)} can't be read`);
  const offset = Number(view["byteOffset"] ?? 0) + Number(acc["byteOffset"] ?? 0);
  const stride = typeof view["byteStride"] === "number" ? view["byteStride"] : size * 4;
  const data = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out: number[][] = [];
  for (let i = 0; i < count; i += 1) {
    const element: number[] = [];
    for (let c = 0; c < size; c += 1) element.push(data.getFloat32(offset + i * stride + c * 4, true));
    out.push(element);
  }
  return out;
}

/** Every animation of a glTF document, its rotation and translation channels read out (scale and morph weights are
 * left: our clips key rotations, and positions of joints that travel). */
export function animationsFromGltf(glb: Glb): GltfAnimation[] {
  const json = glb.json;
  if (!isRecord(json)) throw new Error("the model's glTF is not an object");
  if (!glb.bin) throw new Error("the .glb has no binary chunk to read animations from");
  const bin = glb.bin;
  const animations = Array.isArray(json["animations"]) ? json["animations"] : [];
  return animations.map((anim: unknown, a) => {
    if (!isRecord(anim) || !Array.isArray(anim["channels"]) || !Array.isArray(anim["samplers"]))
      throw new Error(`animation ${a} has no channels or samplers`);
    const samplers: unknown[] = anim["samplers"];
    const channels: GltfChannel[] = [];
    for (const channel of anim["channels"]) {
      const target = isRecord(channel) ? channel["target"] : undefined;
      if (!isRecord(channel) || !isRecord(target)) throw new Error(`animation ${a} has a channel without a target`);
      const path = target["path"];
      if (path !== "rotation" && path !== "translation") continue;
      const sampler: unknown = typeof channel["sampler"] === "number" ? samplers[channel["sampler"]] : undefined;
      if (!isRecord(sampler) || typeof target["node"] !== "number") throw new Error(`animation ${a} has a bad channel`);
      channels.push({
        node: target["node"],
        path,
        interpolation: typeof sampler["interpolation"] === "string" ? sampler["interpolation"] : "LINEAR",
        times: accessorValues(json, bin, sampler["input"]).map((t) => t[0] ?? 0),
        values: accessorValues(json, bin, sampler["output"]),
      });
    }
    return { name: typeof anim["name"] === "string" ? anim["name"] : `animation ${a}`, channels };
  });
}

/** The skeleton of a glTF document: every node a skin names as a joint, in the order a depth-first walk of the
 * scene meets them (so parents come first), each parented to the nearest joint above it. The scene walked is the one
 * the file names as its scene, else the first — the one three.js's loader shows. */
export function skeletonFromGltf(json: unknown): Skeleton {
  if (!isRecord(json)) throw new Error("the model's glTF is not an object");
  const nodes = Array.isArray(json["nodes"]) ? json["nodes"] : [];
  const skins = Array.isArray(json["skins"]) ? json["skins"] : [];
  if (skins.length === 0) throw new Error("the model has no skin, so no skeleton to animate");
  const jointNodes = new Set<number>();
  skins.forEach((skin, s) => {
    if (!isRecord(skin)) throw new Error(`skin ${s} is not an object`);
    for (const n of indexList(skin["joints"], nodes.length, `skin ${s}'s joints`)) jointNodes.add(n);
  });

  const scenes = Array.isArray(json["scenes"]) ? json["scenes"] : [];
  const sceneIndex = json["scene"] ?? 0;
  const scene: unknown = typeof sceneIndex === "number" ? scenes[sceneIndex] : undefined;
  if (!isRecord(scene)) throw new Error("the model has no scene to show");

  const joints: Joint[] = [];
  const seen = new Set<number>();
  const walk = (n: number, parent: number, above: Transform): void => {
    if (seen.has(n)) throw new Error(`node ${n} is reached twice — the node hierarchy is not a set of trees`);
    seen.add(n);
    const node: unknown = nodes[n];
    if (!isRecord(node)) throw new Error(`node ${n} is not an object`);
    const local = nodeTransform(node, `node ${n}`);
    const children =
      node["children"] === undefined ? [] : indexList(node["children"], nodes.length, `node ${n}'s children`);
    if (jointNodes.has(n)) {
      joints.push({
        name: typeof node["name"] === "string" ? node["name"] : "",
        node: n,
        parent,
        between: above,
        restTranslation: local.translation,
        restRotation: local.rotation,
        restScale: local.scale,
      });
      const self = joints.length - 1;
      for (const child of children) walk(child, self, IDENTITY);
    } else for (const child of children) walk(child, parent, compose(above, local));
  };
  for (const root of indexList(scene["nodes"] ?? [], nodes.length, "the scene's nodes")) walk(root, -1, IDENTITY);

  const outside = [...jointNodes].filter((n) => !seen.has(n));
  if (outside.length > 0) throw new Error(`joint node(s) ${outside.join(", ")} are not in the scene shown`);
  const skeleton: Skeleton = { joints };
  const problems = skeletonProblems(skeleton);
  if (problems.length > 0) throw new Error(problems.join("; "));
  return skeleton;
}
