// Admin API. Everything but /login needs the admin token. Report dates are
// Central time (server/central-time.ts); weeks start on Monday.
//
//   POST  /login                      → { token }
//   GET   /overview?from&to&group     visitors, page views, game events
//   GET   /parts?mode&from&to         answer speed and accuracy for each part
//   GET   /games?page&mode&end&uuid&from&to
//   GET   /games.csv?…                the same filters, every row, as CSV
//   GET   /players?page&q
//   PATCH /games/:id/name { name }    rename or hide ("" → "Mystery Nerd") a scoreboard name
//   /submissions/…                    parts sent in from /submit (admin-submissions.ts)
//   /quiz-editor/…                    the parts editor (local only)

import { Router, type Request, type RequestHandler } from "express";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { cleanName, isPlayerId } from "../../shared/rules.ts";
import type { AnswerLogEntry } from "../../shared/types.ts";
import { addDays, centralDate, centralSql, midnightUtc, mondayOf, monthOf } from "../central-time.ts";
import { pool } from "../db.ts";
import { verifyPassword } from "../passwords.ts";
import { partsById } from "../quiz.ts";
import { rateLimit } from "../rate-limit.ts";
import { invalidateScoreboard } from "../scoreboard.ts";
import { adminSubmissions } from "./admin-submissions.ts";
import { quizEditor } from "./quiz-editor.ts";
import { signAdmin, verifyAdmin } from "../tokens.ts";

export const admin = Router();

admin.post("/login", rateLimit({ limit: 10, windowMs: 15 * 60_000 }), async (req, res) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== "string" || typeof password !== "string") return res.status(400).json({ error: "bad_request" });

  const [rows] = await pool.execute<RowDataPacket[]>(
    "SELECT password, permissions FROM admin WHERE email_address = ? LIMIT 1",
    [email],
  );
  const account = rows[0];
  if (!account || !(await verifyPassword(account.password, password))) {
    return res.status(401).json({ error: "login_failed" });
  }

  res.json({ token: signAdmin({ email, permissions: account.permissions ?? null }) });
});

const requireAdmin: RequestHandler = (req, res, next) => {
  const token = req.get("Authorization")?.replace(/^Bearer /, "");
  if (!verifyAdmin(token)) return res.status(401).json({ error: "unauthorized" });
  res.set("Cache-Control", "no-store");
  next();
};
admin.use(requireAdmin);
admin.use("/submissions", adminSubmissions);
admin.use("/quiz-editor", quizEditor); // local only: see quiz-editor.ts

// ---- Shared helpers ------------------------------------------------------------

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 3 * 366;

type Range = { from: string; to: string; fromMs: number; toMs: number };

/** ?from=YYYY-MM-DD&to=YYYY-MM-DD, both inclusive, Central dates. Default: the last 30 days. */
function readRange(req: Request): Range | null {
  const today = centralDate(Date.now());
  const to = typeof req.query.to === "string" && DATE_PATTERN.test(req.query.to) ? req.query.to : today;
  const from = typeof req.query.from === "string" && DATE_PATTERN.test(req.query.from) ? req.query.from : addDays(to, -29);
  if (Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to)) || from > to) return null;
  if (Date.parse(to) - Date.parse(from) > MAX_RANGE_DAYS * 86_400_000) return null;
  return { from, to, fromMs: midnightUtc(from), toMs: midnightUtc(addDays(to, 1)) };
}

const utc = (ms: number) => new Date(ms);
const num = (value: unknown) => Number(value ?? 0);
const startReason = "JSON_UNQUOTE(JSON_EXTRACT(data, '$.start'))";

