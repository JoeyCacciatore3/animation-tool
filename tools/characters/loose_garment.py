"""Loose garments for the human base: a garment's own mesh built from rings round the body with ease, and the shared
weight soft cap. Imported by the Blender build scripts (docs/characters/human-base.md §6).

A trouser is rings: round the hips from the crotch up to the waist, then down each leg to the hem. Each ring is the
body's outline in that plane (its convex hull — what a tape measure follows) scaled out to the body's girth plus the
style's ease, so the cloth hangs clear of the skin instead of following it. The two legs share the hip ring's halves
and a crotch seam under the body, so the surface is one piece of quads. Every count comes from config, so every body
gets the same topology.
"""

import math

import numpy as np
from mathutils import Vector

ARM_PREFIXES = ("clavicle", "upperarm", "lowerarm", "hand", "thumb", "index", "middle", "ring", "pinky")


def soft_cap(weights: list[tuple[str, float]], k: int) -> list[tuple[str, float]]:
    """w_i' = max(0, w_i - w_(k+1)), renormalised — continuous across rank swaps (blender-game-characters §3)."""
    ws = sorted(weights, key=lambda t: (-t[1], t[0]))
    if len(ws) > k:
        floor = ws[k][1]
        ws = [(g, w - floor) for g, w in ws[:k] if w - floor > 0] or ws[:k]
    total = sum(w for _, w in ws)
    return [(g, w / total) for g, w in ws]


def openings(faces: list[list[int]]) -> list[list[int]]:
    """The open edge loops of a surface (hem, cuffs, waist, neck), each as its vertices in order."""
    count: dict[tuple[int, int], int] = {}
    for f in faces:
        for k in range(len(f)):
            e = (min(f[k], f[k - 1]), max(f[k], f[k - 1]))
            count[e] = count.get(e, 0) + 1
    nxt: dict[int, list[int]] = {}
    for (a, b), c in count.items():
        if c == 1:
            nxt.setdefault(a, []).append(b)
            nxt.setdefault(b, []).append(a)
    loops, seen = [], set()
    for start in sorted(nxt):
        if start in seen:
            continue
        loop, prev, cur = [start], None, start
        seen.add(start)
        while True:
            step = [v for v in nxt[cur] if v != prev]
            if not step or step[0] == start:
                break
            prev, cur = cur, step[0]
            loop.append(cur)
            seen.add(cur)
        loops.append(loop)
    return loops


def closed_tree(verts: list[Vector], faces: list[list[int]]):
    """A ray-test tree of the surface with its openings capped: a ray from the body inside a trouser leg must not
    escape through the hem and count as uncovered. For testing only — the caps are not cloth."""
    from mathutils.bvhtree import BVHTree

    pts, polys = list(verts), list(faces)
    for loop in openings(faces):
        c = sum((verts[v] for v in loop), Vector()) / len(loop)
        pts.append(c)
        polys += [[loop[k - 1], loop[k], len(pts) - 1] for k in range(len(loop))]
    return BVHTree.FromPolygons(pts, polys)


def hang(coords: list[Vector], torso: list[bool], axis_y: float, sector_deg: float) -> list[Vector]:
    """Cloth hangs straight down from the widest point above it: each torso point is moved out, horizontally from the
    body's vertical axis (x = 0, y = `axis_y`), to the largest radius of the torso points above it in the same
    sector round the body — so a tee falls from the chest and the shoulder blades instead of following the hollow
    under the chest or the navel."""
    pts = [c.copy() for c in coords]
    idx = [i for i, t in enumerate(torso) if t]
    ang = {i: math.atan2(coords[i].x, -(coords[i].y - axis_y)) for i in idx}
    rad = {i: math.hypot(coords[i].x, coords[i].y - axis_y) for i in idx}
    half = math.radians(sector_deg) / 2
    for i in idx:
        reach = max(rad[j] for j in idx if coords[j].z >= coords[i].z and
                    abs((ang[j] - ang[i] + math.pi) % (2 * math.pi) - math.pi) <= half)
        if reach > rad[i] > 1e-9:
            s = reach / rad[i]
            pts[i] = Vector((coords[i].x * s, axis_y + (coords[i].y - axis_y) * s, coords[i].z))
    return pts


