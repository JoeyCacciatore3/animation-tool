"""Retopology of a dense generated character mesh, measured: one closed surface, a light triangle input, then quad
meshes from LCQRemesh (closed edge loops) and from Blender's QuadriFlow at the same quad counts, each measured against
the closed surface and rendered with its loops.

    ~/ai-tools/miniforge3/bin/conda run -n lcqremesh python tools/characters/retopo.py \
        --mesh DENSE.ply --out-dir OUT --quads 2000 5000 10000

Runs in LCQRemesh's environment (`~/ai-tools/lcqremesh`, docs/research.md §3k), which also carries Blender 5.3.1 as
the `bpy` module. Blender, QuadriFlow, libQEx and SuiteSparse are GPL tools here; the meshes they make are ours.

Everything happens in one frame — centred, longest side 2, LCQRemesh's benchmark standard — and retopo.json keeps the
transform back to the input's units:
 1. Closed surface, by an inside test that needs no face orientation: on a voxel grid, nodes within --wall-voxels
    of the surface are wall and the outside is flooded from a corner; then a closing in exact distances (the
    flooded outside's boundary, one wall out, and the level one wall back inside it), extracted by marching cubes
    (scikit-image). Overlapping shells fuse, inner pieces vanish, gaps narrower than about two walls seal.
    TRELLIS.2 meshes need this: their faces point inconsistently, which broke Blender's voxel remesh and the
    generalized winding number (docs/research.md §3k). The largest piece is kept. The voxel is a share of the next
    step's mean edge, so the grid does not limit it. With --mirror, one half of the field is copied onto the other
    first, so the surface is mirror-exact.
 2. Light input: OpenMesh quadric decimation to --vertices (the paper's inputs: about 20k), then points closer than
    QuadriFlow's zero-length limit merged; written once, and both remeshers read that file.
 3. LCQRemesh with AutoRemesher's local cross field, and QuadriFlow with X mirror symmetry, per quad count.
 4. Doublets (valence-2 vertices) removed from each result (the raw file kept as raw.obj); then per result, against
    the closed surface: distance both ways on --samples surface points (mean, p95, max, as % of
    height), closed edge loops and irregular vertices (LCQRemesh's own `edge_loops`, the count its report gives),
    quad quality (its scaled Jacobians), and renders with loops in red (its renderer).
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import trimesh

# QuadriFlow refuses a mesh with an edge whose ends lie within 1e-4 of each other on every axis (Blender 5.3,
# editors/object/object_remesh.cc, mesh_is_manifold_consistent: compare_v3v3(..., 1e-4f)); merging points closer than
# that box's diagonal clears every such edge.
QUADRIFLOW_ZERO_EDGE = 1e-4
MERGE_DISTANCE = QUADRIFLOW_ZERO_EDGE * math.sqrt(3)
# QuadriFlow's symmetry remeshes one half and mirrors it, meaning to weld the halves within 0.005
# (object_remesh.cc, QUADRIFLOW_MIRROR_BISECT_TOLERANCE), but its mirror call passes no merge map, so Blender
# 5.3.1 returns the halves unwelded along the plane (mesh_mirror.cc: do_vtargetmap needs r_vert_merge_map). No weld
# distance works: on Nate at 10,000 quads partners lay up to 0.0057 apart and other seam points 0.0051 apart (the
# seam strays up to 0.003 off the plane). The halves are exact mirror images, though, so `quadriflow` welds each
# seam point to the one at its exact mirror position.
# LCQRemesh's benchmark frame: the longest bounding-box side scaled to 2, centred (paper App. B.1).
FRAME_EXTENT = 2.0


def parse() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--mesh", type=Path, required=True, help="dense triangle mesh (.ply or .obj), Z up")
    p.add_argument("--out-dir", type=Path, required=True)
    p.add_argument("--quads", type=int, nargs="+", required=True, help="target quad counts to remesh at")
    # The paper's inputs: "decimated to about 20k vertices" (App. B.1).
    p.add_argument("--vertices", type=int, default=20000)
    # STARTING VALUE: voxel size as a share of the decimated mesh's mean edge; a half samples every edge twice.
    p.add_argument("--voxel-share", type=float, default=0.5)
    # Flood-fill wall in voxels. One voxel stops a closed sheet (a node lies within sqrt(3)/2 voxel of any surface
    # point), but generated meshes have holes: measured on Nate clean-v1 (2026-12-13), 1 leaked into the chest
    # (solid volume 0.0076), 2 and 3 sealed (0.1378, 0.1368), 5 began bridging the gap between the thighs.
    p.add_argument("--wall-voxels", type=float, default=2.0)
    # Surface samples per measured mesh; the paper's Chamfer distance uses 20k (App. B.2).
    p.add_argument("--samples", type=int, default=20000)
    # LCQRemesh processes, one per collar size tried; capped below its default 10 for a shared workstation.
    p.add_argument("--workers", type=int, default=4)
    # Mirror the closed surface across x = 0 of the frame (the bounding-box centre; a figure with one-sided gear needs
    # its plane measured first): keep his left (+X; the figure faces -Y) or right half, or auto = whichever changes
    # the shape least, measured. For bodies designed symmetric, so the topology comes out symmetric too.
    p.add_argument("--mirror", choices=("off", "auto", "left", "right"), default="off")
    p.add_argument("--seed", type=int, default=0)
    return p.parse_args()


def log(message: str) -> None:
    print(f"[retopo] {message}", flush=True)


# --- mesh files and checks ------------------------------------------------------------------------------------------


def write_obj(path: Path, vertices: np.ndarray, faces) -> None:
    """Plain OBJ, our own writer: no axis conversion, vertex order kept."""
    lines = [f"v {x:.9g} {y:.9g} {z:.9g}" for x, y, z in vertices]
    lines += ["f " + " ".join(str(int(i) + 1) for i in face) for face in faces]
    path.write_text("\n".join(lines) + "\n")


def triangulate(faces) -> np.ndarray:
    """Polygons as a fan of triangles from each one's first corner."""
    return np.array([(f[0], f[k], f[k + 1]) for f in faces for k in range(1, len(f) - 1)], dtype=np.int64)