/** The same counts for every report: one SELECT list over analytics rows. */
const METRICS = `
  COUNT(DISTINCT uuid) AS visitors,
  SUM(type = 'page_view') AS pageViews,
  SUM(type = 'game_start' AND game_mode = 'r') AS startsRookie,
  SUM(type = 'game_start' AND game_mode = 'v') AS startsVeteran,
  SUM(type = 'game_finish' AND game_mode = 'r') AS finishesRookie,
  SUM(type = 'game_finish' AND game_mode = 'v') AS finishesVeteran,
  SUM(type = 'game_start' AND ${startReason} = 'auto_restart') AS autoRestarts,
  SUM(type = 'double_timeout') AS doubleTimeouts`;

const METRIC_KEYS = [
  "visitors",
  "pageViews",
  "startsRookie",
  "startsVeteran",
  "finishesRookie",
  "finishesVeteran",
  "autoRestarts",
  "doubleTimeouts",
] as const;
type Metrics = Record<(typeof METRIC_KEYS)[number], number>;

const toMetrics = (row: RowDataPacket | undefined): Metrics =>
  Object.fromEntries(METRIC_KEYS.map((key) => [key, num(row?.[key])])) as Metrics;

// ---- Overview ------------------------------------------------------------------

type Group = "day" | "week" | "month";

/** Every period from `from` to `to`, so days with no visits still show as 0. */
function periods(from: string, to: string, group: Group): string[] {
  const out: string[] = [];
  const first = group === "day" ? from : group === "week" ? mondayOf(from) : monthOf(from);
  for (let period = first; period <= to; ) {
    out.push(period);
    if (group === "day") period = addDays(period, 1);
    else if (group === "week") period = addDays(period, 7);
    else period = monthOf(addDays(period, 32));
  }
  return out;
}

admin.get("/overview", async (req, res) => {
  const range = readRange(req);
  if (!range) return res.status(400).json({ error: "bad_range" });
  const group: Group = req.query.group === "week" || req.query.group === "month" ? req.query.group : "day";

  const local = centralSql("created_at", range.fromMs, range.toMs);
  const periodSql = {
    day: "DATE_FORMAT(local_time, '%Y-%m-%d')",
    week: "DATE_FORMAT(DATE_SUB(local_time, INTERVAL WEEKDAY(local_time) DAY), '%Y-%m-%d')",
    month: "DATE_FORMAT(local_time, '%Y-%m-01')",
  }[group];
  const inRange = "created_at >= ? AND created_at < ?";
  const rangeArgs = [utc(range.fromMs), utc(range.toMs)];

  // Today, this week and this month, whatever the selected range.
  const now = Date.now();
  const today = centralDate(now);
  const todayMs = midnightUtc(today);
  const weekMs = midnightUtc(mondayOf(today));
  const monthMs = midnightUtc(monthOf(today));
  const since = Math.min(weekMs, monthMs);
  const tileSql = (alias: string) => `
    COUNT(DISTINCT CASE WHEN created_at >= ? THEN uuid END) AS ${alias}Visitors,
    SUM(created_at >= ? AND type = 'page_view') AS ${alias}PageViews,
    SUM(created_at >= ? AND type = 'game_start') AS ${alias}Starts,
    SUM(created_at >= ? AND type = 'game_finish') AS ${alias}Finishes`;

  const [[series], [totals], [tiles], [reasons], [pages], [referrers]] = await Promise.all([
    pool.query<RowDataPacket[]>(
      `SELECT ${periodSql} AS period, ${METRICS}
         FROM (SELECT type, uuid, game_mode, data, ${local} AS local_time FROM analytics WHERE ${inRange}) events
        GROUP BY period ORDER BY period`,
      rangeArgs,
    ),
    pool.query<RowDataPacket[]>(`SELECT ${METRICS} FROM analytics WHERE ${inRange}`, rangeArgs),
    pool.query<RowDataPacket[]>(
      `SELECT ${tileSql("today")}, ${tileSql("week")}, ${tileSql("month")} FROM analytics WHERE created_at >= ?`,
      [...Array(4).fill(utc(todayMs)), ...Array(4).fill(utc(weekMs)), ...Array(4).fill(utc(monthMs)), utc(since)],
    ),
    pool.query<RowDataPacket[]>(
      `SELECT ${startReason} AS reason, game_mode AS mode, COUNT(*) AS count
         FROM analytics WHERE type = 'game_start' AND ${inRange}
        GROUP BY reason, mode ORDER BY count DESC`,
      rangeArgs,
    ),
    pool.query<RowDataPacket[]>(
      `SELECT path, COUNT(*) AS views, COUNT(DISTINCT uuid) AS visitors
         FROM analytics WHERE type = 'page_view' AND ${inRange}
        GROUP BY path ORDER BY views DESC LIMIT 10`,
      rangeArgs,
    ),
    pool.query<RowDataPacket[]>(
      `SELECT referrer, COUNT(*) AS views, COUNT(DISTINCT uuid) AS visitors
         FROM analytics WHERE type = 'page_view' AND referrer IS NOT NULL AND ${inRange}
        GROUP BY referrer ORDER BY views DESC LIMIT 10`,
      rangeArgs,
    ),
  ]);

  const byPeriod = new Map(series.map((row) => [String(row.period), toMetrics(row)]));
  const tile = (alias: string) => ({
    visitors: num(tiles[0]?.[`${alias}Visitors`]),
    pageViews: num(tiles[0]?.[`${alias}PageViews`]),
    gamesStarted: num(tiles[0]?.[`${alias}Starts`]),
    gamesFinished: num(tiles[0]?.[`${alias}Finishes`]),
  });

  res.json({
    range: { from: range.from, to: range.to, group },
    tiles: { today: tile("today"), week: tile("week"), month: tile("month") },
    totals: toMetrics(totals[0]),
    series: periods(range.from, range.to, group).map((period) => ({ period, ...(byPeriod.get(period) ?? toMetrics(undefined)) })),
    startReasons: reasons.map((row) => ({ reason: row.reason ?? "unknown", mode: row.mode, count: num(row.count) })),
    topPages: pages.map((row) => ({ path: row.path, views: num(row.views), visitors: num(row.visitors) })),
    topReferrers: referrers.map((row) => ({ referrer: row.referrer, views: num(row.views), visitors: num(row.visitors) })),
  });
});

