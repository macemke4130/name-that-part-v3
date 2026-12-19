// @ts-check
import { defineConfig } from "astro/config";

// Astro only builds static files. Express (server/index.ts) serves them and
// handles every /api call. In dev, Vite forwards /api to the Express server.
const apiPort = process.env.PORT ?? "3002";

export default defineConfig({
  site: "https://www.namethatpart.com",
  output: "static",
  devToolbar: {
    enabled: false,
  },
  build: {
    // Emit about.html, scoreboard.html, … so the old v2 URLs keep working.
    format: "file",
  },
  // The game moved to the home page. Express sends a real 301 in production;
  // this covers `astro dev`.
  redirects: {
    "/play": "/",
  },
  vite: {
    server: {
      proxy: {
        "/api": `http://localhost:${apiPort}`,
      },
    },
  },
});