def girdle(coords: list[Vector], torso: list[bool], axis_y: float, slab: float) -> list[Vector]:
    """Cloth spans across a hollow the way a tape measure does: each torso point is moved out, horizontally from the
    body's vertical axis, to the convex outline of the torso points within `slab` of its height — bridging between
    the breasts, over the spine's groove and the sternum."""
    pts = [c.copy() for c in coords]
    idx = [i for i, t in enumerate(torso) if t]
    z = np.array([coords[i].z for i in idx])
    xy = np.array([[coords[i].x, coords[i].y - axis_y] for i in idx])
    for k, i in enumerate(idx):
        near = np.abs(z - z[k]) <= slab
        if near.sum() < 3:
            continue
        poly = hull(xy[near])
        r = float(np.hypot(*xy[k]))
        if r < 1e-9 or _inner_distance(poly, np.zeros((1, 2))) <= 0:
            continue  # this height's torso points don't surround the axis (just under the arms): nothing to span
        reach = ray_radius(poly, np.zeros(2), math.atan2(xy[k][1], xy[k][0]))
        if reach > r:
            s = reach / r
            pts[i] = Vector((coords[i].x * s, axis_y + (coords[i].y - axis_y) * s, coords[i].z))
    return pts


def span(coords: list[Vector], faces: list[list[int]], rounds: int, lam: float = 0.5, mu: float = -0.53) -> list[Vector]:
    """Taubin smoothing (Taubin 1995): alternating shrink and inflate steps remove the body's small hollows and bumps
    from a surface lifted off it — cloth spans the spine's groove and the hollow under the chest — without shrinking
    it overall as plain averaging does."""
    nbrs: list[set[int]] = [set() for _ in coords]
    for f in faces:
        for k in range(len(f)):
            nbrs[f[k]].add(f[k - 1])
            nbrs[f[k - 1]].add(f[k])
    pts = np.array([c[:] for c in coords])
    lists = [np.array(sorted(n)) for n in nbrs]
    for _ in range(rounds):
        for factor in (lam, mu):
            mean = np.array([pts[n].mean(axis=0) for n in lists])
            pts = pts + factor * (mean - pts)
    return [Vector(p) for p in pts]


def inpaint_weights(weights: np.ndarray, matched: np.ndarray, edges: np.ndarray, rounds: int = 2000) -> np.ndarray:
    """Fill the weights of unmatched vertices from their matched surroundings, matched rows held fixed: the harmonic
    fill (each unmatched vertex the mean of its neighbours), run until it stops changing. Robust Skin Weights
    Transfer solves a biharmonic system for this step; the harmonic fill is its simpler relative."""
    w = weights.copy()
    free = ~matched
    if not free.any():
        return w
    a, b = edges[:, 0], edges[:, 1]
    count = np.bincount(np.concatenate([a, b]), minlength=len(w)).astype(float)[:, None]
    for _ in range(rounds):
        total = np.zeros_like(w)
        np.add.at(total, a, w[b])
        np.add.at(total, b, w[a])
        new = np.where(count > 0, total / np.maximum(count, 1), w)
        change = float(np.abs(new[free] - w[free]).max())
        w[free] = new[free]
        if change < 1e-6:
            break
    return w


REACH_M = 0.5  # how far a test ray looks: past any garment's distance from the body


def uncovered(closed, body_tree, p: Vector, n: Vector, clearance: float) -> tuple[bool, float | None]:
    """Whether skin point `p` (normal `n`) is left uncovered: its outward ray must meet the cloth at least `clearance`
    away — unless it meets the body first, where the skin faces more skin (pressed thighs, the crotch) and no cloth
    belongs between. Returns (uncovered, distance to the cloth). The fit and the check after it both use this."""
    start = p + n * 1e-4
    _, _, _, cloth = closed.ray_cast(start, n, REACH_M)
    _, _, _, skin = body_tree.ray_cast(start, n, REACH_M)
    if skin is not None and (cloth is None or skin < cloth):
        return False, cloth
    return cloth is None or cloth < clearance, cloth