// ---- Answer speed for each part ------------------------------------------------

admin.get("/parts", async (req, res) => {
  const range = readRange(req);
  if (!range) return res.status(400).json({ error: "bad_range" });
  const mode = req.query.mode === "v" ? "v" : "r";

  // Finished games only (stats.answers holds v3 games' answer logs). MySQL 5.7
  // has no JSON_TABLE, so the logs are unpacked here.
  const [games] = await pool.query<RowDataPacket[]>(
    `SELECT answers, game_end_type AS endType FROM stats
      WHERE game_mode = ? AND answers IS NOT NULL AND game_end_date_time >= ? AND game_end_date_time < ?`,
    [mode, utc(range.fromMs), utc(range.toMs)],
  );

  type Tally = { times: number[]; correct: number; timeouts: number; endedGames: number };
  const tallies = new Map<string, Tally>();
  for (const id of partsById.keys()) tallies.set(id, { times: [], correct: 0, timeouts: 0, endedGames: 0 });

  for (const game of games) {
    const log = (typeof game.answers === "string" ? JSON.parse(game.answers) : game.answers) as AnswerLogEntry[];
    log.forEach((entry, i) => {
      const tally = tallies.get(entry.partId);
      if (!tally) return; // a part since removed from the quiz
      if (i === log.length - 1 && game.endType !== "w") tally.endedGames++;
      if (entry.choice === null) return void tally.timeouts++;
      tally.times.push(entry.ms);
      if (entry.choice === partsById.get(entry.partId)!.answers[0]) tally.correct++;
    });
  }

  const median = (sorted: number[]) => {
    if (!sorted.length) return null;
    const mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  };

  res.json({
    mode,
    range: { from: range.from, to: range.to },
    games: games.length,
    parts: [...tallies].map(([id, tally]) => {
      const sorted = tally.times.sort((a, b) => a - b);
      return {
        id,
        answers: sorted.length,
        averageMs: sorted.length ? Math.round(sorted.reduce((sum, ms) => sum + ms, 0) / sorted.length) : null,
        medianMs: median(sorted),
        correct: tally.correct,
        timeouts: tally.timeouts,
        endedGames: tally.endedGames,
      };
    }),
  });
});

