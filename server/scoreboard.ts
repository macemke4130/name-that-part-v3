// The top 100 veteran scores, cached in memory. Express is one long-running
// process, so the cache is simply refreshed whenever a game could change it
// (a new score above 0, or a name being set). Most requests never query MySQL.

import type { RowDataPacket } from "mysql2";
import { SCOREBOARD_SIZE, denseRanks } from "../shared/rules.ts";
import type { ScoreboardRow } from "../shared/types.ts";
import { pool } from "./db.ts";

let cached: Promise<ScoreboardRow[]> | null = null;

async function load(): Promise<ScoreboardRow[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, display_name AS name, final_score AS score, correct_answers AS correct,
            total_parts AS total, game_end_date_time AS endedAt
       FROM stats
      WHERE game_mode = 'v' AND final_score > 0
      ORDER BY final_score DESC, id ASC
      LIMIT ${SCOREBOARD_SIZE}`,
  );
  const ranks = denseRanks(rows.map((row) => row.score));
  return rows.map((row, i) => ({
    id: row.id,
    rank: ranks[i],
    name: row.name,
    score: row.score,
    correct: row.correct,
    total: row.total,
    endedAt: new Date(row.endedAt).toISOString(),
  }));
}

export function getScoreboard(): Promise<ScoreboardRow[]> {
  cached ??= load().catch((error) => {
    cached = null; // don't cache a failure
    throw error;
  });
  return cached;
}

export function invalidateScoreboard() {
  cached = null;
}

let totalGames: { value: number; at: number } | null = null;

/** Total games played, cached for a minute. */
export async function getTotalGames(): Promise<number> {
  if (totalGames && Date.now() - totalGames.at < 60_000) return totalGames.value;
  const [rows] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS total FROM stats");
  totalGames = { value: Number(rows[0].total), at: Date.now() };
  return totalGames.value;
}
