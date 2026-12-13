// The page's side of the local file server (packages/server, served under /api by the dev server). Every change
// carries the tool's header; the server refuses one without it (a cross-site page can't add it).
import { readProject, type Project } from "@anim/core";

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

/** The bytes of a model in the data folder. */
export async function loadModel(name: string): Promise<ArrayBuffer> {
  const response = await fetch(`/api/models/${encodeURIComponent(name)}`);
  if (!response.ok) await reply(response); // throws the server's reason
  return response.arrayBuffer();
}
