// The three requests of a game:
//   POST /api/game/start   clock starts (no database)
//   POST /api/game/finish  log checked, score calculated, one transaction
//   POST /api/game/name    names the player's own scoreboard row

import { randomUUID } from "node:crypto";
import { Router } from "express";
import type { ResultSetHeader } from "mysql2";
import { COUNTDOWN_MS, cleanName, isPlayerId } from "../../shared/rules.ts";
import type { FinishResponse, NameResponse, StartReason, StartResponse } from "../../shared/types.ts";
import { record } from "../analytics.ts";
import { isDuplicateKey, pool, transaction } from "../db.ts";
import { describeDevice } from "../device.ts";
import { QUIZ_VERSION, partsById } from "../quiz.ts";
import { rateLimit } from "../rate-limit.ts";
import { getScoreboard, invalidateScoreboard } from "../scoreboard.ts";
import { scoreGame } from "../scoring.ts";
import { signGame, signName, verifyGame, verifyName } from "../tokens.ts";

export const game = Router();

const START_REASONS: ReadonlySet<StartReason> = new Set(["page_load", "play_again", "mode_switch", "auto_restart", "retry"]);
const END_TYPE_COLUMN = { win: "w", selection: "s", timer: "t" } as const;

game.post("/start", rateLimit({ limit: 30, windowMs: 60_000 }), (req, res) => {
  const { mode, quiz, countdown, uuid, start } = req.body ?? {};
  if (mode !== "r" && mode !== "v") return res.status(400).json({ error: "bad_mode" });
  // The page was built before the current parts were deployed: the browser reloads.
  if (quiz !== QUIZ_VERSION) return res.status(409).json({ error: "stale_quiz" });

  // Veteran games have a 3, 2, 1 countdown, except one started from the
  // "Game over" bar (countdown: false), where the bar was the countdown.
  const countdownMs = mode === "v" && countdown !== false ? COUNTDOWN_MS : 0;
  const gid = randomUUID();
  const body: StartResponse = {
    token: signGame({ v: 1, gid, mode, quiz, t: Date.now(), cd: countdownMs }),
    countdownMs,
  };
  record(req, {
    type: "game_start",
    uuid: isPlayerId(uuid) ? uuid : null,
    gameId: gid,
    mode,
    data: { start: START_REASONS.has(start) ? start : null },
  });
  res.set("Cache-Control", "no-store").json(body);
});

game.post("/finish", async (req, res) => {
  const now = Date.now();
  const body = req.body ?? {};

  const claims = verifyGame(body.token);
  if (!claims) return res.status(401).json({ error: "bad_token" });
  if (claims.quiz !== QUIZ_VERSION) return res.status(409).json({ error: "stale_quiz" });
  if (!isPlayerId(body.uuid)) return res.status(400).json({ error: "bad_uuid" });

  const result = scoreGame(claims, body.answers, body.endType, partsById, now);
  if (!result.ok) {
    // Honest players should never get here: these are cheating attempts or bugs.
    console.warn(`Rejected game ${claims.gid}: ${result.error}`);
    return res.status(400).json({ error: result.error });
  }

  const connection = typeof body.connection === "string" ? body.connection.slice(0, 8) : null;

  let statId: number;
  try {
    statId = await transaction(async (tx) => {
      await tx.execute(
        // Replays are counted by game_start analytics events now, not play_again_count.
        `INSERT INTO users (uuid, games_played) VALUES (?, 1)
         ON DUPLICATE KEY UPDATE games_played = games_played + 1`,
        [body.uuid],
      );
      const [insert] = await tx.execute<ResultSetHeader>(
        `INSERT INTO stats (game_id, uuid, game_mode, final_score, correct_answers, total_parts,
                            game_end_type, losing_part, answers, game_duration_in_seconds,
                            game_duration_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          claims.gid,
          body.uuid,
          claims.mode,
          result.score,
          result.correct,
          result.totalParts,
          END_TYPE_COLUMN[result.endType],
          result.losingAnswer,
          JSON.stringify(result.log),
          Math.round(result.durationMs / 1000),
          result.durationMs,
        ],
      );
      return insert.insertId;
    });
  } catch (error) {
    if (isDuplicateKey(error)) return res.status(409).json({ error: "already_submitted" });
    throw error;
  }

  // IP, device and connection live with the game_finish event, not in stats.
  record(req, {
    type: "game_finish",
    uuid: body.uuid,
    gameId: claims.gid,
    mode: claims.mode,
    device: describeDevice(body.device),
    connection,
    data: { end: END_TYPE_COLUMN[result.endType], score: result.score },
  });

  const veteran = claims.mode === "v";
  if (veteran && result.score > 0) invalidateScoreboard();
  const scoreboard = veteran ? await getScoreboard() : [];
  const mine = scoreboard.find((row) => row.id === statId);

  const response: FinishResponse = {
    mode: claims.mode,
    score: result.score,
    correct: result.correct,
    totalParts: result.totalParts,
    deducted: result.deducted,
    statId,
    rank: mine?.rank ?? null,
    qualifies: Boolean(mine),
    nameToken: mine ? signName({ sid: statId, gid: claims.gid }) : null,
    scoreboard,
  };
  res.json(response);
});

game.post("/name", async (req, res) => {
  const claims = verifyName(req.body?.nameToken);
  if (!claims) return res.status(401).json({ error: "bad_token" });

  const name = cleanName(req.body?.name);
  if (!name) return res.status(400).json({ error: "bad_name" });

  // `display_name IS NULL`: a row can only be named once.
  const [update] = await pool.execute<ResultSetHeader>(
    "UPDATE stats SET display_name = ? WHERE id = ? AND game_id = ? AND display_name IS NULL",
    [name, claims.sid, claims.gid],
  );
  if (update.affectedRows === 0) return res.status(409).json({ error: "already_named" });

  invalidateScoreboard();
  const response: NameResponse = { name };
  res.json(response);
});
