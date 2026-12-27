import path from "node:path";
import compression from "compression";
import express, { type ErrorRequestHandler } from "express";
import { checkSchema } from "./db.ts";
import { admin } from "./routes/admin.ts";
import { analytics } from "./routes/analytics.ts";
import { dev } from "./routes/dev.ts";
import { game } from "./routes/game.ts";
import { stats } from "./routes/stats.ts";
import { submissions } from "./routes/submissions.ts";

const production = process.env.NODE_ENV === "production";
const dist = path.resolve(import.meta.dirname, "../dist");
const app = express();

app.disable("x-powered-by");
// Heroku's router is the one proxy in front of us: trust its X-Forwarded-*
// headers so req.ip is the player's address and req.protocol is accurate.
app.set("trust proxy", 1);

if (production) {
  app.use((req, res, next) => {
    if (req.protocol !== "https") return res.redirect(301, `https://www.namethatpart.com${req.originalUrl}`);
    next();
  });
}

app.use(compression());

// ---- API -------------------------------------------------------------------
const api = express.Router();
// Submissions carry two photos: they read their own larger body, before the usual 32 kB limit.
api.use("/submissions", submissions);
api.use(express.json({ limit: "32kb" }));
api.use("/game", game);
api.use("/stats", stats);
api.use("/admin", admin);
api.use("/analytics", analytics);
api.use("/dev", dev);
api.use((_req, res) => res.status(404).json({ error: "not_found" }));
app.use("/api", api);

// ---- Static site built by Astro -------------------------------------------
app.get(["/admin", "/admin/"], (_req, res) => res.redirect("/admin/login"));
// The game used to live at /play; it's the home page now. Keep the query string.
app.get(["/play", "/play.html"], (req, res) => {
  const query = req.originalUrl.indexOf("?");
  res.redirect(301, query === -1 ? "/" : `/${req.originalUrl.slice(query)}`);
});
app.use(
  express.static(dist, {
    extensions: ["html"], // /about and /about.html both work
    setHeaders(res, filePath) {
      if (filePath.includes(`${path.sep}_astro${path.sep}`)) {
        // Content-hashed file names: a changed file gets a new URL, so cache forever.
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else if (filePath.endsWith(".html")) {
        res.setHeader("Cache-Control", "no-cache");
      }
    },
  }),
);

app.use((_req, res) => {
  res.status(404).sendFile(path.join(dist, "404.html"));
});

const onError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error?.type === "entity.parse.failed") return res.status(400).json({ error: "bad_json" });
  if (error?.type === "entity.too.large") return res.status(413).json({ error: "too_large" });
  console.error(error);
  res.status(500).json({ error: "server_error" });
};
app.use(onError);

const port = Number(process.env.PORT ?? 3002);
app.listen(port, () => {
  console.log(`\n ❤️  Server listening on port: ${port} ❤️ \n`);
  void checkSchema();
});
