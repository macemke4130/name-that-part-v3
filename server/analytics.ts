// Analytics events (the analytics table). Recording never slows down or breaks
// the request it belongs to: rows are written in the background, and a failure
// is only logged.

import type { Request } from "express";
import { isBot } from "ua-parser-js/bot-detection";
import type { GameMode } from "../shared/types.ts";
import { pool } from "./db.ts";

export type EventType = "page_view" | "game_start" | "game_finish" | "double_timeout" | "part_submitted";

export type AnalyticsEvent = {
  type: EventType;
  uuid: string | null;
  gameId?: string;
  mode?: GameMode;
  path?: string;
  referrer?: string | null;
  /** JSON from describeDevice(). */
  device?: string;
  connection?: string | null;
  data?: Record<string, unknown>;
};

/** Crawlers, link previewers, scripts and headless browsers. */
export function isBotRequest(req: Request): boolean {
  const userAgent = req.get("user-agent") ?? "";
  return !userAgent || /headless|lighthouse|pingdom|uptime/i.test(userAgent) || isBot(userAgent);
}

let warned = false;

/** Writes the event in the background. Requests from bots are not recorded. */
export function record(req: Request, event: AnalyticsEvent): void {
  if (isBotRequest(req)) return;
  pool
    .execute(
      `INSERT INTO analytics (type, uuid, game_id, game_mode, path, referrer, ip, device_info, connection, data)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        event.type,
        event.uuid,
        event.gameId ?? null,
        event.mode ?? null,
        event.path ?? null,
        event.referrer ?? null,
        req.ip ?? null,
        event.device ?? null,
        event.connection ?? null,
        event.data ? JSON.stringify(event.data) : null,
      ],
    )
    .catch((error: Error) => {
      // Most likely db/002-analytics.sql hasn't been run: say so once, not on every request.
      if (!warned) console.error("⚠️  Couldn't record an analytics event:", error.message);
      warned = true;
    });
}
