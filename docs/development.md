# Development — how this repository is built and checked
_Base rules, set before the first line of code (Joey, 2026-12-12: "begin with the proper base guidelines and rules").
Carried over from Keepsake Isle, where each was proven (`the-enclosure:docs/development.md`); the versions are read
again when the workspace is made. Nothing here is built yet._

## The workspace — built 2026-12-12 (the foundation step)
- **pnpm workspaces**, packages in `packages/`, named `@anim/*`: `core` (the animation data and math — no DOM, no
  renderer, no Node built-ins: rotations, the skeleton and forward kinematics, reading a .glb's skeleton, the project
  and its commands; the web-standard globals it uses are declared one by one in `web-globals.d.ts`), `commands` (transactions, undo and
  redo on plain JSON documents, `history.ts` — nothing about animation; the map editor's share, `DESIGN.md` §7),
  `app` (the page: three.js view and panel, `pnpm dev` → http://127.0.0.1:5180), `server` (the file API the dev
  server mounts at `/api` — projects and GLB models in `~/Desktop/animation-tool-data`, or `ANIM_TOOL_DATA`; the
  agent bridge joins it in build step 3). `core` and `commands` reach the page; `server` runs in Node only.
- **The local server's guards** (skill security, local apps on 127.0.0.1): a request must be addressed to this
  machine by name (DNS rebinding); a change must carry the `x-animation-tool` header and, when the browser says,
  come from the same origin; files are named by a checked pattern, never given as paths, and every resolved path is
  checked to stay in the data folder; a model must start with the GLB magic bytes; writes land in a temporary file
  renamed over the real one. Each guard has a test (`packages/server/src/file-api.test.ts`).
- **No build step between packages:** each points its `exports` at its `.ts` sources; Node runs them (type
  stripping), Vite compiles them for the page.
- **TypeScript** strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noUnusedLocals` and
  `noUnusedParameters`, `erasableSyntaxOnly` and `verbatimModuleSyntax`, `.ts` import extensions.
- **Supply chain:** a version installs only once it is 3 days old (`minimumReleaseAge`); `trustPolicy:
  no-downgrade`; dependency install scripts blocked; tools through `pnpm`, never `npx`.

## The gate — `pnpm check`, in order, stopping at the first failure
format (oxfmt) · lint (Oxlint, type-aware, `.oxlintrc.json`; every finding stops; the boundaries — `core` may not
import `three`, `app`, `server` or Node built-ins, `commands` none of those nor `core`) · typecheck (TypeScript 7)
· test (Vitest; `tools/lint-reasons.test.ts` — a lint rule switched off says why) · unused (Knip) · docs
(`tools/doc-refs.ts` — a living doc naming a file or a section that is gone) · build (Vite). Every commit and
every push runs it (`.githooks/pre-commit`, `.githooks/pre-push`; Joey, 2026-12-13, after two commits made by hand with
a failing check); never `--no-verify`; a failing check is fixed or brought to Joey. Exit codes read
unmasked — no check piped into a commit. **On GitHub too** (Joey, 2026-12-12: "Run checks on github since there free
there"): `.github/workflows/check.yml` runs the same gate on every push to `main` and every pull request, actions
pinned to exact commits. Proven able to fail (2026-12-12): the docs check on a stale path and section, the lint
boundaries on `three` and `node:` imports in `core` and a `core` import in `commands`.

## Testing
The core is proven by tests on data, cheapest first: lint, types, unit tests, then a picture of the thing changed.
Every command is tested both ways — done, then undone back to the same data. Joey judges motion by eye in the page.

## Code and comments
- A comment says what the code does and why — the technical reason and each number's source (`animation-systems`,
  `research.md`, a measurement, or a STARTING VALUE waiting on Joey's eye); never who wanted it or what it used to
  be (git holds that).
- Tunable values live in data or config, read with a fallback — never inline.
- Every dependency's licence read before it is added — code, model weights and their training data alike
  (`animation-systems` §5a); free and commercial-use only.

## Public — what follows from a public repository (read 2026-12-12)
- **Anyone can read and fork it** (GitHub's Terms of Service). **No secrets, ever** — keys live in the machine's
  credentials, not in files.
- **Nothing personal in the repository:** Joey's photos, scans, face, voice and measurements stay in a folder outside
  it (`~/Desktop/animation-tool-private/`, made when first needed, never committed); the repository holds only what
  is made from them that Joey has seen and approved for public view.
- **No licence — all rights kept — DECIDED (Joey, 2026-12-12: "We want to keep all the rights … this is what we're
  trying to do to build our portfolio, to land jobs or create different games … we do not share unless we're getting
  paid"):** no `LICENSE` file; the README says "All rights reserved". With none, "you retain all rights to your source
  code and no one may reproduce, distribute, or create derivative works" (GitHub docs); GitHub's terms still let its
  users view and fork a public repository. What we take in from others is only what their licences allow.
- **GitHub Actions are free here:** "Standard GitHub-hosted runners in public repositories" don't draw from the paid
  allowance (GitHub billing docs) — so the gate runs there on every push (§The gate).

## Versions (read 2026-12-12)
Node 22.23.5 · pnpm 12.29.0 · TypeScript 7.0.2 · Oxlint 1.97.0 + oxlint-tsgolint 7.0.2009 · oxfmt 0.82.0 · Knip
6.55.0 · Vitest 5.1.2 · @types/node 22.20.5 · three 0.187.0 + @types/three 0.187.0 · Vite 8.4.2. GitHub Actions:
checkout v7.0.1, pnpm/action-setup v6.1.1, setup-node v7.2.0. A version is installed only once 3 days old
(`pnpm-workspace.yaml`).

## Commits and pushes
Housekeeping first — docs true, stale material cleared — then commit; push when a finished piece of work is
committed. The channel log records each piece: what was asked, what changed, what is next.
