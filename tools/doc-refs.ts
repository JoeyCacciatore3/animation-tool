// Every repository path the living docs name in backticks, checked against the tree, and every section a doc points to
// by name (`docs/DESIGN.md` §7) looked for in that doc: a doc naming a file or section that is gone is stale
// (docs/development.md §The gate). Carried over from Keepsake Isle's `tools/doc-refs.ts`, where eight stale pointers
// were once found by hand that no path check caught. `docs/research.md` is left out of the path check: it names other
// repositories' files as sources. Run: node tools/doc-refs.ts; `pnpm check-docs` in the gate. Prints each missing
// path or section with the doc and line that names it; exits 1 when any is.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", ".vitest"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** Every file in the repository, by its path from the root, and the set of bare file and folder names. */
const FILES = walk(ROOT).map((p) => p.slice(ROOT.length + 1));
const NAMES = new Set(FILES.flatMap((p) => p.split("/")));

const PATH_RE = /`([^`\s]+)`/g;
const SOURCE_EXT = /\.(ts|md|json|html|yaml|yml|glb|gltf|png|txt|sh)$/;

/** Tokens that are not our paths: a template, a glob, a URL, an npm package, another project's file
 * (`the-enclosure:docs/…`), a path on this machine (`~/…`, `/…`), a fragment (`.ts`) or a `.js` addon of three's. */
function isPath(token: string): boolean {
  if (/[<>*{}]/.test(token) || token.includes("://") || token.startsWith("@")) return false;
  if (/^[a-z0-9-]+:/.test(token) || token.startsWith("~") || token.startsWith("/")) return false;
  if (token.startsWith(".") || token.startsWith("_") || token.endsWith(".js")) return false;
  if (token.includes("node_modules")) return false;
  const hasSlash = token.includes("/");
  if (!hasSlash) return SOURCE_EXT.test(token);
  return SOURCE_EXT.test(token) || token.endsWith("/");
}

/** Whether `token`, named in `doc`, is a file or folder of ours: by root path, doc-relative path, suffix, or bare name. */
function exists(doc: string, token: string): boolean {
  const clean = token.replace(/#.*$/, "").replace(/\/$/, "");
  if (!clean) return true;
  if (existsSync(resolve(ROOT, clean)) || existsSync(resolve(dirname(doc), clean))) return true;
  if (!clean.includes("/")) return NAMES.has(clean);
  const suffix = `/${clean.replace(/^(\.\.\/)+/, "")}`;
  return FILES.some((f) => `/${f}`.endsWith(suffix) || `/${f}`.includes(`${suffix}/`));
}

/** The living docs: every markdown file of ours. */
const docs = walk(ROOT).filter((p) => p.endsWith(".md"));
const RESEARCH = join(ROOT, "docs", "research.md");

let missing = 0;
for (const doc of docs) {
  if (doc === RESEARCH) continue;
  readFileSync(doc, "utf8")
    .split("\n")
    .forEach((line, i) => {
      for (const m of line.matchAll(PATH_RE)) {
        const token = m[1] ?? "";
        if (!isPath(token) || exists(doc, token)) continue;
        missing += 1;
        console.log(`${doc.slice(ROOT.length + 1)}:${i + 1}: ${token}`);
      }
    });
}

/** A section's name as written in a doc or in a pointer to it: lower case, no emphasis marks or quotes, spaces as one. */
const sectionText = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[`*_"“”'’]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Where a doc names its sections: its headings, the bold words that open a line or list item, a table row's first
 * cell. */
function sections(file: string): { headings: string[]; all: string[] } {
  const headings: string[] = [];
  const all: string[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const heading = /^#{1,6}\s+(.*)$/.exec(line)?.[1];
    if (heading !== undefined) headings.push(sectionText(heading));
    const lead = /^\s*(?:(?:[-*]|\d+\.)\s+)?\*\*(.+?)(?:\*\*|$)/.exec(line)?.[1];
    if (lead !== undefined) all.push(sectionText(lead));
    const cell = /^\|\s*([^|]+?)\s*\|/.exec(line)?.[1];
    if (cell !== undefined) all.push(sectionText(cell));
  }
  return { headings, all: [...headings, ...all] };
}

/** A pointer: a backticked doc of ours, then § and the section's name up to where the sentence moves on. */
const SECTION_RE =
  /`([^`\s:]+\.md)`\s*§\s*((?:[^`;,()[\]|\n.:—]|\.(?=[A-Za-z0-9])|:(?!\s))+?)(?=[`;,()[\]|—\n]|\.(?![A-Za-z0-9])|:\s|\s+and\s+§|$)/g;

/** Whether `raw` names one of `file`'s sections: a number or letter (§7, §3h, §A2) is a heading that starts so; words
 * are a heading or bold lead holding their first three words. */
function hasSection(file: string, raw: string): boolean {
  const { headings, all } = sections(file);
  const mark = /^(\d+(?:\.\d+)?[a-z]?(?=$|[\s'’–-])|[A-Z]\d+(?=$|[\s'’–-]))/.exec(raw.trim())?.[1];
  if (mark !== undefined) {
    const n = mark.toLowerCase();
    return headings.some((h) => h === n || [" ", ".", "–", " —"].some((after) => h.startsWith(n + after)));
  }
  const start = sectionText(raw).split(" ").slice(0, 3).join(" ");
  return all.some((s) => s.includes(start));
}

function docNamed(doc: string, path: string): string | null {
  for (const p of [resolve(dirname(doc), path), resolve(ROOT, path), resolve(ROOT, "docs", path)])
    if (p.startsWith(ROOT) && existsSync(p) && statSync(p).isFile()) return p;
  return null;
}

let stale = 0;
for (const doc of docs) {
  const text = readFileSync(doc, "utf8");
  for (const m of text.matchAll(SECTION_RE)) {
    const target = docNamed(doc, m[1] ?? "");
    if (!target || hasSection(target, m[2] ?? "")) continue;
    stale += 1;
    const line = text.slice(0, m.index).split("\n").length;
    console.log(`${doc.slice(ROOT.length + 1)}:${line}: ${m[1]} §${sectionText(m[2] ?? "")} — no such section`);
  }
}

console.log(missing === 0 ? "every path the docs name exists" : `${missing} missing`);
console.log(stale === 0 ? "every section the docs name exists" : `${stale} sections named that are gone`);
process.exit(missing === 0 && stale === 0 ? 0 : 1);
