// A package's springs on three.js bones: the body's colliders held as offsets on their joints (measured at rest), and
// each worn piece's spring chain stepped by the core (packages/core/src/spring.ts) from where its parent joint is this
// frame. No renderer here, so the page and the real-package test run the same code.
import {
  SPRING_DEFAULTS,
  SpringChain,
  type ChainRoot,
  type Collider,
  type Piece,
  type Quat,
  type SpringParams,
  type Vec3,
  type WorldCollider,
} from "@anim/core";
import { Quaternion, Vector3, type Bone, type Object3D } from "three";

function isBone(object: Object3D | null): object is Bone {
  return object !== null && "isBone" in object && object.isBone === true;
}

/** A body collider as a fixed offset in its joint's frame, so it follows the joint. */
export type JointCollider = {
  readonly name: string;
  readonly bone: Bone;
  readonly radius: number;
  readonly points: readonly Vector3[];
  readonly kind: "sphere" | "capsule";
};

const vec = (v: Vector3): Vec3 => [v.x, v.y, v.z];

/** The package's colliders on the body's bones; call with the body at rest (the package states them at rest). */
export function jointColliders(colliders: readonly Collider[], bones: ReadonlyMap<string, Bone>): JointCollider[] {
  return colliders.map((c) => {
    const bone = bones.get(c.joint);
    if (!bone) throw new Error(`collider "${c.name}" names joint "${c.joint}", not on the body`);
    bone.updateWorldMatrix(true, false);
    const toLocal = bone.matrixWorld.clone().invert();
    const local = (p: Vec3): Vector3 => new Vector3(...p).applyMatrix4(toLocal);
    return "sphere" in c
      ? { name: c.name, bone, radius: c.sphere.radius, kind: "sphere", points: [local(c.sphere.centre)] }
      : {
          name: c.name,
          bone,
          radius: c.capsule.radius,
          kind: "capsule",
          points: [local(c.capsule.from), local(c.capsule.to)],
        };
  });
}

function worldCollider(c: JointCollider): WorldCollider {
  const [a = new Vector3(), b = new Vector3()] = c.points.map((p) => p.clone().applyMatrix4(c.bone.matrixWorld));
  return c.kind === "sphere"
    ? { sphere: { centre: vec(a), radius: c.radius } }
    : { capsule: { from: vec(a), to: vec(b), radius: c.radius } };
}

/** A worn piece's spring: its chain's bones (the last only a tail), what it hangs from, and what it collides with. */
export type SpringRig = {
  readonly chain: SpringChain;
  readonly bones: readonly Bone[];
  readonly parent: Bone;
  readonly colliders: readonly JointCollider[];
};

/** The package's settings, its nulls filled with the starting values (`SPRING_DEFAULTS`, three-vrm's). */
export function springParams(piece: Piece): SpringParams {
  const s = piece.spring?.settings;
  return {
    ...SPRING_DEFAULTS,
    stiffness: s?.stiffness ?? SPRING_DEFAULTS.stiffness,
    gravityPower: s?.gravityPower ?? SPRING_DEFAULTS.gravityPower,
    dragForce: s?.dragForce ?? SPRING_DEFAULTS.dragForce,
    hitRadius: s?.hitRadius ?? SPRING_DEFAULTS.hitRadius,
  };
}

/** The piece's spring on its bound bones (bind-bones names, after `bindPiece`), or null when it has none; its settings
 * are the package's (`springParams`) unless given. */
export function springRig(
  piece: Piece,
  pieceBones: ReadonlyMap<string, Bone>,
  colliders: readonly JointCollider[],
  params: SpringParams = springParams(piece),
): SpringRig | null {
  const spring = piece.spring;
  if (!spring) return null;
  const bones = spring.joints.map((j) => {
    const bone = pieceBones.get(j);
    if (!bone) throw new Error(`${piece.name}: its spring joint "${j}" has no bone`);
    return bone;
  });
  const parent = bones[0]?.parent ?? null;
  if (!isBone(parent)) throw new Error(`${piece.name}: its spring hangs from no bone`);
  const joints = bones.slice(0, -1).map((bone, i) => {
    const child = bones[i + 1];
    if (!child || child.parent !== bone) throw new Error(`${piece.name}: its spring joints are not one chain`);
    const q = bone.quaternion;
    const restRotation: Quat = [q.x, q.y, q.z, q.w];
    return { restRotation, tailOffset: vec(child.position) };
  });
  const hits = new Set(spring.colliders);
  return {
    chain: new SpringChain(joints, params),
    bones,
    parent,
    colliders: colliders.filter((c) => hits.has(c.name)),
  };
}

/** Reused each frame: springs step every frame, so no new vectors there. */
const scratchPosition = new Vector3();
const scratchRotation = new Quaternion();

/** Where the rig hangs from now: its first joint's world position and its parent's world rotation. */
function rootOf(rig: SpringRig): ChainRoot {
  rig.parent.updateWorldMatrix(true, false);
  for (const c of rig.colliders) c.bone.updateWorldMatrix(true, false);
  const first = rig.bones[0];
  if (first) {
    first.updateWorldMatrix(false, false);
    first.getWorldPosition(scratchPosition);
  }
  rig.parent.getWorldQuaternion(scratchRotation);
  const r = scratchRotation;
  const parentRotation: Quat = [r.x, r.y, r.z, r.w];
  return { position: vec(scratchPosition), parentRotation };
}

/** Puts a rig back at rest where it hangs now, carrying no motion (a piece put back on starts still). */
export function resetSpring(rig: SpringRig): void {
  rig.chain.reset(rootOf(rig));
}

/** Steps a rig by `seconds` from where its parent joint is now and writes its joints' rotations. */
export function stepSpring(rig: SpringRig, seconds: number): void {
  const root = rootOf(rig);
  const rotations = rig.chain.advance(seconds, root, rig.colliders.map(worldCollider));
  for (const [i, [x, y, z, w]] of rotations.entries()) rig.bones[i]?.quaternion.set(x, y, z, w);
}
