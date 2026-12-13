# Development — how this repository is built and checked
_Base rules, set before the first line of code (Joey, 2026-12-12: "begin with the proper base guidelines and rules").
Carried over from Keepsake Isle, where each was proven (`the-enclosure:docs/development.md`); the versions are read
again when the workspace is made. Nothing here is built yet._

## The workspace (to make in build step 1)
- **pnpm workspaces**, packages in `packages/`: `core` (the animation data and math — no DOM, no renderer, no Node
  built-ins), `commands` (the command list, transactions, undo, saving format, the agent bridge's shape — nothing
  about animation; the map editor's share, `DESIGN.md` §7), `app` (the page: three.js view and panels), `server` (the
  local server: files on this machine, the agent bridge).
- **No build step between packages:** each points its `exports` at its `.ts` sources; Node runs them (type
  stripping), Vite compiles them for the page.
- **TypeScript** strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noUnusedLocals` and
  `noUnusedParameters`, `erasableSyntaxOnly` and `verbatimModuleSyntax`, `.ts` import extensions.
- **Supply chain:** a version installs only once it is 3 days old (`minimumReleaseAge`); `trustPolicy:
  no-downgrade`; dependency install scripts blocked; tools through `pnpm`, never `npx`.

## The gate — `pnpm check`, in order, stopping at the first failure
format (oxfmt) · lint (Oxlint, type-aware; every finding stops; the package boundaries — `core` and `commands` may
not import `three`, the DOM, `app` or `server`) · typecheck (TypeScript) · test (Vitest) · unused (Knip) · docs (a
living doc naming a file or a section that is gone). A push runs it through `.githooks`; never `--no-verify`; a
failing check is fixed or brought to Joey. Exit codes read unmasked — no check piped into a commit.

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
  allowance (GitHub billing docs). Whether the gate also runs there on each push — **Joey's choice**; until then the
  gate runs on this machine only.

## Commits and pushes
Housekeeping first — docs true, stale material cleared — then commit; push when a finished piece of work is
committed. The channel log records each piece: what was asked, what changed, what is next.
