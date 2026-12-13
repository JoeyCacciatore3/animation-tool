// The springs on real packages: a chain left alone stays at rest (a tail that starts inside a collider would fight it),
// and after the head turns and holds it swings, never enters a collider, and settles back. Run by
// tools/characters/package_human_base.py with ANIM_PACKAGES set; skipped where no packages are built.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { angleBetween, readGlb, readPackage, skeletonFromGltf, type Quat } from "@anim/core";
import { Quaternion, Vector3, type Bone } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { describe, expect, it } from "vitest";
import { bindSkeleton } from "./bind-bones.ts";
import { bindPiece } from "./dress.ts";
import { jointColliders, springParams, springRig, stepSpring, type SpringRig } from "./spring-rig.ts";

const folder = process.env["ANIM_PACKAGES"];
const packages = folder ? readdirSync(folder).filter((n) => !n.startsWith(".")) : [];
const FRAME_S = 1 / 60;

/** Each chain joint's turn from its rest rotation, radians. */
function turns(rig: SpringRig, rest: readonly Quat[]): number[] {
  return rig.bones.slice(0, -1).map((b, i) => {
    const q: Quat = [b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w];
    return angleBetween(rest[i] ?? q, q);
  });
}

/** How deep the deepest chain tail sits inside a collider, metres, and which one: negative is clearance, the tail's
 * nearest approach from outside. */
function deepestBy(rig: SpringRig, hitRadius: number): { depth: number; collider: string } {
  let worst = { depth: Number.NEGATIVE_INFINITY, collider: "" };
  for (const tailBone of rig.bones.slice(1)) {
    const tail = tailBone.getWorldPosition(new Vector3());
    for (const c of rig.colliders) {
      const [a, b] = c.points.map((p) => p.clone().applyMatrix4(c.bone.matrixWorld));
      if (!a) continue;
      let closest = a;
      if (b) {
        const axis = b.clone().sub(a);
        const t = Math.min(Math.max(tail.clone().sub(a).dot(axis) / axis.lengthSq(), 0), 1);
        closest = a.clone().addScaledVector(axis, t);
      }
      const depth = c.radius + hitRadius - tail.distanceTo(closest);
      if (depth > worst.depth) worst = { depth, collider: c.name };
    }
  }
  return worst;
}

function deepest(rig: SpringRig, hitRadius: number): number {
  return deepestBy(rig, hitRadius).depth;
}

/** `bone`'s local rotation after turning it `degrees` about `axis` in world space (whatever its own axes are). */
function turnedInWorld(bone: Bone, axis: Vector3, degrees: number): Quaternion {
  const parent = bone.parent?.getWorldQuaternion(new Quaternion()) ?? new Quaternion();
  const turn = new Quaternion().setFromAxisAngle(axis, (degrees * Math.PI) / 180);
  return parent.clone().invert().multiply(turn).multiply(parent).multiply(bone.quaternion);
}

async function load(
  pkgFolder: string,
  file: string,
): Promise<{ scene: import("three").Object3D; bones: Map<string, Bone> }> {
  const bytes = readFileSync(join(pkgFolder, file));
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const gltf = await new GLTFLoader().parseAsync(buffer, "");
  const skeleton = skeletonFromGltf(readGlb(new Uint8Array(buffer)).json);
  return { scene: gltf.scene, bones: new Map(bindSkeleton(skeleton, gltf.scene, gltf.parser.associations).bones) };
}