def surface_check(faces, vertex_count: int) -> dict:
    """Open edges, edges shared by more than two faces, unused vertices, pieces (joined by edges), and the genus when
    the mesh is one closed piece. On the faces' own edges, never a triangulation's: at a valence-2 vertex two quads
    share both diagonals' ends, so their diagonals would coincide and read as edges on four faces."""
    import scipy.sparse as sparse
    from scipy.sparse.csgraph import connected_components

    if isinstance(faces, np.ndarray):
        edges = np.stack([faces, np.roll(faces, -1, axis=1)], axis=-1).reshape(-1, 2)
    else:
        edges = np.array([(f[i], f[(i + 1) % len(f)]) for f in faces for i in range(len(f))])
    unique, counts = np.unique(np.sort(edges, axis=1), axis=0, return_counts=True)
    used = np.unique(unique)
    graph = sparse.coo_matrix((np.ones(len(unique)), (unique[:, 0], unique[:, 1])), shape=(vertex_count,) * 2)
    labels = connected_components(graph, directed=False)[1]
    pieces = len(np.unique(labels[used]))
    result = {"vertices": int(len(used)), "unused_vertices": vertex_count - int(len(used)), "faces": len(faces),
              "open_edges": int((counts == 1).sum()), "overshared_edges": int((counts > 2).sum()), "pieces": pieces}
    if result["open_edges"] == 0 and result["overshared_edges"] == 0 and pieces == 1:
        result["genus"] = (2 - (len(used) - len(unique) + len(faces))) // 2
    return result


def quadriflow_short_edges(vertices: np.ndarray, tris: np.ndarray) -> int:
    """Edges QuadriFlow counts as zero length (see QUADRIFLOW_ZERO_EDGE)."""
    edges = np.unique(np.sort(np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]), axis=1), axis=0)
    return int((np.abs(vertices[edges[:, 0]] - vertices[edges[:, 1]]) < QUADRIFLOW_ZERO_EDGE).all(axis=1).sum())


