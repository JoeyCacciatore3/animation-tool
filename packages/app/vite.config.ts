import { defineConfig } from "vite";

export default defineConfig({
  // Served on this machine only: the tool reads and writes Joey's files (docs/DESIGN.md §7).
  server: { host: "127.0.0.1", port: 5180, strictPort: true },
});
