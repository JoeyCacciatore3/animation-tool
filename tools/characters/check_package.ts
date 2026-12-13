// Reads a character package the way the app does — the manifest through the core's own reader — and checks that
// every file it lists is there with the bytes its hash names. Run by package_human_base.py on every package it writes,
// so the Python writer and the TypeScript reader can't drift apart unnoticed (skill testing-excellence §1).
//   node tools/characters/check_package.ts PACKAGE_FOLDER...
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readPackage } from "../../packages/core/src/character.ts";

async function sha256(path: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
}

async function check(folder: string): Promise<string> {
  const pkg = readPackage(JSON.parse(await readFile(join(folder, "package.json"), "utf8")));
  const hashed = [pkg.body, ...pkg.pieces].map((f) => [f.file, f.sha256] as const);
  const actual = await Promise.all(hashed.map(([file]) => sha256(join(folder, file))));
  const wrong = hashed.filter(([, expected], i) => actual[i] !== expected).map(([file]) => file);
  if (wrong.length > 0) throw new Error(`${wrong.join(", ")}: bytes don't match the hash`);
  await Promise.all(pkg.pieces.flatMap((p) => (p.hideMask ? [readFile(join(folder, p.hideMask))] : [])));
  return `${pkg.name}: ok — ${pkg.pieces.length} pieces, ${pkg.colliders.length} colliders`;
}

const results = await Promise.allSettled(process.argv.slice(2).map(check));
for (const [i, result] of results.entries()) {
  if (result.status === "fulfilled") console.log(result.value);
  else console.error(`FAILED: ${process.argv[i + 2]}: ${String(result.reason)}`);
}
process.exitCode = results.every((r) => r.status === "fulfilled") ? 0 : 1;
