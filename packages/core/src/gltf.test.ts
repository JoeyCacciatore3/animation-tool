import { describe, expect, it } from "vitest";
import { readGlb, skeletonFromGltf } from "./gltf.ts";
import type { Quat, Vec3 } from "./rotation.ts";
import { forwardKinematics } from "./skeleton.ts";

type Chunk = { readonly type: number; readonly data: Uint8Array };
const JSON_TYPE = 0x4e4f534a;
const BIN_TYPE = 0x004e4942;

function jsonChunk(json: unknown): Chunk {
  const text = JSON.stringify(json);
  // Padded with spaces to a multiple of 4, as the spec allows for the JSON chunk.
  return { type: JSON_TYPE, data: new TextEncoder().encode(text + " ".repeat((4 - (text.length % 4)) % 4)) };
}

/** A .glb of `chunks`; `lengthOverride` writes a different total length into the header. */
function glb(chunks: readonly Chunk[], { version = 2, magic = 0x46546c67, lengthOverride = -1 } = {}): Uint8Array {
  const total = 12 + chunks.reduce((sum, c) => sum + 8 + c.data.byteLength, 0);
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, magic, true);
  view.setUint32(4, version, true);
  view.setUint32(8, lengthOverride >= 0 ? lengthOverride : total, true);
  let at = 12;
  for (const chunk of chunks) {
    view.setUint32(at, chunk.data.byteLength, true);
    view.setUint32(at + 4, chunk.type, true);
    bytes.set(chunk.data, at + 8);
    at += 8 + chunk.data.byteLength;
  }
  return bytes;
}

describe("readGlb", () => {
  it("reads the JSON chunk and the binary chunk, skipping chunks of other types", () => {
    const bin = new Uint8Array([1, 2, 3, 4]);
    const other = { type: 0x12345678, data: new Uint8Array(4) };
    const read = readGlb(glb([jsonChunk({ asset: { version: "2.0" } }), { type: BIN_TYPE, data: bin }, other]));
    expect(read.json).toEqual({ asset: { version: "2.0" } });
    expect([...(read.bin ?? [])]).toEqual([1, 2, 3, 4]);
  });

  it("reads a file with no binary chunk", () => {
    expect(readGlb(glb([jsonChunk({ a: 1 })])).bin).toBeNull();
  });

  it("refuses what breaks the container's rules, saying which", () => {
    const json = jsonChunk({ a: 1 });
    expect(() => readGlb(new Uint8Array(4))).toThrow(/too short/);
    expect(() => readGlb(glb([json], { magic: 0 }))).toThrow(/not a \.glb/);
    expect(() => readGlb(glb([json], { version: 1 }))).toThrow(/version 1/);
    expect(() => readGlb(glb([json], { lengthOverride: 1000 }))).toThrow(/says 1000 bytes/);
    expect(() => readGlb(glb([{ type: BIN_TYPE, data: new Uint8Array(4) }]))).toThrow(/first chunk is not its JSON/);
    expect(() => readGlb(glb([{ type: JSON_TYPE, data: new Uint8Array(3) }]))).toThrow(/multiple of 4/);
    expect(() => readGlb(glb([json, json]))).toThrow(/second JSON chunk/);
    expect(() => readGlb(glb([{ type: JSON_TYPE, data: new TextEncoder().encode("{oops   ") }]))).toThrow(
      /JSON does not read/,
    );
    expect(() => readGlb(glb([]))).toThrow(/no chunks/);
  });
});

// ----- glTF's own definition of a node's place, computed independently of the core's composition -----

type Mat = number[]; // 4×4, row-major as the spec prints it

/** The spec's local matrix from TRS ("Transformations"). */
function trsMatrix(t: Vec3, r: Quat, s: Vec3): Mat {
  const [x, y, z, w] = r;
  return [
    s[0] * (1 - 2 * (y * y + z * z)),
    s[1] * 2 * (x * y - z * w),
    s[2] * 2 * (x * z + y * w),
    t[0],
    s[0] * 2 * (x * y + z * w),
    s[1] * (1 - 2 * (x * x + z * z)),
    s[2] * 2 * (y * z - x * w),
    t[1],
    s[0] * 2 * (x * z - y * w),
    s[1] * 2 * (y * z + x * w),
    s[2] * (1 - 2 * (x * x + y * y)),
    t[2],
    0,
    0,
    0,
    1,
  ];
}

function mul(a: Mat, b: Mat): Mat {
  const out: Mat = [];
  for (let row = 0; row < 4; row += 1)
    for (let col = 0; col < 4; col += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += (a[row * 4 + k] ?? 0) * (b[k * 4 + col] ?? 0);
      out.push(sum);
    }
  return out;
}

/** Row-major to glTF's column-major `matrix` array. */
function columnMajor(m: Mat): number[] {
  const out: number[] = [];
  for (let col = 0; col < 4; col += 1) for (let row = 0; row < 4; row += 1) out.push(m[row * 4 + col] ?? 0);
  return out;
}

const QUARTER_X: Quat = [Math.SQRT1_2, 0, 0, Math.SQRT1_2]; // Blender's Z-up to glTF's Y-up armature turn
const TILT: Quat = [0.1, 0.3, -0.2, Math.sqrt(1 - 0.01 - 0.09 - 0.04)]; // unit

