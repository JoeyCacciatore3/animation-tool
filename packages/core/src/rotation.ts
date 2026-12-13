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

/** a·b: rotate by b, then by a (Hamilton product; three.js and glTF use the same convention). */
export function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

/** The opposite rotation of the unit quaternion `q`. */
export function quatInverse(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

/** The angle in radians, 0…π, of the turn from `from` to `to` — the shorter way, as q and −q are one rotation. A
 * joint's angle from its rest rotation is the value an animator reads: zero means untouched. */
export function angleBetween(from: Quat, to: Quat): number {
  const d = quatMul(quatInverse(from), to);
  return 2 * Math.atan2(Math.hypot(d[0], d[1], d[2]), Math.abs(d[3]));
}

/** `q` scaled to unit length; null when it has none to scale (all zero, or not finite). */
export function quatNormalize(q: readonly number[]): Quat | null {
  const [x = Number.NaN, y = Number.NaN, z = Number.NaN, w = Number.NaN] = q;
  const n = Math.hypot(x, y, z, w);
  if (!Number.isFinite(n) || n === 0) return null;
  return [x / n, y / n, z / n, w / n];
}

/** `v` rotated by the unit quaternion `q`. */
export function quatRotate(q: Quat, v: Vec3): Vec3 {
  // v' = v + 2w(u×v) + 2u×(u×v), u = q.xyz — the expansion of q·v·q⁻¹ without building quaternions.
  const [x, y, z, w] = q;
  const cx = y * v[2] - z * v[1];
  const cy = z * v[0] - x * v[2];
  const cz = x * v[1] - y * v[0];
  return [
    v[0] + 2 * (w * cx + y * cz - z * cy),
    v[1] + 2 * (w * cy + z * cx - x * cz),
    v[2] + 2 * (w * cz + x * cy - y * cx),
  ];
}

/** The shortest rotation turning unit vector `from` onto unit vector `to`. Opposite vectors have no single shortest
 * turn: a half turn about an axis across `from` is returned. */
export function quatFromTo(from: Vec3, to: Vec3): Quat {
  const r = from[0] * to[0] + from[1] * to[1] + from[2] * to[2] + 1;
  if (r < SMALL) {
    // Half turn: about whichever axis lies across `from`, built from its smaller components.
    const axis: Vec3 = Math.abs(from[0]) > Math.abs(from[2]) ? [-from[1], from[0], 0] : [0, -from[2], from[1]];
    return quatNormalize([axis[0], axis[1], axis[2], 0]) ?? [0, 0, 0, 1];
  }
  const cross: Vec3 = [
    from[1] * to[2] - from[2] * to[1],
    from[2] * to[0] - from[0] * to[2],
    from[0] * to[1] - from[1] * to[0],
  ];
  return quatNormalize([cross[0], cross[1], cross[2], r]) ?? [0, 0, 0, 1];
}

/** `q` taken `x` of the way along its own axis, the shorter way: none at 0, all of it at 1 — a weighted turn. */
export function quatPow(q: Quat, x: number): Quat {
  const v = quatLog(quatAbs(q));
  return quatExp([v[0] * x, v[1] * x, v[2] * x]);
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
