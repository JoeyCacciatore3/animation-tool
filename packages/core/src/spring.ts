// Springs for chains of joints that swing — hair, a coat tail — after the reference algorithm of VRMC_springBone 1.0
// (its spec, "SpringBone Algorithm", read 2026-12-13): each joint's tail keeps moving by inertia less drag, is pulled
// back toward its rest direction (stiffness) and by gravity, is held at the bone's length from the joint, and is pushed
// out of sphere and capsule colliders; the joint then turns to point at it. Every term acts per step, so the look
// depends on the step: springs run at a fixed rate whatever the frame rate (skill animation-systems §1: 60 Hz floor),
// and a long frame is clamped (Fiedler, "Fix Your Timestep!", clamps at 0.25 s) so a stalled tab can't fling them.
// Plain math, no renderer: the app reads world transforms, steps the chain, and writes back local rotations.
import { quatFromTo, quatInverse, quatMul, quatRotate, type Quat, type Vec3 } from "./rotation.ts";

/** Steps a second. */
export const SPRING_RATE = 60;
/** The longest frame stepped through; a longer gap (a stalled tab) is cut to it. */
export const SPRING_MAX_FRAME_S = 0.25;

/** Push-and-hold rounds per step at most (see `#outOf`). Measured on the five test bodies with a tail pressed into the
 * body (2026-12-13): 8 rounds left up to 0.24 mm, 16 left at most 0.0014 mm, more changed nothing — except a tail
 * wedged between two colliders (head sphere and neck capsule at a nape), which alternating pushes don't resolve
 * (3.4 mm at 16, 2.4 mm at 64): that needs colliders shaped for the nape, not more rounds. */
const COLLISION_ROUNDS = 16;

/** A step due within this share of a step is taken now: what float rounding of frame times can lose. */
const STEP_ROUNDING = 1e-6;

/** VRMC_springBone 1.0 joint settings. */
export type SpringParams = {
  readonly stiffness: number;
  readonly gravityPower: number;
  /** Unit vector, world space. */
  readonly gravityDir: Vec3;
  /** 0 keeps all the last step's motion, 1 none. */
  readonly dragForce: number;
  /** The tail's own radius against colliders, metres. */
  readonly hitRadius: number;
};

/** Starting values where a package leaves a setting null: three-vrm's defaults (pixiv/three-vrm, MIT,
 * `VRMSpringBoneJoint.ts`, read 2026-12-13). To be tuned by eye on the running springs. */
export const SPRING_DEFAULTS: SpringParams = {
  stiffness: 1.0,
  gravityPower: 0.0,
  gravityDir: [0, -1, 0],
  dragForce: 0.4,
  hitRadius: 0.0,
};

/** A collider in world space this step. */
export type WorldCollider =
  | { readonly sphere: { readonly centre: Vec3; readonly radius: number } }
  | { readonly capsule: { readonly from: Vec3; readonly to: Vec3; readonly radius: number } };

/** One joint of a chain at rest: its rest local rotation and where its child (the tail) sits in its own frame. */
export type SpringJoint = { readonly restRotation: Quat; readonly tailOffset: Vec3 };

/** What the chain hangs from this step: its first joint's position and its parent's rotation, in world space. */
export type ChainRoot = { readonly position: Vec3; readonly parentRotation: Quat };

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const n = length(a);
  return n > 0 ? scale(a, 1 / n) : [0, 0, 0];
};

/** Signed gap between a point of radius `r` and a collider (negative: inside), and the direction pushing it out. */
function gap(c: WorldCollider, p: Vec3, r: number): { distance: number; direction: Vec3 } {
  let delta: Vec3;
  let radius: number;
  if ("sphere" in c) {
    delta = sub(p, c.sphere.centre);
    radius = c.sphere.radius;
  } else {
    // The spec's capsule pseudocode reads `delta` a line before it sets it; here it is set first.
    const { from, to } = c.capsule;
    const axis = sub(to, from);
    delta = sub(p, from);
    const along = dot(axis, delta);
    const axisSq = dot(axis, axis);
    if (along > axisSq) delta = sub(delta, axis);
    else if (along > 0) delta = sub(delta, scale(axis, along / axisSq));
    radius = c.capsule.radius;
  }
  return { distance: length(delta) - radius - r, direction: unit(delta) };
}

/** A chain's state: each joint's tail now and one step ago, in world space. */
export class SpringChain {
  readonly #joints: readonly SpringJoint[];
  readonly #params: SpringParams;
  #current: Vec3[] = [];
  #previous: Vec3[] = [];
  /** Time not yet stepped, counted in steps: sixty additions of 1/60 s can fall a hair short of one second. */
  #carry = 0;