def surface_distance(query, points: np.ndarray, chunk: int = 500_000) -> np.ndarray:
    """Distance from each point to a mesh's surface, by LCQRemesh's compiled nearest-two search (`query` from its
    `surface_query`). Its `on_surface` sends ties between equally near faces to trimesh, only to choose which face;
    the distance is the same, and on grid nodes far from a dense mesh nearly everything ties and trimesh runs out of
    memory (43 M candidate faces on Nate)."""
    from lcqremesh.mesh import proximity
    from trimesh.triangles import closest_point

    if query.legacy:
        raise ValueError("the mesh has degenerate triangles; the compiled search does not serve it")
    out = np.empty(len(points))
    for start in range(0, len(points), chunk):
        part = np.ascontiguousarray(points[start:start + chunk], dtype=np.float64)
        ids = proximity._nearest_two(query.triangles, query.order, query.bounds, query.children, query.leaves, part)
        nearest = closest_point(query.triangles[ids.reshape(-1)], np.repeat(part, 2, axis=0)).reshape(-1, 2, 3)
        out[start:start + chunk] = np.linalg.norm(part[:, None, :] - nearest, axis=2).min(axis=1)
    return out


def remove_doublets(vertices: np.ndarray, faces) -> tuple[np.ndarray, list, int]:
    """Merge the two quads at every valence-2 vertex into one quad over their four other corners, dropping the
    vertex; repeat while a merge makes a new one; drop unused vertices. Such a pair shares both of the vertex's
    edges, so the quads are nearly degenerate: on Nate's LCQRemesh results 13 of 14 folded quads touched one."""
    faces = [list(map(int, f)) for f in faces]
    removed = 0
    while True:
        incident: dict[int, list[int]] = {}
        for index, face in enumerate(faces):
            for corner in face:
                incident.setdefault(corner, []).append(index)
        merged: set[int] = set()
        for vertex, owners in incident.items():
            if len(owners) != 2 or merged & set(owners) or any(len(faces[i]) != 4 for i in owners):
                continue
            first, second = (faces[i][faces[i].index(vertex):] + faces[i][:faces[i].index(vertex)] for i in owners)
            _, b, x, a = first  # edges v>b, b>x, x>a, a>v
            _, a2, y, b2 = second  # the neighbour runs the shared edges the other way: v>a, ..., b>v
            if (a2, b2) != (a, b) or len({a, y, b, x}) < 4:
                continue
            faces[owners[0]] = [a, y, b, x]
            faces[owners[1]] = []
            merged.update(owners)
            removed += 1
        faces = [f for f in faces if f]
        if not merged:
            break
    used = np.unique(np.concatenate([np.asarray(f) for f in faces]))
    remap = np.full(len(vertices), -1, dtype=np.int64)
    remap[used] = np.arange(len(used))
    return vertices[used], [remap[f].tolist() for f in faces], removed


def largest_piece(vertices: np.ndarray, tris: np.ndarray) -> tuple[np.ndarray, np.ndarray, dict]:
    mesh = trimesh.Trimesh(vertices, tris, process=False)
    pieces = sorted(trimesh.graph.connected_components(mesh.face_adjacency, nodes=np.arange(len(tris))),
                    key=len, reverse=True)
    kept = mesh.submesh([pieces[0]], append=True, repair=False)
    dropped_area = float(sum(mesh.area_faces[p].sum() for p in pieces[1:]))
    return (np.asarray(kept.vertices), np.asarray(kept.faces),
            {"pieces_dropped": len(pieces) - 1, "dropped_area_share": dropped_area / float(mesh.area)})


# --- Blender ---------------------------------------------------------------------------------------------------------


def blender_object(vertices: np.ndarray, faces, name: str):
    """A fresh Blender session holding one mesh object, active and selected."""
    import bpy

    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(np.asarray(vertices).tolist(), [], np.asarray(faces).tolist())
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    return obj


def blender_arrays(mesh) -> tuple[np.ndarray, list]:
    co = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get("co", co)
    sizes = np.empty(len(mesh.polygons), dtype=np.int64)
    mesh.polygons.foreach_get("loop_total", sizes)
    corners = np.empty(len(mesh.loops), dtype=np.int64)
    mesh.loops.foreach_get("vertex_index", corners)
    return co.reshape(-1, 3), [f.tolist() for f in np.split(corners, np.cumsum(sizes)[:-1])]


def merge_close_points(vertices: np.ndarray, tris: np.ndarray) -> tuple[np.ndarray, np.ndarray, int]:
    import bpy  # noqa: F401 -- Blender as a Python module makes bmesh importable only once bpy is loaded
    import bmesh

    obj = blender_object(vertices, tris, "light")
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    before = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=MERGE_DISTANCE)
    bm.to_mesh(obj.data)
    merged = before - len(bm.verts)
    bm.free()
    out_vertices, faces = blender_arrays(obj.data)
    return out_vertices, np.asarray(faces, dtype=np.int64), merged


