// The tool's files on this machine: projects (JSON), models (GLB) and character packages (a folder per package: its
// manifest and the files it lists, written by the build scripts and only read here) in a data folder outside the
// repository, which is public (docs/development.md §Public). Served to the page as /api/… by the dev server's
// middleware.
//
// A server on 127.0.0.1 is still reachable by other web pages through the browser (skill security, "Local apps on
// 127.0.0.1"): a page can rebind its own hostname to 127.0.0.1 (DNS rebinding), or send a request across sites. So every
// request must be addressed to this machine by name (Host), every change must come from this page (Origin, when sent,
// matching Host; Sec-Fetch-Site same-origin when sent) and carry the tool's own header, which a cross-site page can't
// add without a preflight this server never approves; and files are named, never given as paths — the name is checked
// against a pattern and the resolved path against the folder.
import { createWriteStream } from "node:fs";
import { mkdir, open, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { PACKAGE_FILE_NAME, PACKAGE_NAME, readPackage, readProject, type CharacterPackage } from "@anim/core";

/** The header every change must carry. */
export const TOOL_HEADER = "x-animation-tool";

const LOCAL_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);
/** A project's name: letters and digits first, then also spaces, dashes and underscores; the server adds ".json". */
const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/;
/** A model's file name, ending .glb — the one-file glTF (a .gltf with separate buffers can't travel as one file). */
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,95}\.glb$/;
/** Every GLB starts with these four bytes (glTF 2.0 spec, GLB file format: magic 0x46546C67). */
const GLB_MAGIC = "glTF";

type Next = (error?: unknown) => void;

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("x-content-type-options", "nosniff");
  res.end(JSON.stringify(body));
}

function hostnameOf(host: string): string {
  return host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : (host.split(":")[0] ?? "");
}

/** Refuses a request not addressed to this machine, and a change that isn't from this page. */
function guard(req: IncomingMessage, changes: boolean): void {
  const host = req.headers.host ?? "";
  if (!LOCAL_HOSTNAMES.has(hostnameOf(host))) throw new HttpError(403, "requests must be addressed to this machine");
  if (!changes) return;
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== `http://${host}`) throw new HttpError(403, "changes must come from this page");
  const site = req.headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin") throw new HttpError(403, "changes must come from this page");
  if (req.headers[TOOL_HEADER] !== "1") throw new HttpError(403, `changes must carry the ${TOOL_HEADER} header`);
}

/** The path of `name` inside `folder`, after checking it can't lead anywhere else. */
function inside(folder: string, name: string): string {
  const path = resolve(folder, name);
  if (!path.startsWith(folder + sep)) throw new HttpError(400, "that name leads outside the data folder");
  return path;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString("utf8");
}

/** Writes beside the target and renames over it, so a crash mid-write never leaves half a file under the real name. */
function temporaryBeside(path: string): string {
  return `${path}.writing-${process.pid}-${Date.now()}`;
}

async function list(folder: string, ending: string, strip: boolean): Promise<string[]> {
  const names = (await readdir(folder)).filter((n) => n.endsWith(ending)).toSorted();
  return strip ? names.map((n) => n.slice(0, -ending.length)) : names;
}

export type FileApi = (req: IncomingMessage, res: ServerResponse, next: Next) => void;

/** The files a package lists: its body, and each piece with its hide mask. Nothing else in its folder is served. */
function listedFiles(pkg: CharacterPackage): Set<string> {
  const files = new Set([pkg.body.file]);
  for (const piece of pkg.pieces) {
    files.add(piece.file);
    if (piece.hideMask) files.add(piece.hideMask);
  }
  return files;
}

const FILE_TYPES: { readonly [ending: string]: string } = { ".glb": "model/gltf-binary", ".png": "image/png" };

