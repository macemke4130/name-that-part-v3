// POST /api/analytics: the events only the browser knows about (page views and
// the Veteran "walked away" double timeout). Game starts and finishes are
// recorded by the game routes themselves.

import { Router } from "express";
import { isPlayerId } from "../../shared/rules.ts";
import { record } from "../analytics.ts";
import { describeDevice } from "../device.ts";
import { rateLimit } from "../rate-limit.ts";

export const analytics = Router();

const PATH_PATTERN = /^\/[\w\-./]{0,63}$/;
const DOMAIN_PATTERN = /^[a-z0-9.-]{1,128}$/i;

analytics.post("/", rateLimit({ limit: 60, windowMs: 60_000 }), (req, res) => {
  const body = req.body ?? {};
  const uuid = isPlayerId(body.uuid) ? body.uuid : null;

  if (body.type === "page_view") {
    if (typeof body.path !== "string" || !PATH_PATTERN.test(body.path)) return res.status(400).json({ error: "bad_path" });
    record(req, {
      type: "page_view",
      uuid,
      path: body.path,
      referrer: typeof body.referrer === "string" && DOMAIN_PATTERN.test(body.referrer) ? body.referrer.toLowerCase() : null,
      device: describeDevice(body.device),
      connection: typeof body.connection === "string" ? body.connection.slice(0, 8) : null,
    });
  } else if (body.type === "double_timeout") {
    record(req, { type: "double_timeout", uuid, mode: "v" });
  } else {
    return res.status(400).json({ error: "bad_type" });
  }
  res.status(204).end();
});