def quadriflow(vertices: np.ndarray, tris: np.ndarray, quads: int, seed: int) -> tuple[np.ndarray, list]:
    import bpy  # Blender as a Python module makes bmesh importable only once bpy is loaded
    import bmesh

    obj = blender_object(vertices, tris, "input")
    obj.data.use_mirror_x = True  # what use_mesh_symmetry mirrors across; the figure is centred on X = 0
    result = bpy.ops.object.quadriflow_remesh(
        mode="FACES", target_faces=quads, use_mesh_symmetry=True, use_preserve_sharp=False,
        use_preserve_boundary=False, preserve_attributes=False, smooth_normals=False, seed=seed)
    if result != {"FINISHED"}:
        raise RuntimeError(f"QuadriFlow returned {result}")
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    pairs: dict[tuple[float, float, float], list] = {}
    for vertex in bm.verts:
        if vertex.is_boundary:
            pairs.setdefault((abs(vertex.co.x), vertex.co.y, vertex.co.z), []).append(vertex)
    odd = [group for group in pairs.values() if len(group) != 2]
    if odd:
        bm.free()
        raise RuntimeError(f"QuadriFlow seam: {len(odd)} points without exactly one mirror partner")
    for kept, other in pairs.values():
        kept.co.x = 0.0  # a symmetric surface's seam lies on the plane
    bmesh.ops.weld_verts(bm, targetmap={other: kept for kept, other in pairs.values()})
    bm.to_mesh(obj.data)
    bm.free()
    out_vertices, faces = blender_arrays(obj.data)
    # Its mirrored half can still meet itself wrongly at the seam (seen once on Nate: two quads running one seam edge
    # the same way, at a crease near the plane); such a result is reported as failed, not measured.
    check = surface_check(faces, len(out_vertices))
    if check["open_edges"] or check["overshared_edges"] or check["pieces"] != 1:
        raise RuntimeError(f"QuadriFlow result is not one closed surface after the seam weld: {check}")
    return out_vertices, faces


# --- steps -----------------------------------------------------------------------------------------------------------


def flood_fill_field(vertices: np.ndarray, tris: np.ndarray, voxel: float,
                     wall: float) -> tuple[np.ndarray, np.ndarray]:
    """Signed distance to the closed outer surface of a triangle soup, whatever way its faces point (see step 1
    above), on a grid whose X nodes lie symmetric about x = 0 (node n at x = 0), so a mirror is an index flip. `wall`:
    nodes this close to the surface block the flood, so holes up to about twice it seal and gaps up to about twice
    it bridge. Returns the field (negative inside) and the grid's lowest corner."""
    from lcqremesh.mesh.proximity import surface_query
    from scipy import ndimage
    from scipy.spatial import cKDTree

    pad = wall + 3 * voxel  # the outside must surround the figure, corner included
    lower = vertices.min(axis=0) - pad
    counts = np.ceil((vertices.max(axis=0) + pad - lower) / voxel).astype(int) + 1
    half = int(np.ceil((np.abs(vertices[:, 0]).max() + pad) / voxel))
    lower[0], counts[0] = -half * voxel, 2 * half + 1
    axes = [lower[k] + voxel * np.arange(counts[k]) for k in range(3)]
    grid = np.stack(np.meshgrid(*axes, indexing="ij"), axis=-1).reshape(-1, 3)
    # Exact distances only near the surface: every surface point lies within the longest edge of a vertex, so a
    # node whose nearest vertex is farther than wall + longest edge is surely beyond the wall. Far nodes keep their
    # nearest-vertex distance, which only has to stay above the wall (their sign is all marching cubes reads there).
    edges = np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]])
    longest = float(np.linalg.norm(vertices[edges[:, 0]] - vertices[edges[:, 1]], axis=1).max())
    distance = cKDTree(vertices).query(grid, workers=-1)[0]
    near = distance <= wall + longest
    distance[near] = surface_distance(surface_query(trimesh.Trimesh(vertices, tris, process=False)), grid[near])
    distance = distance.reshape(counts)
    labels, _ = ndimage.label(distance > wall)  # 6-connected open space
    outside = labels == labels[0, 0, 0]
    # The closing in exact distances, not voxel labels (a label-based closing compares grid-step distances with the
    # wall and left a visible stair pattern on Nate): first the flooded outside's boundary, the surface `wall` out from
    # the figure, placed by the exact distance; then the level `wall` back inside it, by exact distance to it. Where
    # the figure is smooth at the wall's scale that level is the figure's own outer surface; narrower gaps fill round.
    offset = np.where(outside | (distance <= wall), distance - wall, -voxel)  # inner cavities count as inside
    offset_vertices, offset_faces = level_surface(offset, lower, voxel)
    back = np.where(outside, distance - wall, distance)  # bounds where exactness is not needed: only the sign is read
    band = (distance <= 2 * wall + 2 * voxel).reshape(-1)
    back.reshape(-1)[band] = surface_distance(
        surface_query(trimesh.Trimesh(offset_vertices, offset_faces, process=False)), grid[band])
    return np.where(offset > 0, back, -back) + wall, lower