/** A rig as Blender exports one: an armature node turned and scaled to centimetres above the hips, a non-joint node
 * between hips and thigh, a mesh beside them, and joint names with the dots three.js would strip. */
type Node = { readonly [key: string]: unknown };

function blenderLike(): { readonly [key: string]: unknown; readonly nodes: readonly Node[] } {
  return {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { name: "Armature", rotation: QUARTER_X, scale: [0.01, 0.01, 0.01], children: [1, 4] },
      { name: "hips", translation: [0, 0, 100], rotation: TILT, children: [2] },
      { name: "holder", translation: [5, 0, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2], children: [3] },
      { name: "thigh.L", translation: [0, -45, 0] },
      { name: "Body", mesh: 0, skin: 0 },
    ],
    skins: [{ joints: [1, 3] }],
  };
}

/** The rig with node `index` replaced by `node`. */
function withNode(index: number, node: Node): { readonly [key: string]: unknown } {
  const json = blenderLike();
  return { ...json, nodes: json.nodes.map((n, i) => (i === index ? node : n)) };
}

function translationOf(m: Mat): Vec3 {
  return [m[3] ?? Number.NaN, m[7] ?? Number.NaN, m[11] ?? Number.NaN];
}

describe("skeletonFromGltf", () => {
  it("reads the skins' joints with the file's own names and nodes, parents first", () => {
    const skeleton = skeletonFromGltf(blenderLike());
    expect(skeleton.joints.map((j) => [j.name, j.node, j.parent])).toEqual([
      ["hips", 1, -1],
      ["thigh.L", 3, 0],
    ]);
  });

  it("places the joints where glTF's node hierarchy puts them, through the nodes that aren't joints", () => {
    const json = blenderLike();
    const skeleton = skeletonFromGltf(json);
    const world = forwardKinematics(skeleton, { rotations: {} });
    const armature = trsMatrix([0, 0, 0], QUARTER_X, [0.01, 0.01, 0.01]);
    const hips = mul(armature, trsMatrix([0, 0, 100], TILT, [1, 1, 1]));
    const thigh = mul(
      mul(hips, trsMatrix([5, 0, 0], [0, 0, Math.SQRT1_2, Math.SQRT1_2], [1, 1, 1])),
      trsMatrix([0, -45, 0], [0, 0, 0, 1], [1, 1, 1]),
    );
    for (const [joint, expected] of [
      [0, translationOf(hips)],
      [1, translationOf(thigh)],
    ] as const)
      expected.forEach((value, axis) => expect(world[joint]?.translation[axis]).toBeCloseTo(value, 12));
  });

  it("reads a joint stored as a matrix as the same translation, rotation and scale", () => {
    const t: Vec3 = [1, 2, 3];
    const s: Vec3 = [2, 3, 4];
    const json = withNode(3, { name: "thigh.L", matrix: columnMajor(trsMatrix(t, TILT, s)) });
    const thigh = skeletonFromGltf(json).joints[1];
    t.forEach((v, i) => expect(thigh?.restTranslation[i]).toBeCloseTo(v, 12));
    s.forEach((v, i) => expect(thigh?.restScale[i]).toBeCloseTo(v, 12));
    TILT.forEach((v, i) => expect(thigh?.restRotation[i]).toBeCloseTo(v, 12));
  });

  it("reads a mirroring matrix as a negative scale that builds the same matrix back", () => {
    const m = trsMatrix([1, 2, 3], TILT, [1, -2, 1]);
    const json = withNode(3, { name: "thigh.L", matrix: columnMajor(m) });
    const thigh = skeletonFromGltf(json).joints[1];
    const back = trsMatrix(
      thigh?.restTranslation ?? [0, 0, 0],
      thigh?.restRotation ?? [0, 0, 0, 1],
      thigh?.restScale ?? [1, 1, 1],
    );
    m.forEach((v, i) => expect(back[i]).toBeCloseTo(v, 12));
  });

  it("walks the scene the file names", () => {
    const json = { ...blenderLike(), scene: 1, scenes: [{ nodes: [] }, { nodes: [0] }] };
    expect(skeletonFromGltf(json).joints).toHaveLength(2);
  });

  it("refuses a model it can't animate, saying why", () => {
    expect(() => skeletonFromGltf({ ...blenderLike(), skins: [] })).toThrow(/no skin/);
    expect(() => skeletonFromGltf({ ...blenderLike(), scenes: [] })).toThrow(/no scene/);
    expect(() => skeletonFromGltf({ ...blenderLike(), skins: [{ joints: [1, 3, 9] }] })).toThrow(/not a list of node/);
    // A joint no scene reaches: three.js would not show it.
    expect(() => skeletonFromGltf(withNode(2, { name: "holder" }))).toThrow(/joint node\(s\) 3 are not in the scene/);
    // Two parents for one node breaks the spec's "disjoint strict trees".
    expect(() => skeletonFromGltf({ ...blenderLike(), scenes: [{ nodes: [0, 1] }] })).toThrow(/reached twice/);
    expect(() => skeletonFromGltf(withNode(3, { name: "hips", translation: [0, -45, 0] }))).toThrow(
      /"hips" is used twice/,
    );
    const perspective = [1, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; // column-major: last row (1, 0, 0, 1)
    expect(() => skeletonFromGltf(withNode(3, { name: "thigh.L", matrix: perspective }))).toThrow(/projection/);
  });
});
