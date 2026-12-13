// Rotations as unit quaternions and their logarithms — the form every blend, curve, average, limit and velocity in the
// core is built on (skill animation-systems §2; Holden, "Exponential Map, Angle Axis, and Angular Velocity"). Both
// directions carry a small-angle branch: the plain formulas divide by zero at no rotation, which is where rest poses
// and still frames sit.

/** A unit quaternion, x y z w (glTF's order). */
export type Quat = readonly [x: number, y: number, z: number, w: number];
export type Vec3 = readonly [x: number, y: number, z: number];

/** Below this a rotation is treated as none: the small-angle forms are exact to float precision there. */
const SMALL = 1e-8;

/** The same rotation with w ≥ 0 — q and −q are one rotation, and differences and velocities need one of the two. */
export function quatAbs(q: Quat): Quat {
  return q[3] < 0 ? [-q[0], -q[1], -q[2], -q[3]] : q;
}

/** The quaternion whose log is `v` (a half-angle axis vector). */
export function quatExp(v: Vec3): Quat {
  const half = Math.hypot(v[0], v[1], v[2]);
  if (half < SMALL) {
    const n = Math.hypot(v[0], v[1], v[2], 1);
    return [v[0] / n, v[1] / n, v[2] / n, 1 / n];
  }
  const s = Math.sin(half) / half;
  return [v[0] * s, v[1] * s, v[2] * s, Math.cos(half)];
}

/** The half-angle axis vector of `q` (its log). atan2 needs no clamp, where acos of a w drifted past 1 gives NaN. */
export function quatLog(q: Quat): Vec3 {
  const len = Math.hypot(q[0], q[1], q[2]);
  if (len < SMALL) return [q[0], q[1], q[2]];
  const k = Math.atan2(len, q[3]) / len;
  return [q[0] * k, q[1] * k, q[2] * k];
}

/** The rotation as an axis scaled by its full angle in radians — the form for angular velocity and joint limits. */
export function toScaledAngleAxis(q: Quat): Vec3 {
  const v = quatLog(quatAbs(q));
  return [v[0] * 2, v[1] * 2, v[2] * 2];
}

/** The rotation of a scaled angle-axis vector. */
export function fromScaledAngleAxis(v: Vec3): Quat {
  return quatExp([v[0] / 2, v[1] / 2, v[2] / 2]);
}
