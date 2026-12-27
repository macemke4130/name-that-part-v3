// POST /api/submissions: a player sends in a part (/submit). It waits in the
// submissions table until it's reviewed in the admin dashboard; nothing about
// it is public.
//
// Body: { photos: [base64 JPEG, base64 JPEG], answer, wrong: string[], email, uuid, website }
// "website" is a field people can't see: bots that fill it in are told "thanks" and ignored.

import express, { Router } from "express";
import type { RowDataPacket } from "mysql2";
import { isPlayerId } from "../../shared/rules.ts";
import { MAX_PHOTO_BYTES, MIN_PHOTO, isEmail, submissionAnswers } from "../../shared/submissions.ts";
import { isBotRequest, record } from "../analytics.ts";
import { pool } from "../db.ts";
import { readJpeg } from "../jpeg.ts";
import { rateLimit } from "../rate-limit.ts";

export const submissions = Router();

/** Keeps the table small: new submissions are refused while this many wait for review. */
const MAX_WAITING = 100;

// Two photos as base64 (4/3 of their size) plus the rest: larger than the API's usual 32 kB.
submissions.use(express.json({ limit: Math.ceil(MAX_PHOTO_BYTES * 2 * 1.4) + 16_384 }));

submissions.post("/", rateLimit({ limit: 10, windowMs: 60 * 60_000 }), async (req, res) => {
  const body = req.body ?? {};
  if (isBotRequest(req)) return res.status(400).json({ error: "bad_request" });
  if (body.website) return res.status(201).json({ ok: true });

  const answers = submissionAnswers(body.answer, body.wrong ?? []);
  if (typeof answers === "string") return res.status(400).json({ error: "bad_answers", message: answers });

  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (email && !isEmail(email)) return res.status(400).json({ error: "bad_email", message: "That email address doesn't look right." });

  if (!Array.isArray(body.photos) || body.photos.length !== 2 || !body.photos.every((p: unknown) => typeof p === "string")) {
    return res.status(400).json({ error: "bad_photos", message: "Two photos are needed." });
  }
  const photos = (body.photos as string[]).map((p) => Buffer.from(p, "base64"));
  for (const photo of photos) {
    const info = photo.length <= MAX_PHOTO_BYTES ? readJpeg(photo) : null;
    // The form always sends JPEGs drawn on a canvas: no metadata, so no location from the camera.
    if (!info || info.metadata) return res.status(400).json({ error: "bad_photos", message: "A photo couldn't be read. Please choose it again." });
    if (info.width < MIN_PHOTO.width || info.height < MIN_PHOTO.height) {
      return res.status(400).json({ error: "small_photo", message: `Photos need to be at least ${MIN_PHOTO.width} × ${MIN_PHOTO.height} pixels.` });
    }
  }
  if (photos[0].equals(photos[1])) return res.status(400).json({ error: "same_photo", message: "Choose two different photos." });

  const [[waiting]] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM submissions WHERE status = 'pending'");
  if (Number(waiting.n) >= MAX_WAITING) {
    return res.status(503).json({ error: "submissions_full", message: "Lots of parts are waiting for review right now. Please try again in a few days." });
  }

  const uuid = isPlayerId(body.uuid) ? body.uuid : null;
  await pool.execute("INSERT INTO submissions (answers, email, uuid, ip, photo1, photo2) VALUES (?, ?, ?, ?, ?, ?)", [
    JSON.stringify(answers),
    email || null,
    uuid,
    req.ip ?? null,
    photos[0],
    photos[1],
  ]);
  record(req, { type: "part_submitted", uuid });
  res.status(201).json({ ok: true });
});