/** The /api/… handler over `dataDir` (made, with its projects/, models/ and packages/ folders, on first use). */
export function createFileApi(dataDir: string): FileApi {
  const root = resolve(dataDir);
  const projects = join(root, "projects");
  const models = join(root, "models");
  const packages = join(root, "packages");
  const ready = Promise.all([projects, models, packages].map((folder) => mkdir(folder, { recursive: true })));

  /** A package's manifest, checked: as read (`pkg`) and as the file has it (`file`) — what the page is sent, so the
   * page reads the one format the build scripts write. */
  async function manifest(name: string): Promise<{ pkg: CharacterPackage; file: unknown }> {
    if (!PACKAGE_NAME.test(name)) throw new HttpError(400, "a package name is letters, digits, - and _");
    const text = await readFile(inside(packages, join(name, "package.json")), "utf8").catch(() => null);
    if (text === null) throw new HttpError(404, `no package "${name}"`);
    try {
      const file: unknown = JSON.parse(text);
      return { pkg: readPackage(file), file };
    } catch (error) {
      throw new HttpError(500, `package "${name}" is broken: ${error instanceof Error ? error.message : "unreadable"}`);
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? "/", "http://local");
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (parts[0] !== "api") return false;
    const method = req.method ?? "GET";
    guard(req, method !== "GET");
    await ready;
    const [, kind, name] = parts;

    if (kind === "projects" && name === undefined && method === "GET") {
      send(res, 200, await list(projects, ".json", true));
      return true;
    }
    if (kind === "projects" && name !== undefined && parts.length === 3) {
      if (!PROJECT_NAME.test(name)) throw new HttpError(400, "a project name is letters, digits, spaces, - and _");
      const path = inside(projects, `${name}.json`);
      if (method === "GET") {
        const text = await readFile(path, "utf8").catch(() => null);
        if (text === null) throw new HttpError(404, `no project "${name}"`);
        send(res, 200, JSON.parse(text));
        return true;
      }
      if (method === "PUT") {
        let project;
        try {
          project = readProject(JSON.parse(await readBody(req)));
        } catch (error) {
          throw new HttpError(400, error instanceof Error ? error.message : "not a project");
        }
        const temporary = temporaryBeside(path);
        await writeFile(temporary, `${JSON.stringify(project, null, 2)}\n`, "utf8");
        await rename(temporary, path);
        send(res, 200, { saved: name });
        return true;
      }
    }
    if (kind === "models" && name === undefined && method === "GET") {
      send(res, 200, await list(models, ".glb", false));
      return true;
    }
    if (kind === "models" && name !== undefined && parts.length === 3) {
      if (!MODEL_NAME.test(name))
        throw new HttpError(400, "a model file is a .glb named with letters, digits, spaces, . - and _");
      const path = inside(models, name);
      if (method === "GET") {
        const bytes = await readFile(path).catch(() => null);
        if (bytes === null) throw new HttpError(404, `no model "${name}"`);
        res.statusCode = 200;
        res.setHeader("content-type", "model/gltf-binary");
        res.setHeader("x-content-type-options", "nosniff");
        res.end(bytes);
        return true;
      }
      if (method === "PUT") {
        const temporary = temporaryBeside(path);
        try {
          await pipeline(req, createWriteStream(temporary));
          const file = await open(temporary, "r");
          const head = Buffer.alloc(4);
          try {
            await file.read(head, 0, 4, 0);
          } finally {
            await file.close();
          }
          if (head.toString("latin1") !== GLB_MAGIC) throw new HttpError(400, "that file is not a GLB");
          await rename(temporary, path);
        } finally {
          // Gone after the rename; otherwise what a failed or refused upload left behind.
          await rm(temporary, { force: true });
        }
        send(res, 200, { saved: name });
        return true;
      }
    }
    if (kind === "packages" && method === "GET") {
      if (name === undefined) {
        const folders = await readdir(packages, { withFileTypes: true });
        const names = folders.filter((d) => d.isDirectory() && PACKAGE_NAME.test(d.name)).map((d) => d.name);
        send(res, 200, names.toSorted());
        return true;
      }
      const { pkg, file: manifestFile } = await manifest(name);
      if (parts.length === 3) {
        send(res, 200, manifestFile);
        return true;
      }
      const file = parts[3];
      if (parts.length === 4 && file !== undefined) {
        if (!PACKAGE_FILE_NAME.test(file) || !listedFiles(pkg).has(file))
          throw new HttpError(404, `package "${name}" lists no file "${file}"`);
        const bytes = await readFile(inside(packages, join(name, file))).catch(() => null);
        if (bytes === null) throw new HttpError(404, `package "${name}" is missing its file "${file}"`);
        res.statusCode = 200;
        res.setHeader("content-type", FILE_TYPES[file.slice(file.lastIndexOf("."))] ?? "application/octet-stream");
        res.setHeader("x-content-type-options", "nosniff");
        res.end(bytes);
        return true;
      }
    }
    throw new HttpError(404, "no such request");
  }

  return (req, res, next) => {
    handle(req, res).then(
      (handled) => {
        if (!handled) next();
      },
      (error: unknown) => {
        if (error instanceof HttpError) send(res, error.status, { error: error.message });
        else send(res, 500, { error: "the server could not do that" });
        if (!(error instanceof HttpError)) console.error(error);
      },
    );
  };
}
