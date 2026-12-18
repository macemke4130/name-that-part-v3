import { Router } from "express";
import { getScoreboard, getTotalGames } from "../scoreboard.ts";

export const stats = Router();

stats.get("/scoreboard", async (_req, res) => {
  res.set("Cache-Control", "no-cache").json(await getScoreboard());
});

stats.get("/total-games", async (_req, res) => {
  res.set("Cache-Control", "public, max-age=60").json({ total: await getTotalGames() });
});
