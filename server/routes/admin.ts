import { Router, type RequestHandler } from "express";
import type { RowDataPacket } from "mysql2";
import { pool } from "../db.ts";
import { verifyPassword } from "../passwords.ts";
import { rateLimit } from "../rate-limit.ts";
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
  next();
};

admin.get("/games", requireAdmin, async (_req, res) => {
  const limit = 50;
  const [games] = await pool.query<RowDataPacket[]>(
    `SELECT id, uuid, game_mode, correct_answers, total_parts, final_score,
            COALESCE(game_duration_ms / 1000, game_duration_in_seconds) AS seconds,
            display_name, game_end_type, losing_part, game_end_date_time, ip, device_info
       FROM stats ORDER BY id DESC LIMIT ${limit}`,
  );
  const [users] = await pool.query<RowDataPacket[]>(
    `SELECT u.id, u.uuid, u.play_again_count, u.games_played, u.created_at,
            (SELECT GROUP_CONCAT(DISTINCT s.display_name ORDER BY s.display_name SEPARATOR ', ')
               FROM stats s WHERE s.uuid = u.uuid AND s.display_name IS NOT NULL) AS player_names
       FROM users u ORDER BY u.id DESC LIMIT ${limit}`,
  );
  res.set("Cache-Control", "no-store").json({ games, users });
});
