// Dressing a character in three.js: pieces bound to the body's bones, the skin under garments hidden, face shapes
// set — from a package (packages/core/src/character.ts) and the project. No renderer here, so the same code runs in
// the page and in the packaging check (tools/characters/check_dress.ts).
import type { Piece } from "@anim/core";
import {
  BufferAttribute,
  Skeleton,
  type Bone,
  type BufferGeometry,
  type Mesh,
  type Object3D,
  type SkinnedMesh,
} from "three";

function isMesh(object: Object3D): object is Mesh {
  return "isMesh" in object && object.isMesh === true;
}

function isSkinned(object: Object3D): object is SkinnedMesh {
  return "isSkinnedMesh" in object && object.isSkinnedMesh === true;
}

/** Every skinned mesh under `root`. */
export function skinnedMeshes(root: Object3D): SkinnedMesh[] {
  const found: SkinnedMesh[] = [];
  root.traverse((o) => {
    if (isSkinned(o)) found.push(o);
  });
  return found;
}

/** The body's skin: the skinned mesh whose material is named "skin" (the build's zone name). */
export function skinMesh(body: Object3D): SkinnedMesh {
  const skin = skinnedMeshes(body).find((m) => !Array.isArray(m.material) && m.material.name === "skin");
  if (!skin) throw new Error("the body has no mesh with the skin material");
  return skin;
}

/** Tolerance on matrix entries when two meshes must sit in the same space: float32 storage of the same numbers. */
const SAME_SPACE = 1e-6;

/**
 * Puts a piece's skinned meshes on the body: each gets a skeleton of the body's bones by joint name, keeping its own
 * inverse binds (the build gates them equal to the body's), and the piece's own joints (a hair chain) move under the
 * body joint the package names as their parent. `pieceBones` is the piece's joint name → its bone, as read from its
 * file (bind-bones.ts). Returns the meshes, now children of the body skin's parent.
 */
export function bindPiece(
  piece: Piece,
  pieceScene: Object3D,
  pieceBones: ReadonlyMap<string, Bone>,
  body: Object3D,
  bodyBones: ReadonlyMap<string, Bone>,
): SkinnedMesh[] {
  const skin = skinMesh(body);
  const host = skin.parent;
  if (!host) throw new Error("the body's skin has no parent to hang pieces on");
  const own = new Set(piece.joints.map((j) => j.name));
  for (const joint of piece.joints) {
    if (own.has(joint.parent)) continue; // inside the chain: comes along with its parent
    const bone = pieceBones.get(joint.name);
    const parent = bodyBones.get(joint.parent);
    if (!bone || !parent) throw new Error(`${piece.name}: its joint "${joint.name}" or its parent is missing`);
    // Same rest frames (gated at build), so the bone keeps its local transform under the body's joint.
    parent.add(bone);
  }
  const nameOf = new Map([...pieceBones].map(([name, bone]) => [bone, name]));
  pieceScene.updateMatrixWorld(true);
  body.updateMatrixWorld(true);
  const meshes = skinnedMeshes(pieceScene);
  if (meshes.length === 0) throw new Error(`${piece.name}: its file has no skinned mesh`);
  for (const mesh of meshes) {
    const gap = Math.max(...mesh.matrixWorld.elements.map((e, i) => Math.abs(e - (skin.matrixWorld.elements[i] ?? 0))));
    if (gap > SAME_SPACE) throw new Error(`${piece.name}: its mesh doesn't sit where the body's does (off by ${gap})`);
    const bones = mesh.skeleton.bones.map((b) => {
      const name = nameOf.get(b);
      const bone = name === undefined ? undefined : own.has(name) ? pieceBones.get(name) : bodyBones.get(name);
      if (!bone) throw new Error(`${piece.name}: its bone "${name ?? b.name}" has no joint on the body`);
      return bone;
    });
    mesh.bind(new Skeleton(bones, mesh.skeleton.boneInverses), mesh.bindMatrix);
    mesh.removeFromParent();
    host.add(mesh);
  }
  return meshes;
}

/** A hide mask as pixels: RGBA rows from the top, as a PNG holds them. */
export type MaskPixels = { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray };

/**
 * Draws only the skin's triangles no mask hides: a triangle is hidden when its UV centre falls on a white texel (glTF
 * UVs, rows from the top — the build's convention, gated per triangle there). The skin's full index is kept on first
 * use, so removing a garment brings its skin back. The kept triangles are written to the front of the geometry's one
 * index buffer, updated in place, with the draw range cut to them: a new index per change would leave the old one held
 * by the WebGPU renderer until the geometry is disposed (three.js r187 `Geometries`). Returns the triangles hidden.
 */
export function hideUnder(geometry: BufferGeometry, masks: readonly MaskPixels[]): number {
  const stored: unknown = geometry.userData["fullIndex"];
  let full = stored instanceof BufferAttribute ? stored : null;
  if (!full) {
    full = geometry.getIndex()?.clone() ?? null;
    geometry.userData["fullIndex"] = full;
  }
  const index = geometry.getIndex();
  const uv = geometry.getAttribute("uv");
  if (!full || !index || !uv) throw new Error("the skin has no index or UVs to hide by");
  const kept: number[] = [];
  let hidden = 0;
  for (let t = 0; t < full.count; t += 3) {
    const [a, b, c] = [full.getX(t), full.getX(t + 1), full.getX(t + 2)];
    const u = (uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3;
    const v = (uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3;
    const covered = masks.some((m) => {
      const x = Math.min(Math.floor(u * m.width), m.width - 1);
      const y = Math.min(Math.floor(v * m.height), m.height - 1);
      return (m.data[(y * m.width + x) * 4] ?? 0) > 127;
    });
    if (covered) hidden += 1;
    else kept.push(a, b, c);
  }
  for (const [i, v] of kept.entries()) index.setX(i, v);
  index.needsUpdate = true;
  geometry.setDrawRange(0, kept.length);
  return hidden;
}

/** Sets each face shape the project names on every mesh that has it (the mouth shape also moves teeth and tongue);
 * shapes the project leaves out go back to 0. */
export function setShapes(
  root: Object3D,
  shapes: readonly string[],
  weights: { readonly [shape: string]: number },
): void {
  root.traverse((o) => {
    if (!isMesh(o)) return;
    const dictionary = o.morphTargetDictionary;
    const influences = o.morphTargetInfluences;
    if (!dictionary || !influences) return;
    for (const shape of shapes) {
      const i = dictionary[shape];
      if (i !== undefined) influences[i] = weights[shape] ?? 0;
    }
  });
}
