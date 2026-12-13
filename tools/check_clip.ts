// Checks a project's clip — base and layers — on its own skeleton through the core's sampler and forward kinematics,
// what the page will show: the lowest point of each foot over the clip (on the ground, not under it or floating), how far the hips
// travel, and that no hand passes inside the body's middle (distance from the spine line).
//   node tools/check_clip.ts PROJECT.json
import { readFile } from "node:fs/promises";
import { evaluateClip } from "../packages/core/src/clip.ts";
import { readProject } from "../packages/core/src/project.ts";
import { forwardKinematics } from "../packages/core/src/skeleton.ts";

const project = readProject(JSON.parse(await readFile(process.argv[2] ?? "", "utf8")));
const { skeleton, clip } = project;
if (!skeleton || !clip) throw new Error("the project has no skeleton or no clip");
const at = (name: string) => skeleton.joints.findIndex((j) => j.name === name);
const restY = (name: string) => forwardKinematics(skeleton, { rotations: {} })[at(name)]?.translation[1] ?? 0;
const low: { [joint: string]: number } = { ball_l: Infinity, ball_r: Infinity, foot_l: Infinity, foot_r: Infinity };
let hipsMin = Infinity;
let hipsMax = -Infinity;
let handToSpine = Infinity;
for (let f = 0; f <= clip.frames * 2; f += 1) {
  const world = forwardKinematics(skeleton, evaluateClip(clip, skeleton, f / 2));
  for (const name of Object.keys(low))
    low[name] = Math.min(low[name] ?? Infinity, world[at(name)]?.translation[1] ?? 0);
  const hips = world[at("pelvis")]?.translation[1] ?? 0;
  hipsMin = Math.min(hipsMin, hips);
  hipsMax = Math.max(hipsMax, hips);
  const a = world[at("pelvis")]?.translation ?? [0, 0, 0];
  const b = world[at("neck_01")]?.translation ?? [0, 0, 0];
  for (const hand of ["hand_l", "hand_r"]) {
    const p = world[at(hand)]?.translation ?? [0, 0, 0];
    const ab: [number, number, number] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ap: [number, number, number] = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const t = Math.max(
      0,
      Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)),
    );
    handToSpine = Math.min(handToSpine, Math.hypot(ap[0] - t * ab[0], ap[1] - t * ab[1], ap[2] - t * ab[2]));
  }
}
const round = (v: number) => Math.round(v * 1000) / 1000;
console.log(
  JSON.stringify({
    lowest_m: Object.fromEntries(Object.entries(low).map(([k, v]) => [k, round(v)])),
    rest_m: { ball_l: round(restY("ball_l")), foot_l: round(restY("foot_l")), pelvis: round(restY("pelvis")) },
    hips_height_range_m: [round(hipsMin), round(hipsMax)],
    hand_closest_to_spine_m: round(handToSpine),
  }),
);
