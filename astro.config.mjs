// @ts-check
import { defineConfig } from "astro/config";

// Astro only builds static files. Express (server/index.ts) serves them and
// handles every /api call. In dev, Vite forwards /api to the Express server.
const apiPort = process.env.PORT ?? "3002";

export default defineConfig({
  site: "https://www.namethatpart.com",
  output: "static",
  build: {
    // Emit play.html, about.html, … so the old v2 URLs keep working.
    format: "file",
  },
  vite: {
    server: {
      proxy: {
        "/api": `http://localhost:${apiPort}`,
      },
    },
  },
});