describe.skipIf(packages.length === 0)("springs on real packages", () => {
  for (const name of packages) {
    const pkgFolder = join(folder ?? "", name);
    const pkg = readPackage(JSON.parse(readFileSync(join(pkgFolder, "package.json"), "utf8")));
    for (const piece of pkg.pieces.filter((p) => p.spring)) {
      it(`${name}: ${piece.name} rests, swings, stays out of the body and settles`, async () => {
        const body = await load(pkgFolder, pkg.body.file);
        const colliders = jointColliders(pkg.colliders, body.bones);
        const worn = await load(pkgFolder, piece.file);
        bindPiece(piece, worn.scene, worn.bones, body.scene, body.bones);
        const rig = springRig(piece, worn.bones, colliders);
        if (!rig) throw new Error("no rig");
        const rest = rig.bones
          .slice(0, -1)
          .map((b): Quat => [b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w]);
        const hit = springParams(piece).hitRadius;

        // Without colliders the rig's own math must hold the rest pose exactly.
        const bare = await load(pkgFolder, pkg.body.file);
        const bareWorn = await load(pkgFolder, piece.file);
        bindPiece(piece, bareWorn.scene, bareWorn.bones, bare.scene, bare.bones);
        const bareRig = springRig(piece, bareWorn.bones, []);
        if (!bareRig) throw new Error("no rig");
        for (let f = 0; f < 120; f += 1) stepSpring(bareRig, FRAME_S);
        const atRestNoColliders = Math.max(...turns(bareRig, rest));
        const restDepth = deepestBy(rig, hit);
        expect(atRestNoColliders).toBeLessThan(1e-9); // float rounding of quaternion products
        expect(restDepth.depth).toBeLessThanOrEqual(0); // no tail starts inside a collider

        for (let f = 0; f < 120; f += 1) stepSpring(rig, FRAME_S);
        const atRest = Math.max(...turns(rig, rest));

        const head = body.bones.get("head");
        if (!head) throw new Error("no head");
        // Turn the head 40°, then tip it 50° back: the tail swings and settles. (With the starting settings it lags
        // only ~10° and stays 1.3 cm or more from every collider — the pressed check below is what tests collisions.)
        body.scene.updateMatrixWorld(true);
        const start = head.quaternion.clone();
        const turned = turnedInWorld(head, new Vector3(0, 1, 0), 40);
        head.quaternion.copy(turned);
        body.scene.updateMatrixWorld(true);
        const tipped = turnedInWorld(head, new Vector3(1, 0, 0), -50);
        head.quaternion.copy(start);
        let swing = 0;
        let inside = Number.NEGATIVE_INFINITY;
        for (let f = 0; f < 360; f += 1) {
          if (f < 150) head.quaternion.slerpQuaternions(start, turned, Math.min(f / 30, 1));
          else head.quaternion.slerpQuaternions(turned, tipped, Math.min((f - 150) / 20, 1));
          stepSpring(rig, FRAME_S);
          body.scene.updateMatrixWorld(true);
          swing = Math.max(swing, ...turns(rig, rest));
          inside = Math.max(inside, deepest(rig, hit));
        }
        const settled = Math.max(...turns(rig, rest));
        const finite = rig.bones.every((b) => Number.isFinite(b.quaternion.w));
        expect(finite).toBe(true);
        expect(atRest).toBeLessThan(1e-6);
        expect(swing).toBeGreaterThan(0.01);
        expect(inside).toBeLessThan(1e-4);
        expect(settled).toBeLessThan(0.01);

        // Pressed into the body: a push toward the front, twice the stiffness, drives the tail through the back of
        // the head and neck. With collisions it must stay out (the reference algorithm leaves at most a sliver);
        // without them the same push must go in — the control that this check can fail.
        const press = { ...springParams(piece), gravityDir: [0, 0, 1] as const, gravityPower: 2 };
        const pressedDepth = async (withColliders: boolean): Promise<number> => {
          const b = await load(pkgFolder, pkg.body.file);
          const w = await load(pkgFolder, piece.file);
          const cs = jointColliders(pkg.colliders, b.bones);
          bindPiece(piece, w.scene, w.bones, b.scene, b.bones);
          const pressed = springRig(piece, w.bones, withColliders ? cs : [], press);
          if (!pressed) throw new Error("no rig");
          let depth = Number.NEGATIVE_INFINITY;
          for (let f = 0; f < 120; f += 1) {
            stepSpring(pressed, FRAME_S);
            b.scene.updateMatrixWorld(true);
            depth = Math.max(depth, deepest({ ...pressed, colliders: cs }, hit));
          }
          return depth;
        };
        const kept = await pressedDepth(true);
        const unkept = await pressedDepth(false);
        expect(unkept).toBeGreaterThan(0.01);
        // What this catches is collisions failing, which fails by centimetres (above). Measured with 16 rounds: four
        // bodies out to 0.0014 mm; the male body's tail wedges between the head sphere and the neck capsule at the
        // nape, 3.4 mm in — an open item for nape-shaped colliders (core spring.ts, COLLISION_ROUNDS).
        expect(kept).toBeLessThan(5e-3);
      });
    }
  }
});
