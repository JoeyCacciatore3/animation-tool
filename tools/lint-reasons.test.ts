// A lint rule left out says why (docs/development.md §The gate): every line of ours that switches a rule off gives its
// reason after ` -- ` on that line, or stands right under a comment that does. The linter has no rule for it, so it is
// a test — a line with no reason is how a rule gets switched off for good.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
/** The words that switch a rule off — put together here, so this file is not itself such a line. */
const SWITCH_OFF = ["oxlint", "disable"].join("-");
/** Folders that hold nothing of ours to read: packages installed, builds. */
const NOT_OURS = new Set(["node_modules", "dist"]);

/** Every source file of ours under `dir`. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (NOT_OURS.has(entry.name) || entry.name.startsWith(".")) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(?:ts|js|mjs)$/u.test(entry.name) ? [path] : [];
  });
}

it("every lint rule switched off says why", () => {
  const files = [...sources(join(ROOT, "packages")), ...sources(join(ROOT, "tools"))];
  // The search itself finds something: a folder renamed would otherwise pass by reading nothing. This file and the
  // packages' sources at the least.
  expect(files.length).toBeGreaterThan(5);
  const bare = files.flatMap((file) => {
    const lines = readFileSync(file, "utf8").split("\n");
    return lines.flatMap((line, i) => {
      if (!line.includes(SWITCH_OFF) || / -- \S/u.test(line)) return [];
      const above = (lines[i - 1] ?? "").trim();
      const saidAbove = above.startsWith("//") && !above.includes("oxlint-");
      return saidAbove ? [] : [`${relative(ROOT, file)}:${i + 1}`];
    });
  });
  expect(bare).toEqual([]);
});
