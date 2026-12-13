// Brings one clip from another rig's .glb onto a character package's body and writes it as a project ready to open:
// the character worn bare, the clip labelled with its source and licence (README: borrowed clips are a starting base,
// replaced by our own over time). Writes into the data folder only — borrowed clips never enter the repository.
// Replacing a project's base keeps its layers — the edits made over the old base ride on the new one (docs/DESIGN.md
// §3) — and refuses, writing nothing, when a layer no longer fits (a key past the new length, a joint not in the body).
//   node tools/import_clip.ts SOURCE.glb CLIP PACKAGE PROJECT --licence "TEXT" [--replace]
//   (PACKAGE: a folder name under <data>/packages; data: $ANIM_TOOL_DATA or ~/Desktop/animation-tool-data)
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { readPackage, catalogueOf } from "../packages/core/src/character.ts";
import { evaluateClip } from "../packages/core/src/clip.ts";
import { animationsFromGltf, readGlb, skeletonFromGltf } from "../packages/core/src/gltf.ts";
import { PROJECT_FORMAT, PROJECT_VERSION, readProject } from "../packages/core/src/project.ts";
import { retargetClip } from "../packages/core/src/retarget.ts";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const [sourceFile, clipName, packageName, projectName] = args.filter(
  (a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--licence"),
);
const licence = flag("--licence");
if (!sourceFile || !clipName || !packageName || !projectName || !licence) {
  console.error('usage: node tools/import_clip.ts SOURCE.glb CLIP PACKAGE PROJECT --licence "TEXT" [--replace]');
  process.exit(2);
}
const data = process.env["ANIM_TOOL_DATA"] ?? join(homedir(), "Desktop", "animation-tool-data");

const sourceGlb = readGlb(new Uint8Array(await readFile(sourceFile)));
const animation = animationsFromGltf(sourceGlb).find((a) => a.name === clipName);
if (!animation) throw new Error(`${sourceFile} has no clip "${clipName}"`);
const pkgFolder = join(data, "packages", packageName);
const pkg = readPackage(JSON.parse(await readFile(join(pkgFolder, "package.json"), "utf8")));
const target = skeletonFromGltf(readGlb(new Uint8Array(await readFile(join(pkgFolder, pkg.body.file)))).json);
const { clip, report } = retargetClip(skeletonFromGltf(sourceGlb.json), animation, target, {
  loop: clipName.endsWith("_Loop"),
});

const out = join(data, "projects", `${projectName}.json`);
const exists = await access(out).then(
  () => true,
  () => false,
);
if (exists && !args.includes("--replace")) throw new Error(`${out} exists — pass --replace to overwrite it`);
const layers = exists ? (readProject(JSON.parse(await readFile(out, "utf8"))).clip?.layers ?? []) : [];
const withSource = { ...clip, layers, source: { file: basename(sourceFile), clip: clipName, licence } };
const project = readProject({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  model: null,
  character: { package: pkg.name, catalogue: catalogueOf(pkg), worn: {}, shapes: {} },
  skeleton: target,
  // The pose shown is the clip at frame 0, as frame.set leaves it: the view draws the pose.
  pose: evaluateClip(withSource, target, 0),
  clip: withSource,
  frame: 0,
  layer: null,
});
await mkdir(join(data, "projects"), { recursive: true });
await writeFile(out, JSON.stringify(project, null, 2) + "\n");
console.log(
  JSON.stringify({
    project: out,
    frames: clip.frames,
    loop: clip.loop,
    tracks: Object.keys(clip.tracks).length,
    layersKept: layers.length,
    ...report,
    unmatchedSource: report.unmatchedSource.length,
  }),
);
