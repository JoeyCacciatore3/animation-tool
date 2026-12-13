// Exports saved projects as one game file: the body's .glb (a character package's body, or the project's model) with
// each project's clip added as an animation named after the project (docs/DESIGN.md §6 step 2c; Joey, 2026-12-13: body
// and clips, the game dresses it from the package). The file's extras name the package and the outfit the projects
// wear, so the game knows which pieces to put on. Refused, writing nothing: projects on different bodies or in
// different outfits, a project with no clip, and any test-only piece worn — test pieces are never for a game (Joey,
// 2026-12-13). Written to <data>/exports, never the repository: a borrowed clip may ship inside a game but not on its
// own (README, licences).
//   node tools/export_glb.ts NAME PROJECT [PROJECT…]
//   (data: $ANIM_TOOL_DATA or ~/Desktop/animation-tool-data)
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { readPackage } from "../packages/core/src/character.ts";
import { exportClips } from "../packages/core/src/gltf-export.ts";
import { readGlb, skeletonFromGltf } from "../packages/core/src/gltf.ts";
import { readProject } from "../packages/core/src/project.ts";

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const [name, ...projectNames] = process.argv.slice(2);
if (!name || !NAME.test(name) || projectNames.length === 0) {
  console.error("usage: node tools/export_glb.ts NAME PROJECT [PROJECT…]   (NAME: letters, digits, - and _)");
  process.exit(2);
}
const data = process.env["ANIM_TOOL_DATA"] ?? join(homedir(), "Desktop", "animation-tool-data");

const projects = await Promise.all(
  projectNames.map(async (p) => ({
    name: p,
    project: readProject(JSON.parse(await readFile(join(data, "projects", `${p}.json`), "utf8"))),
  })),
);
const body = (p: (typeof projects)[number]["project"]) =>
  p.character ? `package ${p.character.package}` : p.model ? `model ${p.model}` : "nothing";
const outfit = (p: (typeof projects)[number]["project"]) => JSON.stringify(p.character?.worn ?? {});
const [first] = projects;
if (!first) throw new Error("no project to export");
for (const { name: n, project } of projects) {
  if (!project.clip) throw new Error(`project "${n}" has no clip`);
  if (body(project) !== body(first.project))
    throw new Error(
      `project "${n}" is on ${body(project)}, "${first.name}" on ${body(first.project)}: one body a file`,
    );
  if (outfit(project) !== outfit(first.project))
    throw new Error(
      `project "${n}" wears ${outfit(project)}, "${first.name}" ${outfit(first.project)}: one outfit a file`,
    );
}

let file: string;
let note: { [key: string]: unknown } = {};
const character = first.project.character;
if (character) {
  const folder = join(data, "packages", character.package);
  const pkg = readPackage(JSON.parse(await readFile(join(folder, "package.json"), "utf8")));
  const test = Object.values(character.worn).filter((piece) => pkg.pieces.find((p) => p.name === piece)?.testOnly);
  if (test.length > 0)
    throw new Error(`refused: test-only piece(s) worn — ${test.join(", ")} — never for a game. Take them off first.`);
  file = join(folder, pkg.body.file);
  note = { package: pkg.name, bodySha256: pkg.body.sha256, outfit: character.worn };
} else if (first.project.model) file = join(data, "models", first.project.model);
else throw new Error(`project "${first.name}" opens no model or character`);

const glb = readGlb(new Uint8Array(await readFile(file)));
const skeleton = skeletonFromGltf(glb.json);
const own = JSON.stringify(skeleton);
if (first.project.skeleton && JSON.stringify(first.project.skeleton) !== own)
  throw new Error(`the body file ${file} has changed since the projects were made: its skeleton differs`);
const bytes = exportClips(
  glb,
  skeleton,
  projects.map(({ name: n, project }) => {
    if (!project.clip) throw new Error(`project "${n}" has no clip`);
    return { name: n, clip: project.clip };
  }),
  note,
);
await mkdir(join(data, "exports"), { recursive: true });
const out = join(data, "exports", `${name}.glb`);
const temporary = `${out}.writing-${process.pid}`;
await writeFile(temporary, bytes);
await rename(temporary, out);
console.log(JSON.stringify({ file: out, bytes: bytes.byteLength, animations: projectNames, ...note }));