def clear_body(verts: list[Vector], faces: list[list[int]], points, normals, body_tree, clearance: float,
               rounds: int = 20) -> int:
    """Push cloth out past every body point that stands outside it or closer than `clearance` (garments reference §2
    step 3): where `uncovered`, the nearest cloth face moves out along the body's normal. Returns the rounds used;
    fails if points remain."""
    from mathutils.bvhtree import BVHTree

    for r in range(rounds):
        tree = BVHTree.FromPolygons(verts, faces)
        closed = closed_tree(verts, faces)
        moves: dict[int, Vector] = {}
        for p, n in zip(points, normals):
            bad, dist = uncovered(closed, body_tree, p, n, clearance)
            if not bad:
                continue
            hit = dist
            q, _, f, _ = tree.find_nearest(p)
            need = (p - q).dot(n) + clearance if hit is None else clearance - dist
            for v in faces[f]:
                step = n * max(need, 1e-4)
                if v not in moves or step.length > moves[v].length:
                    moves[v] = step
        if not moves:
            return r
        for v, step in moves.items():
            verts[v] = verts[v] + step
    left = []
    closed = closed_tree(verts, faces)
    for p, n in zip(points, normals):
        bad, dist = uncovered(closed, body_tree, p, n, clearance)
        if bad:
            left.append(f"({p.x:.3f}, {p.y:.3f}, {p.z:.3f}) n=({n.x:.2f}, {n.y:.2f}, {n.z:.2f}) cloth at {dist}")
    raise ValueError(f"cloth still inside the body after {rounds} rounds at {len(left)} points: {left[:6]}")


class BodySections:
    """Plane sections of the body's skin, leaving out the arms (in the A-pose the hands hang at hip height)."""

    def __init__(self, body, skin_faces: list[int]):
        mesh = body.data
        self.co = np.array([v.co[:] for v in mesh.vertices])
        names = [g.name for g in body.vertex_groups]
        arm = np.zeros(len(mesh.vertices), bool)
        for v in mesh.vertices:
            if v.groups:
                top = max(v.groups, key=lambda g: g.weight)
                arm[v.index] = names[top.group].startswith(ARM_PREFIXES)
        edges = set()
        for f in skin_faces:
            vs = mesh.polygons[f].vertices
            for k in range(len(vs)):
                a, b = vs[k], vs[k - 1]
                edges.add((min(a, b), max(a, b)))
        e = np.array(sorted(edges))
        keep = ~(arm[e[:, 0]] | arm[e[:, 1]])
        self.edges = e[keep]

    def cut(self, point: Vector, normal: Vector) -> np.ndarray:
        """Points where the skin's edges cross the plane."""
        p, n = np.array(point[:]), np.array(normal[:])
        d = (self.co - p) @ n
        a, b = self.edges[:, 0], self.edges[:, 1]
        cross = d[a] * d[b] < 0
        on = np.unique(self.edges[np.abs(d[self.edges]) < 1e-7])  # vertices lying on the plane (a centre line)
        a, b = a[cross], b[cross]
        t = (d[a] / (d[a] - d[b]))[:, None]
        return np.concatenate([self.co[a] + t * (self.co[b] - self.co[a]), self.co[on]])


def hull(points: np.ndarray) -> np.ndarray:
    """Convex hull of 2D points, counter-clockwise (monotone chain)."""
    pts = sorted(set(map(tuple, np.round(points, 7))))
    if len(pts) < 3:
        raise ValueError("fewer than 3 points in a section")

    def half(seq):
        out: list = []
        for q in seq:
            while len(out) >= 2 and (out[-1][0] - out[-2][0]) * (q[1] - out[-2][1]) - (out[-1][1] - out[-2][1]) * (q[0] - out[-2][0]) <= 0:
                out.pop()
            out.append(q)
        return out

    lower, upper = half(pts), half(reversed(pts))
    return np.array(lower[:-1] + upper[:-1])


def perimeter(poly: np.ndarray) -> float:
    return float(np.linalg.norm(poly - np.roll(poly, -1, axis=0), axis=1).sum())


def _inner_distance(poly: np.ndarray, pts: np.ndarray) -> float:
    """Smallest distance from `pts` to the edges of the closed polygon `poly`, negative when a point lies outside it
    (the polygon is convex or close to it: rays from inside a convex outline)."""
    area = 0.5 * float(np.dot(poly[:, 0], np.roll(poly[:, 1], -1)) - np.dot(poly[:, 1], np.roll(poly[:, 0], -1)))
    sign = 1.0 if area > 0 else -1.0
    worst = math.inf
    for p, q in zip(poly, np.roll(poly, -1, axis=0)):
        e = q - p
        length = float(np.hypot(*e))
        if length < 1e-12:
            continue
        d = sign * ((pts[:, 1] - p[1]) * e[0] - (pts[:, 0] - p[0]) * e[1]) / length
        worst = min(worst, float(d.min()))
    return worst


