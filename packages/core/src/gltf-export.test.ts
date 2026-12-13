import { describe, expect, it } from "vitest";
import { evaluateClip, type Clip } from "./clip.ts";
import { exportClips, writeGlb } from "./gltf-export.ts";
import { animationsFromGltf, readGlb, skeletonFromGltf } from "./gltf.ts";
import { angleBetween, quatExp, type Quat, type Vec3 } from "./rotation.ts";

const about = (axis: Vec3, deg: number): Quat => {
  const h = (deg * Math.PI) / 360;
  return quatExp([axis[0] * h, axis[1] * h, axis[2] * h]);
};
// A body: an armature node over hips (translation) and spine (stored as a matrix — a 0.2 m lift), skinned, with a
// 12-byte binary chunk of its own (three floats) that must survive.
const model = {
  asset: { version: "2.0" },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [
    { name: "Armature", children: [1] },
    { name: "hips", translation: [0, 1, 0], children: [2] },
    { name: "spine", matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0.2, 0, 1] },
  ],
  skins: [{ joints: [1, 2] }],
  buffers: [{ byteLength: 12 }],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 12 }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 1, type: "VEC3" }],
};
const own = new Uint8Array(new Float32Array([1, 2, 3]).buffer);
const source = { json: model, bin: own };
const skeleton = skeletonFromGltf(model);
// A clip moving the hips forward and turning the spine 0° → 60° → 0° about z, with a layer bending the spine 10°
// about x: what the file must hold is the clip as the tool shows it, layers included.
const clip: Clip = {
  frames: 30,
  loop: true,
  tracks: {
    hips: {
      translation: [
        { frame: 0, value: [0, 1, 0] },
        { frame: 15, value: [0, 1, 0.5] },
      ],
    },
    spine: {
      rotation: [
        { frame: 0, value: [0, 0, 0, 1] },
        { frame: 15, value: about([0, 0, 1], 60) },
      ],
    },
  },
  layers: [{ name: "bend", weight: 1, tracks: { spine: { rotation: [{ frame: 0, value: about([1, 0, 0], 10) }] } } }],
  source: { file: "lib.glb", clip: "Wave", licence: "QAL" },
};

describe("exportClips", () => {
  const out = readGlb(exportClips(source, skeleton, [{ name: "wave", clip }], { package: "p" }));
  const [animation] = animationsFromGltf(out);

  it("writes the clip as the tool shows it, layers included, one LINEAR key a frame on the 60 Hz clock", () => {
    expect(animation?.name).toBe("wave");
    const spine = animation?.channels.find((c) => c.node === 2 && c.path === "rotation");
    const hips = animation?.channels.find((c) => c.node === 1 && c.path === "translation");
    expect(spine?.interpolation).toBe("LINEAR");
    expect(spine?.times.length).toBe(31); // frames 0…30: a loop's end key closes it
    expect(spine?.times[30]).toBeCloseTo(0.5, 7);
    for (let f = 0; f <= 30; f += 1) {
      const shown = evaluateClip(clip, skeleton, f);
      const q = spine?.values[f] ?? [];
      expect(
        angleBetween([q[0] ?? 0, q[1] ?? 0, q[2] ?? 0, q[3] ?? 1], shown.rotations["spine"] ?? [0, 0, 0, 1]),
      ).toBeLessThan(1e-6);
      const p = hips?.values[f] ?? [];
      expect(Math.hypot(...[0, 1, 2].map((k) => (p[k] ?? 0) - (shown.translations["hips"]?.[k] ?? 0)))).toBeLessThan(
        1e-6,
      );
    }
  });

  it("keeps the file's own data, rewrites a joint's matrix as the parts an animation can target, and labels the source", () => {
    expect(new Float32Array((out.bin ?? new Uint8Array()).slice(0, 12).buffer)).toEqual(new Float32Array([1, 2, 3]));
    expect(JSON.stringify(out.json)).not.toContain('"matrix"');
    expect(out.json).toMatchObject({
      nodes: [{}, {}, { name: "spine", translation: [0, 0.2, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }],
      animations: [{ extras: { source: clip.source } }],
      extras: { "animation-tool": { package: "p" } },
      buffers: [{ byteLength: out.bin?.byteLength }],
    });
    expect(skeletonFromGltf(out.json)).toEqual(skeleton);
  });

  it("refuses a name the file already uses, or used twice", () => {
    expect(() => exportClips(out, skeleton, [{ name: "wave", clip }])).toThrow(/already has an animation "wave"/);
    expect(() =>
      exportClips(source, skeleton, [
        { name: "a", clip },
        { name: "a", clip },
      ]),
    ).toThrow(/already has an animation "a"/);
  });
});

describe("writeGlb", () => {
  it("pads the JSON with spaces and the binary with zeros to 4 bytes, and reads back", () => {
    const bytes = writeGlb({ a: 1 }, new Uint8Array([1, 2, 3, 4, 5]));
    expect(bytes.byteLength % 4).toBe(0);
    const back = readGlb(bytes);
    expect(back.json).toEqual({ a: 1 });
    expect([...(back.bin ?? [])]).toEqual([1, 2, 3, 4, 5, 0, 0, 0]);
  });
});