def mirrored_field(field: np.ndarray, keep: str) -> np.ndarray:
    """The field with one half copied onto the other across x = 0 (the grid's middle X node). The figure faces -Y,
    so his left is +X."""
    half = field.shape[0] // 2
    out = field.copy()
    if keep == "left":
        out[:half] = field[half + 1:][::-1]
    else:
        out[half + 1:] = field[:half][::-1]
    return out


def field_surface(field: np.ndarray, lower: np.ndarray, voxel: float) -> tuple[np.ndarray, np.ndarray, dict]:
    """The field's zero level by marching cubes, its largest piece kept."""
    return largest_piece(*level_surface(field, lower, voxel))


def level_surface(field: np.ndarray, lower: np.ndarray, voxel: float) -> tuple[np.ndarray, np.ndarray]:
    """The field's zero level by marching cubes, every piece."""
    from skimage.measure import marching_cubes

    # Negative inside; with this field "descent" winds the faces outward (checked by the positive-volume gate in main;
    # "ascent" came out inward on a capsule).
    vertices, faces, _, _ = marching_cubes(field, level=0.0, spacing=(voxel,) * 3, gradient_direction="descent")
    # A node lying almost on the surface yields one point from several cube edges, with zero-area triangles between
    # the copies (196 on a capsule): weld identical positions, drop the triangles that collapse.
    vertices, inverse = np.unique(vertices, axis=0, return_inverse=True)
    faces = inverse.reshape(-1)[faces]
    faces = faces[(faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])]
    return vertices + lower, np.asarray(faces, dtype=np.int64)


def decimate(vertices: np.ndarray, tris: np.ndarray, target: int) -> tuple[np.ndarray, np.ndarray]:
    """OpenMesh quadric edge collapses down to `target` vertices — the decimator of LCQRemesh's benchmark. Its
    Hausdorff, normal-deviation and aspect-ratio bounds are per-mesh recipe values in a gated dataset, not published;
    quadric error alone orders the collapses here, and the result's distance is measured instead."""
    import openmesh as om

    mesh = om.TriMesh(np.ascontiguousarray(vertices, dtype=np.float64), np.ascontiguousarray(tris, dtype=np.int32))
    decimater = om.TriMeshDecimater(mesh)
    handle = om.TriMeshModQuadricHandle()
    decimater.add(handle)
    decimater.initialize()
    decimater.decimate_to(target)
    mesh.garbage_collection()
    if mesh.n_vertices() > target:
        raise RuntimeError(f"decimation stopped at {mesh.n_vertices()} vertices, above {target}")
    return np.asarray(mesh.points(), dtype=np.float64), np.asarray(mesh.fv_indices(), dtype=np.int64)


def distances(query, points: np.ndarray, height: float) -> dict:
    d = surface_distance(query, points) / height * 100
    return {"mean_pct": float(d.mean()), "p95_pct": float(np.percentile(d, 95)), "max_pct": float(d.max())}