// ---- Games -----------------------------------------------------------------------

const PAGE_SIZE = 50;

/** WHERE clause and arguments from ?mode&end&uuid&from&to (all optional). */
function gameFilters(req: Request): { where: string; args: unknown[] } | null {
  const clauses: string[] = [];
  const args: unknown[] = [];
  const add = (clause: string, ...values: unknown[]) => {
    clauses.push(clause);
    args.push(...values);
  };
  const { mode, end, uuid, from, to } = req.query;
  if (mode === "r" || mode === "v") add("s.game_mode = ?", mode);
  if (end === "w" || end === "s" || end === "t") add("s.game_end_type = ?", end);
  if (uuid !== undefined && uuid !== "") {
    if (!isPlayerId(uuid)) return null;
    add("s.uuid = ?", uuid);
  }
  if (from !== undefined || to !== undefined) {
    const range = readRange(req);
    if (!range) return null;
    add("s.game_end_date_time >= ? AND s.game_end_date_time < ?", utc(range.fromMs), utc(range.toMs));
  }
  return { where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", args };
}

// IP, device and connection moved to the game_finish event; older games have them in stats.
const GAME_COLUMNS = `
  s.id, s.game_id AS gameId, s.uuid, s.game_mode AS mode, s.correct_answers AS correct, s.total_parts AS totalParts,
  s.final_score AS score, COALESCE(s.game_duration_ms / 1000, s.game_duration_in_seconds) AS seconds,
  s.display_name AS name, s.game_end_type AS endType, s.losing_part AS losingPart,
  s.game_end_date_time AS endedAt, s.answers,
  COALESCE(f.ip, s.ip) AS ip, COALESCE(f.device_info, s.device_info) AS device, COALESCE(f.connection, s.connection) AS connection`;
const GAME_JOIN = "LEFT JOIN analytics f ON f.game_id = s.game_id AND f.type = 'game_finish'";

const parseJson = (value: unknown) => {
  if (typeof value !== "string") return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const gameRow = (row: RowDataPacket) => ({
  ...row,
  seconds: row.seconds === null ? null : Math.round(Number(row.seconds)),
  answers: parseJson(row.answers),
  device: parseJson(row.device),
});

admin.get("/games", async (req, res) => {
  const filters = gameFilters(req);
  if (!filters) return res.status(400).json({ error: "bad_filter" });
  const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);

  const [[rows], [count]] = await Promise.all([
    pool.query<RowDataPacket[]>(
      `SELECT ${GAME_COLUMNS} FROM stats s ${GAME_JOIN} ${filters.where}
        ORDER BY s.id DESC LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`,
      filters.args,
    ),
    pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM stats s ${filters.where}`, filters.args),
  ]);
  res.json({ page, pageSize: PAGE_SIZE, total: num(count[0]?.total), games: rows.map(gameRow) });
});

function csvCell(value: unknown): string {
  let text: string;
  if (value === null || value === undefined) text = "";
  else if (value instanceof Date) text = value.toISOString();
  else if (typeof value === "object") text = JSON.stringify(value);
  else text = String(value);
  // Quote everything that needs it; a leading =, +, - or @ is neutralized so spreadsheets don't run it as a formula.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

admin.get("/games.csv", async (req, res) => {
  const filters = gameFilters(req);
  if (!filters) return res.status(400).json({ error: "bad_filter" });
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT ${GAME_COLUMNS} FROM stats s ${GAME_JOIN} ${filters.where} ORDER BY s.id DESC LIMIT 100000`,
    filters.args,
  );
  const columns = ["id", "gameId", "uuid", "mode", "correct", "totalParts", "score", "seconds", "name", "endType", "losingPart", "endedAt", "ip", "connection", "device", "answers"];
  const lines = [columns.join(","), ...rows.map(gameRow).map((row) => columns.map((column) => csvCell((row as Record<string, unknown>)[column])).join(","))];
  res
    .type("text/csv")
    .attachment(`name-that-part-games-${centralDate(Date.now())}.csv`)
    .send(lines.join("\r\n"));
});

admin.patch("/games/:id/name", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "bad_id" });
  const raw = req.body?.name;
  if (typeof raw !== "string") return res.status(400).json({ error: "bad_name" });
  // "" hides the name: the scoreboard shows "Mystery Nerd", and the player can't set it again
  // (/api/game/name only names rows whose name is NULL).
  const name = raw === "" ? "" : cleanName(raw);
  if (raw !== "" && !name) return res.status(400).json({ error: "bad_name" });

  const [update] = await pool.execute<ResultSetHeader>("UPDATE stats SET display_name = ? WHERE id = ?", [name, id]);
  if (update.affectedRows === 0) return res.status(404).json({ error: "not_found" });
  invalidateScoreboard();
  res.json({ id, name });
});

