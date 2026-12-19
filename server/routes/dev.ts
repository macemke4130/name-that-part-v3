// Token inspector. Safe to run in production: a JWT's claims are readable by
// anyone holding it, and this only reports whether the signature checks out.
// It never reveals the secret or creates tokens.
//
//   GET  /api/dev/token?t=<token>    open in the browser
//   POST /api/dev/token { token }    for long tokens or scripts
//
// Every property in the output is labelled: { "name": "what it is", "value": … }.

import { Router, type Request, type Response } from "express";
import { rateLimit } from "../rate-limit.ts";
import { inspectToken } from "../tokens.ts";
import { COUNTDOWN_MS } from "../../shared/rules.ts";

export const dev = Router();
dev.use(rateLimit({ limit: 60, windowMs: 60_000 }));

const NAMES = {
  top: {
    valid: "Signature and expiry check out (signed with this server's secret, not expired)",
    error: "Why it isn't valid (null when valid)",
    header: "Header: how the token was signed",
    claims: "Claims: the data inside the token",
    readable: "Times converted to readable UTC dates",
  },
  header: {
    alg: "Signing algorithm (HS256 = HMAC with SHA-256, using JWT_SECRET)",
    typ: "Token format (JWT)",
  },
  claims: {
    typ: "Token kind: game (from /game/start), name (from /game/finish), or admin (from /admin/login)",
    v: "Token layout version, so the format can change later without breaking games in progress",
    gid: "Game ID (stats.game_id), so each game can only be submitted once",
    mode: "Game mode: r = rookie, v = veteran",
    quiz: "Quiz version (data/quiz.json version) the game was played against",
    t: "When the game's clock started on the server, in epoch milliseconds",
    cd: `Countdown before part 1, in ms (${COUNTDOWN_MS} for Veteran, 0 for Rookie or a game started from the Game over bar)`,
    sid: "Scoreboard row this token may name (stats.id)",
    email: "Admin email address",
    permissions: "Admin permissions",
    iat: "Issued at, in epoch seconds",
    exp: "Expires at, in epoch seconds",
  },
  readable: {
    issuedAt: "Issued at (UTC)",
    expiresAt: "Expires at (UTC)",
    expiresInSeconds: "Seconds until it expires (negative means already expired)",
    startedAt: "When the game's clock started (UTC); game tokens only",
  },
} satisfies Record<string, Record<string, string>>;

type Named = Record<string, { name: string; value: unknown }>;

const label = (values: object | undefined, names: Record<string, string>): Named =>
  Object.fromEntries(
    Object.entries(values ?? {}).map(([key, value]) => [key, { name: names[key] ?? "Unknown property", value }]),
  );

const decode = (token: unknown, res: Response) => {
  if (typeof token !== "string" || !token) {
    return res.status(400).json({ error: "pass a token as ?t=… or a JSON body { token }" });
  }
  const result = inspectToken(token.trim());
  const sections: Record<string, Named> = {
    header: label("header" in result ? result.header : undefined, NAMES.header),
    claims: label("claims" in result ? result.claims : undefined, NAMES.claims),
    readable: label("readable" in result ? result.readable : undefined, NAMES.readable),
  };

  const named: Record<string, { name: string; value: unknown }> = {
    valid: { name: NAMES.top.valid, value: result.valid },
    error: { name: NAMES.top.error, value: result.error ?? null },
  };
  for (const [key, section] of Object.entries(sections)) {
    if (Object.keys(section).length) named[key] = { name: NAMES.top[key as keyof typeof NAMES.top], value: section };
  }

  res.set("Cache-Control", "no-store").json(named);
};

dev.get("/token", (req: Request, res) => decode(req.query.t, res));
dev.post("/token", (req, res) => decode(req.body?.token, res));
