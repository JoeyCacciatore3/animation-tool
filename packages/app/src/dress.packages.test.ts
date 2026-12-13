// The load test of the skill's garments reference (§3 step 4) on real packages: a piece bound to the body's bones must
// deform exactly as the same piece on its own skeleton, posed alike. Run by tools/characters/package_human_base.py
// with ANIM_PACKAGES set to the packages folder; skipped where no packages are built (CI — they live outside the repo).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readGlb, readPackage, skeletonFromGltf, type CharacterPackage } from "@anim/core";
import { Quaternion, Vector3, type Bone, type Object3D, type SkinnedMesh } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { describe, expect, it } from "vitest";
import { bindSkeleton } from "./bind-bones.ts";
import { bindPiece, skinnedMeshes } from "./dress.ts";

const folder = process.env["ANIM_PACKAGES"];
const packages = folder ? readdirSync(folder).filter((n) => !n.startsWith(".")) : [];

/** Joint turns (degrees about one local axis) that bend the shoulders, elbows, neck, spine, hips, knees and an ankle,
 * and a hair chain — every joint a top, a bottom or hair spans. */
const POSE: readonly [string, Vector3, number][] = [
  ["upperarm_l", new Vector3(0, 0, 1), 50],
  ["lowerarm_l", new Vector3(1, 0, 0), 80],
  ["upperarm_r", new Vector3(1, 0, 0), -60],
  ["neck_01", new Vector3(0, 1, 0), 25],
  ["head", new Vector3(1, 0, 0), 20],
  ["spine_02", new Vector3(0, 0, 1), 15],
  ["spine_01", new Vector3(0, 1, 0), 20],
  ["thigh_l", new Vector3(1, 0, 0), -60],
  ["calf_l", new Vector3(1, 0, 0), 90],
  ["foot_l", new Vector3(1, 0, 0), 25],
  ["thigh_r", new Vector3(0, 0, 1), 30],
  ["hair_tail_01", new Vector3(1, 0, 0), 35],
  ["hair_tail_02", new Vector3(1, 0, 0), 20],
];

/** Positions are compared in metres after float32 skinning of the same numbers. */
const SAME_PLACE_M = 1e-5;

async function load(pkgFolder: string, file: string): Promise<{ scene: Object3D; bones: Map<string, Bone> }> {
  const bytes = readFileSync(join(pkgFolder, file));
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const gltf = await new GLTFLoader().parseAsync(buffer, "");
  const skeleton = skeletonFromGltf(readGlb(new Uint8Array(buffer)).json);
  return { scene: gltf.scene, bones: new Map(bindSkeleton(skeleton, gltf.scene, gltf.parser.associations).bones) };
}

function pose(bones: ReadonlyMap<string, Bone>): void {
  for (const [joint, axis, degrees] of POSE)
    bones.get(joint)?.quaternion.multiply(new Quaternion().setFromAxisAngle(axis, (degrees * Math.PI) / 180));
}

/** Every vertex of `meshes`, skinned by their current bones, in world space (`root` holds them all). */
function skinnedPositions(root: Object3D, meshes: readonly SkinnedMesh[]): number[] {
  root.updateMatrixWorld(true);
  const out: number[] = [];
  for (const mesh of meshes) {
    mesh.skeleton.update();
    const p = new Vector3();
    for (let i = 0; i < mesh.geometry.getAttribute("position").count; i += 1) {
      mesh.getVertexPosition(i, p);
      p.applyMatrix4(mesh.matrixWorld);
      out.push(p.x, p.y, p.z);
    }
  }
  return out;
}

describe.skipIf(packages.length === 0)("pieces bound to the body deform as on their own skeleton", () => {
  for (const name of packages) {
    const pkgFolder = join(folder ?? "", name);
    const pkg: CharacterPackage = readPackage(JSON.parse(readFileSync(join(pkgFolder, "package.json"), "utf8")));
    for (const piece of pkg.pieces) {
      it(`${name}: ${piece.name}`, async () => {
        const body = await load(pkgFolder, pkg.body.file);
        const bound = await load(pkgFolder, piece.file);
        const alone = await load(pkgFolder, piece.file);
        const meshes = bindPiece(piece, bound.scene, bound.bones, body.scene, body.bones);
        // The body's own bones and the piece's own chain are what the bound copy now hangs on.
        pose(new Map([...body.bones, ...[...bound.bones].filter(([j]) => piece.joints.some((p) => p.name === j))]));
        pose(alone.bones);
        const boundPositions = skinnedPositions(body.scene, meshes);
        const alonePositions = skinnedPositions(alone.scene, skinnedMeshes(alone.scene));
        expect(alonePositions.length).toBeGreaterThan(0);
        expect(boundPositions.length).toBe(alonePositions.length);
        const worst = Math.max(...boundPositions.map((v, i) => Math.abs(v - (alonePositions[i] ?? Number.NaN))));
        expect(worst).toBeLessThan(SAME_PLACE_M);
      });
    }
  }
});
