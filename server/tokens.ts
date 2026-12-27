// Signed tokens. Each has a `typ` so one kind can't be used in place of another
// (a game token can't name a scoreboard row, a name token can't open the admin).

import jwt from "jsonwebtoken";
import type { GameClaims } from "./scoring.ts";

const secret = process.env.JWT_SECRET ?? "";
if (secret.length < 16) {
  throw new Error("JWT_SECRET is missing or too short. See .env.example.");
}

export type NameClaims = { typ: "name"; sid: number; gid: string };
export type AdminClaims = { typ: "admin"; email: string; permissions: string | null };

const sign = (claims: object, expiresIn: jwt.SignOptions["expiresIn"]) => jwt.sign(claims, secret, { expiresIn });

function verify<T extends { typ: string }>(token: unknown, typ: T["typ"]): T | null {
  if (typeof token !== "string") return null;
  try {
    const claims = jwt.verify(token, secret) as T;
    return claims.typ === typ ? claims : null;
  } catch {
    return null;
  }
}

/** For the /api/dev/token route: decodes any token and reports whether its signature and expiry check out. */
export function inspectToken(token: string) {
  const decoded = jwt.decode(token, { complete: true });
  if (!decoded || typeof decoded.payload === "string") return { valid: false, error: "not a token" };

  let error: string | null = null;
  try {
    jwt.verify(token, secret);
  } catch (e) {
    error = (e as Error).message; // e.g. "invalid signature", "jwt expired"
  }

  const claims = decoded.payload as jwt.JwtPayload & { t?: number };
  const iso = (seconds?: number) => (seconds ? new Date(seconds * 1000).toISOString() : null);
  return {
    valid: error === null,
    error,
    header: decoded.header,
    claims,
    readable: {
      issuedAt: iso(claims.iat),
      expiresAt: iso(claims.exp),
      expiresInSeconds: claims.exp ? Math.round(claims.exp - Date.now() / 1000) : null,
      // Game tokens: when the server's clock started.
      startedAt: typeof claims.t === "number" ? new Date(claims.t).toISOString() : null,
    },
  };
}

/** The longest possible veteran game is parts × 20 s; an hour covers it. */
export const signGame = (claims: Omit<GameClaims, "typ">) => sign({ typ: "game", ...claims }, "1h");
export const verifyGame = (token: unknown) => verify<GameClaims>(token, "game");

export const signName = (claims: Omit<NameClaims, "typ">) => sign({ typ: "name", ...claims }, "15m");
export const verifyName = (token: unknown) => verify<NameClaims>(token, "name");

// A year: the login is kept in localStorage, so it survives closing the browser. Changing JWT_SECRET logs every admin out.
export const signAdmin = (claims: Omit<AdminClaims, "typ">) => sign({ typ: "admin", ...claims }, "365d");
export const verifyAdmin = (token: unknown) => verify<AdminClaims>(token, "admin");