  constructor(joints: readonly SpringJoint[], params: SpringParams) {
    if (joints.length === 0) throw new Error("a spring chain needs at least one joint");
    this.#joints = joints;
    this.#params = params;
  }

  /** Puts every tail where the chain's rest pose holds it, at rest: no motion carried. */
  reset(root: ChainRoot): void {
    this.#current = [];
    let position = root.position;
    let rotation = root.parentRotation;
    for (const joint of this.#joints) {
      rotation = quatMul(rotation, joint.restRotation);
      const tail = add(position, quatRotate(rotation, joint.tailOffset));
      this.#current.push(tail);
      position = tail;
    }
    this.#previous = [...this.#current];
    this.#carry = 0;
  }

  /** Advances by `seconds` of real time in fixed steps; returns each joint's local rotation after the last step (its
   * rest rotation when no step was due). */
  advance(seconds: number, root: ChainRoot, colliders: readonly WorldCollider[]): Quat[] {
    if (this.#current.length === 0) this.reset(root);
    this.#carry += Math.min(Math.max(seconds, 0), SPRING_MAX_FRAME_S) * SPRING_RATE;
    let rotations = this.#rotationsNow(root);
    while (this.#carry >= 1 - STEP_ROUNDING) {
      this.#carry = Math.max(this.#carry - 1, 0);
      rotations = this.#step(1 / SPRING_RATE, root, colliders);
    }
    return rotations;
  }

  /** Each joint's local rotation pointing at its current tail. */
  #rotationsNow(root: ChainRoot): Quat[] {
    const out: Quat[] = [];
    let position = root.position;
    let parentRotation = root.parentRotation;
    for (const [i, joint] of this.#joints.entries()) {
      const local = this.#aim(joint, parentRotation, position, this.#current[i] ?? position);
      out.push(local);
      parentRotation = quatMul(parentRotation, local);
      position = add(position, quatRotate(parentRotation, joint.tailOffset));
    }
    return out;
  }

  #aim(joint: SpringJoint, parentRotation: Quat, position: Vec3, tail: Vec3): Quat {
    const restWorld = quatMul(parentRotation, joint.restRotation);
    const axis = unit(joint.tailOffset);
    const to = unit(quatRotate(quatInverse(restWorld), sub(tail, position)));
    return quatMul(joint.restRotation, quatFromTo(axis, to));
  }

  /** `tail` pushed out of every collider and held at `boneLength` from `position`. The reference pushes once per
   * collider; putting the tail back at its length after a push drags it back in when its joint sits on the collider's
   * surface (a hair root on the scalp: a pressed test tail ended 0.7–2 cm inside, 2026-12-13), so the pair is repeated
   * until the tail is out, up to COLLISION_ROUNDS. */
  #outOf(colliders: readonly WorldCollider[], tail: Vec3, position: Vec3, boneLength: number): Vec3 {
    let next = tail;
    for (let round = 0; round < COLLISION_ROUNDS; round += 1) {
      let moved = false;
      for (const c of colliders) {
        const { distance, direction } = gap(c, next, this.#params.hitRadius);
        if (distance < 0) {
          next = sub(next, scale(direction, distance));
          next = add(position, scale(unit(sub(next, position)), boneLength));
          moved = true;
        }
      }
      if (!moved) break;
    }
    return next;
  }

  #step(dt: number, root: ChainRoot, colliders: readonly WorldCollider[]): Quat[] {
    const p = this.#params;
    const out: Quat[] = [];
    let position = root.position;
    let parentRotation = root.parentRotation;
    for (const [i, joint] of this.#joints.entries()) {
      const current = this.#current[i] ?? position;
      const previous = this.#previous[i] ?? current;
      const boneLength = length(joint.tailOffset);
      const restAxis = unit(quatRotate(quatMul(parentRotation, joint.restRotation), joint.tailOffset));
      let next = add(current, scale(sub(current, previous), 1 - p.dragForce));
      next = add(next, scale(restAxis, p.stiffness * dt));
      next = add(next, scale(p.gravityDir, p.gravityPower * dt));
      next = add(position, scale(unit(sub(next, position)), boneLength));
      next = this.#outOf(colliders, next, position, boneLength);
      this.#previous[i] = current;
      this.#current[i] = next;
      const local = this.#aim(joint, parentRotation, position, next);
      out.push(local);
      parentRotation = quatMul(parentRotation, local);
      position = next;
    }
    return out;
  }
}
