import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createServer, request, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newProject, readPackage } from "@anim/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TOOL_HEADER, createFileApi } from "./file-api.ts";

let dir: string;
let server: Server;
let port: number;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "anim-files-"));
  const api = createFileApi(dir);
  server = createServer((req, res) =>
    api(req, res, () => {
      res.statusCode = 404;
      res.end("not the api");
    }),
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (typeof address !== "object" || address === null) throw new Error("the test server has no port");
  port = address.port;
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  await rm(dir, { recursive: true, force: true });
});

type Reply = { status: number; body: string };

/** A raw request, so tests can send the headers a browser on another site would (Host, Origin) — fetch won't. */
function call(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: Buffer | string,
): Promise<Reply> {
  return new Promise((done, fail) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => done({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", fail);
    req.end(body);
  });
}

const change = (extra: Record<string, string> = {}): Record<string, string> => ({ [TOOL_HEADER]: "1", ...extra });
const project = JSON.stringify(newProject());

describe("projects", () => {
  it("saves a project and reads it back, listed by name", async () => {
    expect((await call("PUT", "/api/projects/first%20try", change(), project)).status).toBe(200);
    expect(JSON.parse((await call("GET", "/api/projects")).body)).toEqual(["first try"]);
    const back = await call("GET", "/api/projects/first%20try");
    expect(JSON.parse(back.body)).toEqual(newProject());
  });

  it("refuses a file that isn't a project, and leaves nothing behind", async () => {
    const reply = await call("PUT", "/api/projects/bad", change(), JSON.stringify({ format: "other" }));
    expect(reply.status).toBe(400);
    expect(await readdir(join(dir, "projects"))).toEqual([]);
  });

  it("refuses names that could lead outside the data folder", async () => {
    const names = ["..%2Fescape", "%2Fetc%2Fpasswd", ".hidden", "a%5Cb"];
    const replies = await Promise.all(names.map((name) => call("PUT", `/api/projects/${name}`, change(), project)));
    expect(replies.map((r) => r.status)).toEqual([400, 400, 400, 400]);
  });
});

describe("guards", () => {
  it("refuses a request addressed to another hostname (DNS rebinding)", async () => {
    expect((await call("GET", "/api/projects", { host: "evil.example:80" })).status).toBe(403);
  });

  it("refuses a change without the tool's header, from another origin, or from another site", async () => {
    expect((await call("PUT", "/api/projects/x", {}, project)).status).toBe(403);
    expect((await call("PUT", "/api/projects/x", change({ origin: "http://evil.example" }), project)).status).toBe(403);
    expect((await call("PUT", "/api/projects/x", change({ "sec-fetch-site": "cross-site" }), project)).status).toBe(
      403,
    );
    expect(await readdir(join(dir, "projects"))).toEqual([]);
  });

  it("allows a change from this page's own origin", async () => {
    const reply = await call("PUT", "/api/projects/x", change({ origin: `http://127.0.0.1:${port}` }), project);
    expect(reply.status).toBe(200);
  });

  it("passes anything outside /api on to the page", async () => {
    expect(await call("GET", "/index.html")).toEqual({ status: 404, body: "not the api" });
  });
});

/** A package folder "test-body" in the test's data folder, holding exactly `files`. */
async function writePackage(files: Record<string, string>): Promise<void> {
  const folder = join(dir, "packages", "test-body");
  await mkdir(folder, { recursive: true });
  await Promise.all(Object.entries(files).map(([file, text]) => writeFile(join(folder, file), text)));
}

describe("packages", () => {
  const pkg = {
    format: "animation-tool/character-package",
    version: 1,
    name: "test-body",
    body: { file: "body.glb", sha256: "a".repeat(64), shapes: [] },
    colliders: [],
    pieces: [
      {
        name: "tee",
        slot: "top",
        file: "tee.glb",
        sha256: "b".repeat(64),
        hide_mask: "tee-hide.png",
        test_only: true,
        joints: [],
        spring: null,
      },
    ],
  };

  it("lists packages and serves a manifest and the files it lists", async () => {
    await writePackage({ "package.json": JSON.stringify(pkg), "body.glb": "BODY", "tee-hide.png": "MASK" });
    expect(JSON.parse((await call("GET", "/api/packages")).body)).toEqual(["test-body"]);
    // The manifest as the file has it, which the page reads with the same reader (it was once sent already read,
    // and the page refused every package).
    const served = readPackage(JSON.parse((await call("GET", "/api/packages/test-body")).body));
    expect(served.pieces[0]?.hideMask).toBe("tee-hide.png");
    expect(await call("GET", "/api/packages/test-body/body.glb")).toEqual({ status: 200, body: "BODY" });
    expect(await call("GET", "/api/packages/test-body/tee-hide.png")).toEqual({ status: 200, body: "MASK" });
  });

  it("refuses a file in the package folder that the manifest doesn't list, and paths out of it", async () => {
    await writePackage({ "package.json": JSON.stringify(pkg), "secret.glb": "NO" });
    expect((await call("GET", "/api/packages/test-body/secret.glb")).status).toBe(404);
    expect((await call("GET", "/api/packages/test-body/package.json")).status).toBe(404);
    expect((await call("GET", "/api/packages/test-body/..%2F..%2Fprojects%2Fx.glb")).status).toBe(404);
    expect((await call("GET", "/api/packages/..%2Fprojects")).status).toBe(400);
  });

  it("says a listed file is missing, and that a broken manifest is broken", async () => {
    await writePackage({ "package.json": JSON.stringify(pkg) });
    const missing = await call("GET", "/api/packages/test-body/tee.glb");
    expect(missing.status).toBe(404);
    expect(missing.body).toMatch(/missing its file \\"tee.glb\\"/);
    await writePackage({ "package.json": JSON.stringify({ ...pkg, version: 9 }) });
    expect((await call("GET", "/api/packages/test-body")).status).toBe(500);
  });

  it("has no way to change a package", async () => {
    await writePackage({ "package.json": JSON.stringify(pkg) });
    expect((await call("PUT", "/api/packages/test-body/body.glb", change(), "X")).status).toBe(404);
  });
});

describe("models", () => {
  const glb = Buffer.concat([Buffer.from("glTF", "latin1"), Buffer.alloc(16)]);

  it("stores a GLB and serves the same bytes", async () => {
    expect((await call("PUT", "/api/models/hero.glb", change(), glb)).status).toBe(200);
    expect(JSON.parse((await call("GET", "/api/models")).body)).toEqual(["hero.glb"]);
    expect((await call("GET", "/api/models/hero.glb")).body).toBe(glb.toString("utf8"));
  });

  it("refuses a file that isn't a GLB, and leaves nothing behind", async () => {
    expect((await call("PUT", "/api/models/fake.glb", change(), "not a model")).status).toBe(400);
    expect(await readdir(join(dir, "models"))).toEqual([]);
  });
});