def measure(path: Path, reference, reference_points: np.ndarray, height: float, samples: int, seed: int) -> dict:
    from lcqremesh.mesh import metrics
    from lcqremesh.mesh.proximity import surface_query
    from lcqremesh.mesh.topology import read_polygons
    from lcqremesh.param.remesh import edge_loops

    vertices, faces = read_polygons(path)
    quads = np.array([f for f in faces if len(f) == 4], dtype=np.int64).reshape(-1, 4)
    mesh = trimesh.Trimesh(vertices, triangulate(faces), process=False)
    points = trimesh.sample.sample_surface(mesh, samples, seed=seed)[0]
    loops = edge_loops(vertices, quads)
    quality = metrics.quality(vertices, quads)
    return {
        "faces": len(faces), "quads": int(len(quads)), "not_quads": len(faces) - int(len(quads)),
        "closed_edge_loops": loops["closed_loops"], "loop_edge_fraction": loops["loop_edge_fraction"],
        "loop_families": loops["families"], "irregular_vertices": loops["irregular_vertices"],
        "valences": loops["valences"], "inverted_quads": quality["inverted_quads"],
        "scaled_jacobian_mean": quality.get("scaled_jacobian_mean"),
        "to_surface": distances(reference, points, height),
        "from_surface": distances(surface_query(mesh), reference_points, height),
        "surface": surface_check(faces, len(vertices)),
    }


def render(path: Path, stem: Path) -> Path:
    import contextlib

    from lcqremesh.render import render_loops

    # polyscope writes its .ini settings files into the working folder
    with contextlib.chdir(stem.parent):
        render_loops(path.resolve(), stem.resolve())
    return Path(f"{stem}_all.png")