def ray_radius(poly: np.ndarray, centre: np.ndarray, angle: float) -> float:
    """Distance from `centre` to the convex polygon's edge along the direction `angle` (centre inside)."""
    d = np.array([math.cos(angle), math.sin(angle)])
    best = 0.0
    for p, q in zip(poly, np.roll(poly, -1, axis=0)):
        e = q - p
        den = d[0] * e[1] - d[1] * e[0]
        if abs(den) < 1e-12:
            continue
        w = p - centre
        r = (w[0] * e[1] - w[1] * e[0]) / den
        s = (w[0] * d[1] - w[1] * d[0]) / den
        if r > 0 and -1e-9 <= s <= 1 + 1e-9:
            best = max(best, r)
    if best <= 0:
        raise ValueError("ray from the section's centre missed its outline")
    return best


class Ring:
    """A plane section's outline in a basis (u, w) of the plane: u points to the body's front, w to the side angles
    rise towards; its hull in that basis, and the hull's centroid as the centre rays start from."""

    def __init__(self, sections: BodySections, point: Vector, normal: Vector, u: Vector, w: Vector, keep):
        self.n = normal.normalized()
        self.u = (u - self.n * u.dot(self.n)).normalized()
        w = w - self.n * w.dot(self.n) - self.u * w.dot(self.u)
        self.w = w.normalized()
        self.point = point
        pts = sections.cut(point, self.n)
        pts = pts[[keep(Vector(p)) for p in pts]]
        rel = pts - np.array(point[:])
        flat = np.stack([rel @ np.array(self.u[:]), rel @ np.array(self.w[:])], axis=1)
        self.poly = hull(flat)
        self.girth = perimeter(self.poly)
        self.centre = self.poly.mean(axis=0)

    def to3d(self, xy) -> Vector:
        return self.point + self.u * float(xy[0]) + self.w * float(xy[1])

    def angle_of(self, p: Vector) -> float:
        rel = p - self.point
        return math.atan2(rel.dot(self.w) - self.centre[1], rel.dot(self.u) - self.centre[0])

    def points(self, angles, girth: float, clearance: float) -> tuple[list[Vector], float]:
        """Points on the outline scaled about its centre to `girth`, one per angle — and further out where needed so
        the polygon through them (what the faces span) keeps `clearance` from every point of the outline."""
        radii = np.array([ray_radius(self.poly, self.centre, a) for a in angles])
        dirs = np.array([[math.cos(a), math.sin(a)] for a in angles])
        scale = max(girth / self.girth, 1.0)
        for _ in range(200):
            poly = self.centre + dirs * (radii * scale)[:, None]
            if _inner_distance(poly, self.poly) >= clearance:
                break
            scale *= 1.005
        else:
            raise ValueError("could not clear the body's outline")
        return [self.to3d(p) for p in poly], scale