// ---- Players ---------------------------------------------------------------------

admin.get("/players", async (req, res) => {
  const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 36) : "";
  // Search by ID prefix or by a name the player has used.
  const where = q
    ? "WHERE u.uuid LIKE ? OR EXISTS (SELECT 1 FROM stats n WHERE n.uuid = u.uuid AND n.display_name LIKE ?)"
    : "";
  const like = q.replace(/[\\%_]/g, (c) => `\\${c}`);
  const args = q ? [`${like}%`, `%${like}%`] : [];

  const [[rows], [count]] = await Promise.all([
    pool.query<RowDataPacket[]>(
      `SELECT u.id, u.uuid, u.games_played AS gamesPlayed, u.created_at AS createdAt,
              u.play_again_count + (SELECT COUNT(*) FROM analytics a
                                     WHERE a.uuid = u.uuid AND a.type = 'game_start'
                                       AND ${startReason.replace("data", "a.data")} IN ('play_again', 'auto_restart', 'mode_switch')) AS replays,
              (SELECT MIN(a.created_at) FROM analytics a WHERE a.uuid = u.uuid) AS firstEvent,
              (SELECT MAX(s.game_end_date_time) FROM stats s WHERE s.uuid = u.uuid) AS lastGame,
              (SELECT MAX(s.final_score) FROM stats s WHERE s.uuid = u.uuid AND s.game_mode = 'v') AS bestScore,
              (SELECT GROUP_CONCAT(DISTINCT s.display_name ORDER BY s.display_name SEPARATOR ', ')
                 FROM stats s WHERE s.uuid = u.uuid AND s.display_name <> '') AS names
         FROM users u ${where}
        ORDER BY u.id DESC LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`,
      args,
    ),
    pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM users u ${where}`, args),
  ]);

  res.json({
    page,
    pageSize: PAGE_SIZE,
    total: num(count[0]?.total),
    players: rows.map((row) => ({
      id: row.id,
      uuid: row.uuid,
      names: row.names,
      gamesPlayed: num(row.gamesPlayed),
      replays: num(row.replays),
      // users.created_at is the first finished game; analytics may know an earlier visit.
      firstSeen: row.firstEvent && row.firstEvent < row.createdAt ? row.firstEvent : row.createdAt,
      lastGame: row.lastGame,
      bestScore: row.bestScore === null ? null : num(row.bestScore),
    })),
  });
});
