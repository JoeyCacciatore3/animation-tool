import type { Piece } from "@anim/core";
import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  MeshBasicMaterial,
  Skeleton,
  SkinnedMesh,
} from "three";
import { describe, expect, it } from "vitest";
import { bindPiece, hideUnder, setShapes, type MaskPixels } from "./dress.ts";

/** Two triangles side by side in UV space: the first's centre at u ≈ 0.17, the second's at u ≈ 0.83. */
function twoTriangles(): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0], 3));
  g.setAttribute("uv", new Float32BufferAttribute([0, 0, 0.5, 0, 0, 0.5, 0.5, 0, 1, 0, 1, 0.5], 2));
  g.setIndex(new BufferAttribute(new Uint16Array([0, 1, 2, 3, 4, 5]), 1));
  return g;
}

/** A 2×2 mask, white in the left column only. */
const leftHalf: MaskPixels = {
  width: 2,
  height: 2,
  data: new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]),
};

/** The triangles the renderer draws: the index within the draw range. */
function drawn(g: BufferGeometry): number[] {
  return [...(g.getIndex()?.array ?? [])].slice(g.drawRange.start, g.drawRange.start + g.drawRange.count);
}

describe("hiding the skin under garments", () => {
  it("drops the triangles whose UV centre a mask covers, and keeps the rest", () => {
    const g = twoTriangles();
    expect(hideUnder(g, [leftHalf])).toBe(1);
    expect(drawn(g)).toEqual([3, 4, 5]);
  });

  it("brings the skin back when the garment comes off, in the same index buffer", () => {
    const g = twoTriangles();
    const buffer = g.getIndex();
    hideUnder(g, [leftHalf]);
    expect(hideUnder(g, [])).toBe(0);
    expect(drawn(g)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(g.getIndex()).toBe(buffer);
  });
});

describe("face shapes", () => {
  it("sets the named shapes and puts the ones the project leaves out back to 0", () => {
    const mesh = new SkinnedMesh(twoTriangles(), new MeshBasicMaterial());
    mesh.morphTargetDictionary = { blink_l: 0, mouth_open: 1 };
    mesh.morphTargetInfluences = [0.7, 0.7];
    setShapes(mesh, ["blink_l", "mouth_open"], { mouth_open: 0.4 });
    expect(mesh.morphTargetInfluences).toEqual([0, 0.4]);
  });
});

/** root → head bones, as a body or a piece's own copy of the skeleton. */
function bones(): Map<string, Bone> {
  const root = new Bone();
  const head = new Bone();
  head.position.set(0, 1.5, 0);
  root.add(head);
  return new Map([
    ["root", root],
    ["head", head],
  ]);
}

describe("binding a piece to the body", () => {
  it("puts the piece on the body's bones and its own chain under the body joint the package names", () => {
    const body = new Group();
    const bodyBones = bones();
    const skin = new SkinnedMesh(twoTriangles(), new MeshBasicMaterial({ name: "skin" }));
    body.add(skin);
    skin.bind(new Skeleton([...bodyBones.values()]));

    const pieceScene = new Group();
    const pieceBones = bones();
    const tail = new Bone();
    tail.position.set(0, 0, 0.1);
    pieceBones.get("head")?.add(tail);
    pieceBones.set("hair_tail_01", tail);
    const hair = new SkinnedMesh(twoTriangles(), new MeshBasicMaterial());
    pieceScene.add(hair);
    hair.bind(new Skeleton([...pieceBones.values()]));
    const piece: Piece = {
      name: "crop_tail",
      slot: "hair",
      file: "crop_tail.glb",
      sha256: "a".repeat(64),
      hideMask: null,
      testOnly: true,
      joints: [{ name: "hair_tail_01", parent: "head" }],
      spring: null,
    };

    bindPiece(piece, pieceScene, pieceBones, body, bodyBones);
    expect(hair.parent).toBe(body);
    expect(hair.skeleton.bones).toEqual([bodyBones.get("root"), bodyBones.get("head"), tail]);
    expect(tail.parent).toBe(bodyBones.get("head"));
    expect(tail.position.toArray()).toEqual([0, 0, 0.1]);
  });
});
