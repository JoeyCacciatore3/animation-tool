// The page's side of the local file server (packages/server, served under /api by the dev server). Every change
// carries the tool's header; the server refuses one without it (a cross-site page can't add it).
import { readPackage, readProject, type CharacterPackage, type Project } from "@anim/core";
import type { MaskPixels } from "./dress.ts";

/** The header name the server requires on changes — the pair of `TOOL_HEADER` in packages/server (a test holds them
 * equal; the page can't import the server's Node code). */
export const TOOL_HEADER = "x-animation-tool";

async function reply(response: Response): Promise<unknown> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof body === "object" && body !== null && "error" in body ? String(body.error) : response.statusText;
    throw new Error(message);
  }
  return body;
}

function names(body: unknown): string[] {
  return Array.isArray(body) ? body.filter((n): n is string => typeof n === "string") : [];
}

export async function listProjects(): Promise<string[]> {
  return names(await reply(await fetch("/api/projects")));
}

export async function loadProject(name: string): Promise<Project> {
  return readProject(await reply(await fetch(`/api/projects/${encodeURIComponent(name)}`)));
}

export async function saveProject(name: string, project: Project): Promise<void> {
  await reply(
    await fetch(`/api/projects/${encodeURIComponent(name)}`, {
      method: "PUT",
      headers: { "content-type": "application/json", [TOOL_HEADER]: "1" },
      body: JSON.stringify(project),
    }),
  );
}

export async function uploadModel(file: File): Promise<string> {
  await reply(
    await fetch(`/api/models/${encodeURIComponent(file.name)}`, {
      method: "PUT",
      headers: { "content-type": "model/gltf-binary", [TOOL_HEADER]: "1" },
      body: file,
    }),
  );
  return file.name;
}

export async function listPackages(): Promise<string[]> {
  return names(await reply(await fetch("/api/packages")));
}

export async function loadPackage(name: string): Promise<CharacterPackage> {
  return readPackage(await reply(await fetch(`/api/packages/${encodeURIComponent(name)}`)));
}

function packageFileUrl(name: string, file: string): string {
  return `/api/packages/${encodeURIComponent(name)}/${encodeURIComponent(file)}`;
}

/** The bytes of a file a package lists. */
export async function loadPackageFile(name: string, file: string): Promise<ArrayBuffer> {
  const response = await fetch(packageFileUrl(name, file));
  if (!response.ok) await reply(response); // throws the server's reason
  return response.arrayBuffer();
}

/** A package's hide mask as pixels, exactly as stored: no colour-space conversion or premultiplying on the way. */
export async function loadMask(name: string, file: string): Promise<MaskPixels> {
  const response = await fetch(packageFileUrl(name, file));
  if (!response.ok) await reply(response);
  const bitmap = await createImageBitmap(await response.blob(), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("the browser gave no 2D canvas to read a mask with");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return {
    width: canvas.width,
    height: canvas.height,
    data: context.getImageData(0, 0, canvas.width, canvas.height).data,
  };
}

/** The bytes of a model in the data folder. */
export async function loadModel(name: string): Promise<ArrayBuffer> {
  const response = await fetch(`/api/models/${encodeURIComponent(name)}`);
  if (!response.ok) await reply(response); // throws the server's reason
  return response.arrayBuffer();
}
