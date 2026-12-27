// Part submissions in the admin dashboard. Mounted after the admin login check
// in admin.ts.
//
//   GET    /                       every waiting submission (pending and approved), without photos
//   GET    /:id/photo/:n           photo 1 or 2, as a JPEG
//   POST   /:id/approve            pending → approved (its photos can then be downloaded and added to the game)
//   DELETE /:id                    reject it, or remove it once its part is in the game: the row and photos are deleted

import { Router } from "express";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { partId } from "../../shared/quiz.ts";
import { pool } from "../db.ts";
import { partsById } from "../quiz.ts";

export const adminSubmissions = Router();

const readId = (value: string) => (/^\d{1,10}$/.test(value) ? Number(value) : null);

adminSubmissions.get("/", async (_req, res) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, status, answers, email, uuid, created_at AS createdAt, reviewed_at AS reviewedAt,
            LENGTH(photo1) + LENGTH(photo2) AS bytes
     FROM submissions ORDER BY status = 'approved', created_at`,
  );
  res.json({
    submissions: rows.map((row) => {
      const answers: string[] = typeof row.answers === "string" ? JSON.parse(row.answers) : row.answers;
      const id = partId(answers[0]);
      // A part with the same id can't be added: the name needs changing first.
      return { ...row, bytes: Number(row.bytes), answers, partId: id, existingPart: partsById.has(id) };
    }),
  });
});

adminSubmissions.get("/:id/photo/:n", async (req, res) => {
  const id = readId(req.params.id);
  const column = req.params.n === "1" ? "photo1" : req.params.n === "2" ? "photo2" : null;
  if (id === null || !column) return res.status(400).json({ error: "bad_request" });
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT ${column} AS photo FROM submissions WHERE id = ?`, [id]);
  if (!rows[0]) return res.status(404).json({ error: "not_found" });
  res.type("jpeg").set("Cache-Control", "private, no-store").send(rows[0].photo);
});

adminSubmissions.post("/:id/approve", async (req, res) => {
  const id = readId(req.params.id);
  if (id === null) return res.status(400).json({ error: "bad_request" });
  const [result] = await pool.execute<ResultSetHeader>(
    "UPDATE submissions SET status = 'approved', reviewed_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND status = 'pending'",
    [id],
  );
  if (!result.affectedRows) return res.status(404).json({ error: "not_found" });
  res.status(204).end();
});

adminSubmissions.delete("/:id", async (req, res) => {
  const id = readId(req.params.id);
  if (id === null) return res.status(400).json({ error: "bad_request" });
  const [result] = await pool.execute<ResultSetHeader>("DELETE FROM submissions WHERE id = ?", [id]);
  if (!result.affectedRows) return res.status(404).json({ error: "not_found" });
  res.status(204).end();
});
