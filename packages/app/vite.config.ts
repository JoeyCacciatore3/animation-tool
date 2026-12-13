import { homedir } from "node:os";
import { join } from "node:path";
import { createFileApi } from "@anim/server";
import { defineConfig } from "vite";

/** Where projects and models are kept: outside the repository, which is public (docs/development.md §Public).
 * ANIM_TOOL_DATA points it elsewhere. */
const dataDir = process.env["ANIM_TOOL_DATA"] ?? join(homedir(), "Desktop", "animation-tool-data");

export default defineConfig({
  // Served on this machine only: the tool reads and writes Joey's files (docs/DESIGN.md §7).
  server: { host: "127.0.0.1", port: 5180, strictPort: true },
  plugins: [
    {
      name: "animation-tool-files",
      configureServer(server) {
        server.middlewares.use(createFileApi(dataDir));
      },
    },
  ],
});