def main() -> None:
    args = parse()
    from lcqremesh.mesh.proximity import surface_query
    from lcqremesh.mesh.topology import read_polygons

    out = args.out_dir
    out.mkdir(parents=True, exist_ok=True)
    record: dict = {"input": str(args.mesh), "settings": {k: (str(v) if isinstance(v, Path) else v)
                                                         for k, v in vars(args).items()}}

    dense = trimesh.load(args.mesh, process=False)
    lower, upper = dense.bounds
    centre, scale = (lower + upper) / 2, FRAME_EXTENT / float((upper - lower).max())
    dense_vertices = (np.asarray(dense.vertices) - centre) * scale
    dense_tris = np.asarray(dense.faces, dtype=np.int64)
    height = float(np.ptp(dense_vertices[:, 2]))
    record["frame"] = {"centre": centre.tolist(), "scale": scale, "height": height,
                       "note": "frame = (input - centre) * scale; Z up"}
    record["dense"] = surface_check(dense_tris, len(dense_vertices))
    log(f"dense: {record['dense']}")

    # 1. one closed surface
    area = float(trimesh.Trimesh(dense_vertices, dense_tris, process=False).area)
    # mean edge of a closed mesh of `vertices` vertices (about twice as many triangles) made of equilateral
    # triangles covering `area`
    mean_edge = math.sqrt(4 * area / (math.sqrt(3) * 2 * args.vertices))
    voxel = args.voxel_share * mean_edge
    started = time.monotonic()
    field, field_lower = flood_fill_field(dense_vertices, dense_tris, voxel, args.wall_voxels * voxel)
    closed_vertices, closed_tris, dropped = field_surface(field, field_lower, voxel)
    write_obj(out / "closed-surface.obj", closed_vertices, closed_tris)
    if args.mirror != "off":
        # Each kept half against the unmirrored surface, both ways, on --samples points: auto keeps the half that
        # changes the shape least.
        as_made = trimesh.Trimesh(closed_vertices, closed_tris, process=False)
        as_made_query = surface_query(as_made)
        as_made_points = trimesh.sample.sample_surface(as_made, args.samples, seed=args.seed)[0]
        options = {}
        for keep in (("left", "right") if args.mirror == "auto" else (args.mirror,)):
            v, t, info = field_surface(mirrored_field(field, keep), field_lower, voxel)
            candidate = trimesh.Trimesh(v, t, process=False)
            options[keep] = {
                "mesh": (v, t, info),
                "to_unmirrored": distances(as_made_query, trimesh.sample.sample_surface(
                    candidate, args.samples, seed=args.seed)[0], height),
                "from_unmirrored": distances(surface_query(candidate), as_made_points, height)}
        keep = min(options, key=lambda k: options[k]["to_unmirrored"]["mean_pct"]
                   + options[k]["from_unmirrored"]["mean_pct"])
        closed_vertices, closed_tris, dropped = options[keep]["mesh"]
        write_obj(out / "closed-surface-mirrored.obj", closed_vertices, closed_tris)
        record["mirror"] = {"plane": "x = 0 (the frame's bounding-box centre)", "kept": keep,
                            **{k: {m: o[m] for m in ("to_unmirrored", "from_unmirrored")} for k, o in options.items()}}
        log(f"mirror: {record['mirror']}")
    closed = trimesh.Trimesh(closed_vertices, closed_tris, process=False)
    if closed.volume <= 0:
        raise SystemExit("the closed surface winds inward")
    dense_query = surface_query(trimesh.Trimesh(dense_vertices, dense_tris, process=False))
    closed_points = trimesh.sample.sample_surface(closed, args.samples, seed=args.seed)[0]
    record["closed_surface"] = {
        "voxel": voxel, "wall": args.wall_voxels * voxel, "mean_edge_planned": mean_edge, **dropped,
        **surface_check(closed_tris, len(closed_vertices)), "volume": float(closed.volume),
        # Only this direction: the dense mesh's inner shells (leg tops inside the hips, crumbs) have no counterpart.
        "to_dense": distances(dense_query, closed_points, height),
        "seconds": round(time.monotonic() - started, 1)}
    del dense_query
    log(f"closed surface: {record['closed_surface']}")

    # 2. light input, identical for both remeshers
    started = time.monotonic()
    light_vertices, light_tris = decimate(closed_vertices, closed_tris, args.vertices)
    short = quadriflow_short_edges(light_vertices, light_tris)
    merged = 0
    if short:
        light_vertices, light_tris, merged = merge_close_points(light_vertices, light_tris)
    check = surface_check(light_tris, len(light_vertices))
    if check["open_edges"] or check["overshared_edges"] or check["pieces"] != 1:
        raise SystemExit(f"the light input is not one closed surface: {check}")
    prepared = out / "prepared.obj"
    write_obj(prepared, light_vertices, light_tris)
    closed_query = surface_query(closed)
    light = trimesh.Trimesh(light_vertices, light_tris, process=False)
    record["prepared"] = {
        **check, "quadriflow_short_edges": short, "points_merged": merged,
        "to_surface": distances(closed_query, trimesh.sample.sample_surface(light, args.samples,
                                                                            seed=args.seed)[0], height),
        "from_surface": distances(surface_query(light), closed_points, height),
        "seconds": round(time.monotonic() - started, 1)}
    log(f"prepared: {record['prepared']}")

    # 3 and 4. remesh, measure, render
    record["results"] = []
    failed = False
    for quads in args.quads:
        for method in ("lcqremesh", "quadriflow"):
            folder = out / f"{method}-{quads}"
            folder.mkdir(exist_ok=True)
            entry: dict = {"method": method, "target_quads": quads}
            started = time.monotonic()
            try:
                raw = folder / "raw.obj"
                if method == "lcqremesh":
                    subprocess.run([sys.executable, "-m", "lcqremesh", str(prepared), "--field", "autoremesher",
                                    "-o", str(folder), "--quads", str(quads), "--set", f"workers={args.workers}"],
                                   check=True)
                    (folder / "quads.obj").replace(raw)
                    entry["symmetry"] = json.loads((folder / "report.json").read_text()).get("symmetry")
                else:
                    # the very file LCQRemesh reads (OBJ numbers are rounded), so both get identical input
                    vertices, faces = quadriflow(*read_polygons(prepared), quads, args.seed)
                    write_obj(raw, vertices, faces)
                entry["seconds"] = round(time.monotonic() - started, 1)
                vertices, faces, entry["doublets_removed"] = remove_doublets(*read_polygons(raw))
                result = folder / "quads.obj"
                write_obj(result, vertices, faces)
                entry.update(measure(result, closed_query, closed_points, height, args.samples, args.seed))
                entry["render"] = str(render(result, folder / "loops"))
            except (subprocess.CalledProcessError, RuntimeError) as error:
                entry["error"] = str(error)
                failed = True
            record["results"].append(entry)
            log(f"{method} {quads}: {json.dumps({k: v for k, v in entry.items() if k != 'valences'})}")
            (out / "retopo.json").write_text(json.dumps(record, indent=2) + "\n")

    (out / "retopo.json").write_text(json.dumps(record, indent=2) + "\n")
    log(f"wrote {out / 'retopo.json'}")
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