def trousers(sections: BodySections, bone, spec: dict, side: float) -> tuple[list[Vector], list[list[int]], dict]:
    """Vertices and quads of loose trousers on one body. `bone(name)` gives (head, tail) in rest space; `side` is the
    sign of x on the character's left."""
    ease, rings = spec["ease"], spec["rings"]
    m, k_seam = rings["around"], rings["crotch_seam"]
    if m % 2:
        raise ValueError("rings.around must be even (half per leg)")
    pelvis_z = bone("pelvis")[0].z
    waist = next(o for o in spec["openings"] if "level_above_pelvis_m" in o)
    waist_z = pelvis_z + waist["level_above_pelvis_m"]
    knee_z = bone("calf_l")[0].z
    mid = np.abs(sections.co[:, 0]) < 0.002
    under = mid & (sections.co[:, 2] < pelvis_z) & (sections.co[:, 2] > knee_z)
    crotch_z = float(sections.co[under, 2].min())
    hip_z = crotch_z + spec["crotch_rise_m"]
    front, left = Vector((0, -1, 0)), Vector((side, 0, 0))
    up = Vector((0, 0, 1))
    metrics: dict = {"crotch_z": round(crotch_z, 4)}

    # Round the hips: rings from just above the crotch to the waist; point 0 at the front, rising towards the left.
    angles = [2 * math.pi * j / m for j in range(m)]
    pelvis_rings = []
    for i, z in enumerate(np.linspace(hip_z, waist_z, rings["pelvis"])):
        t = i / (rings["pelvis"] - 1)
        ring = Ring(sections, Vector((0, 0, float(z))), up, front, left, lambda p: (p - Vector((0, 0, p.z))).length < 0.4)
        pts, _ = ring.points(angles, ring.girth + ease["hip_m"] + t * (ease["waist_m"] - ease["hip_m"]), spec["clearance_m"])
        for p in pts:  # the body is mirror-symmetric: the centre line stays on x = 0
            if abs(p.x) < 1e-9:
                p.x = 0.0
        pelvis_rings.append(pts)
    hip = pelvis_rings[0]
    for j in (0, m // 2):
        hip[j].x = 0.0
    metrics["hip_girth"] = round(sum((hip[j] - hip[j - 1]).length for j in range(m)), 3)

    # The crotch seam, front to back under the body, the body's own centre-line curve lowered by the crotch ease.
    mid_cut = sections.cut(Vector((0, 0, 0)), Vector((1, 0, 0)))
    low = mid_cut[(mid_cut[:, 2] < hip_z) & (mid_cut[:, 2] > knee_z)]
    f, b = hip[0], hip[m // 2]
    window = abs(b.y - f.y) / k_seam
    seam = []
    for i in range(1, k_seam):
        y = f.y + (b.y - f.y) * i / k_seam
        near = low[np.abs(low[:, 1] - y) <= window]
        # The underside is the lowest body point near this depth (the front and back surfaces rise from it).
        z_body = float(near[:, 2].min()) if len(near) else hip_z
        seam.append(Vector((0.0, y, min(hip_z, z_body - ease["crotch_drop_m"]))))

    verts: list[Vector] = [p for ring in pelvis_rings for p in ring]
    faces: list[list[int]] = []
    for i in range(rings["pelvis"] - 1):
        for j in range(m):
            a, c = i * m, (i + 1) * m
            faces.append([a + j, a + (j + 1) % m, c + (j + 1) % m, c + j])
    seam_ids = list(range(len(verts), len(verts) + len(seam)))
    verts += seam

    # Each leg: the top ring is the hip ring's half on that side plus the seam back to front; the rings below are
    # cut across the leg (hip joint to ankle) at the top ring's angles.
    for s, suffix in ((side, "l"), (-side, "r")):
        half = list(range(0, m // 2 + 1)) if s == side else [0] + list(range(m - 1, m // 2 - 1, -1))
        top = half + list(reversed(seam_ids))
        head = bone(f"thigh_{suffix}")[0]
        axis = (bone(f"foot_{suffix}")[0] - head).normalized()
        cuff = next(o for o in spec["openings"] if o.get("per_side"))
        a, t = bone(f"{cuff['across_bone']}_{suffix}")
        d_hem = (a + (t - a) * cuff["at"] - head).dot(axis)
        d_top = (crotch_z - ease["crotch_drop_m"] - spec["leg_start_below_crotch_m"] - head.z) / axis.z
        d_knee = (bone(f"calf_{suffix}")[0] - head).dot(axis)
        # Angles rise towards the leg's outer side, so both legs run front → outer → back → inner.
        outer = Vector((s, 0, 0))
        keep = lambda p, s=s: p.x * s > 0
        first = Ring(sections, head + axis * d_top, axis, front, outer, keep)
        leg_angles = [first.angle_of(verts[v]) for v in top]
        knee = Ring(sections, head + axis * d_knee, axis, front, outer, keep)
        g_top, g_knee = first.girth + ease["thigh_m"], knee.girth + ease["knee_m"]
        previous = top
        scales = []
        for i, d in enumerate(np.linspace(d_top, d_hem, rings["leg"])):
            ring = Ring(sections, head + axis * float(d), axis, front, outer, keep)
            if d <= d_knee:
                girth = g_top + (g_knee - g_top) * (d - d_top) / (d_knee - d_top)
            else:
                girth = g_knee + (ease["hem_round_m"] - g_knee) * (d - d_knee) / (d_hem - d_knee)
            pts, scale = ring.points(leg_angles, girth, spec["clearance_m"])
            for p in pts:  # a leg's cloth never crosses the centre line into the other leg's
                if p.x * s < 0:
                    p.x = 0.0
            scales.append(scale)
            ids = list(range(len(verts), len(verts) + len(pts)))
            verts += pts
            n = len(ids)
            for j in range(n):
                faces.append([previous[j], previous[(j + 1) % n], ids[(j + 1) % n], ids[j]])
            previous = ids
        metrics[f"leg_{suffix}"] = {"thigh_girth": round(first.girth, 3), "knee_girth": round(knee.girth, 3),
                                    "widest_scale": round(max(scales), 3)}
    return verts, faces, metrics

