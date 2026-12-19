// Recalculates a finished game from its answer log. The browser's own score is
// never read: the server replays every answer with the shared rules and checks
// that the claimed answer times fit inside the real time that passed.

import { COUNTDOWN_MS, MS_PER_POINT, TURN_MS, pointsFor } from "../shared/rules.ts";
import type { AnswerLogEntry, EndType, GameMode, QuizPart } from "../shared/types.ts";

/** Fastest believable answer, in ms. */
export const MIN_ANSWER_MS = 250;
/** Allowance per part for the moment between parts (a frame or two plus image swap). */
export const SLACK_PER_PART_MS = 800;
/** Allowance per game for the start response reaching the browser, the finish request, etc. */
export const FIXED_SLACK_MS = 3000;
/** Rookie mode has no time limit; this just rejects nonsense. */
const ROOKIE_MAX_MS = 60 * 60 * 1000;
/** Browser and server clocks are measured independently; allow for rounding. */
const CLOCK_TOLERANCE_MS = 250;

export type GameClaims = {
  typ: "game";
  v: 1;
  gid: string;
  mode: GameMode;
  quiz: string;
  /** When the server issued the token (its clock started), epoch ms. */
  t: number;
  /**
   * The countdown the browser shows before part 1, in ms: COUNTDOWN_MS, or 0
   * for a Veteran game started from the "Game over" bar (the bar was the
   * countdown). Missing in tokens issued before this field existed.
   */
  cd?: number;
};

export type ScoredGame = {
  ok: true;
  score: number;
  correct: number;
  totalParts: number;
  endType: EndType;
  deducted: number;
  /** Real elapsed play time measured by the server. */
  durationMs: number;
  /** Correct answer of the part the player lost on, for the stats table. */
  losingAnswer: string | null;
  log: AnswerLogEntry[];
};

export type RejectedGame = { ok: false; error: string };

export function scoreGame(
  claims: GameClaims,
  rawLog: unknown,
  claimedEnd: unknown,
  parts: ReadonlyMap<string, QuizPart>,
  now: number,
): ScoredGame | RejectedGame {
  const reject = (error: string): RejectedGame => ({ ok: false, error });
  const veteran = claims.mode === "v";

  // 1. Shape: every entry well-formed, a real part, no repeats.
  if (!Array.isArray(rawLog) || rawLog.length < 1 || rawLog.length > parts.size) return reject("bad_log");
  const log: AnswerLogEntry[] = [];
  const seen = new Set<string>();
  for (const entry of rawLog as unknown[]) {
    if (typeof entry !== "object" || entry === null) return reject("bad_log");
    const { partId, choice, ms } = entry as Record<string, unknown>;
    if (typeof partId !== "string" || !parts.has(partId) || seen.has(partId)) return reject("bad_part");
    if (choice !== null && (typeof choice !== "string" || choice.length > 200)) return reject("bad_choice");
    if (typeof ms !== "number" || !Number.isInteger(ms)) return reject("bad_ms");
    if (veteran ? ms < MIN_ANSWER_MS || ms > TURN_MS : ms < 0 || ms > ROOKIE_MAX_MS) return reject("bad_ms");
    seen.add(partId);
    log.push({ partId, choice, ms });
  }

  // 2. Replay the game with the same rules the browser used.
  let score = 0;
  let correct = 0;
  let endType: EndType;
  const last = log[log.length - 1];
  const lastPart = parts.get(last.partId)!;

  if (veteran) {
    for (const [i, entry] of log.entries()) {
      const isLast = i === log.length - 1;
      if (entry.choice === null) {
        // A timeout can only be the final entry, and always records the full turn.
        if (!isLast || entry.ms !== TURN_MS) return reject("bad_timeout");
        continue;
      }
      const isRight = entry.choice === parts.get(entry.partId)!.answers[0];
      if (!isRight && !isLast) return reject("played_past_wrong");
      if (isRight) {
        correct++;
        score += pointsFor(entry.ms);
      }
    }
    if (last.choice === null) endType = "timer";
    else if (last.choice !== lastPart.answers[0]) endType = "selection";
    else if (log.length === parts.size) endType = "win";
    else return reject("incomplete");
  } else {
    if (log.length !== parts.size) return reject("incomplete");
    for (const entry of log) {
      if (entry.choice === null) return reject("bad_choice");
      if (entry.choice === parts.get(entry.partId)!.answers[0]) correct++;
    }
    endType = "win";
  }

  if (claimedEnd !== endType) return reject("end_mismatch");

  // 3. Timing: the time claimed must fit inside the real time that passed.
  // Skipping the countdown can't help a cheater: it only counts more real time.
  const wall = now - claims.t - (veteran ? (claims.cd ?? COUNTDOWN_MS) : 0);
  let deducted = 0;
  if (veteran) {
    const claimed = log.reduce((sum, entry) => sum + entry.ms, 0);
    if (claimed > wall + CLOCK_TOLERANCE_MS) return reject("impossible_timing");
    const excess = wall - claimed - (log.length * SLACK_PER_PART_MS + FIXED_SLACK_MS);
    if (excess > 0) {
      deducted = Math.min(score, Math.floor(excess / MS_PER_POINT));
      score -= deducted;
    }
  }

  return {
    ok: true,
    score,
    correct,
    totalParts: parts.size,
    endType,
    deducted,
    durationMs: Math.max(0, wall),
    losingAnswer: endType === "win" ? null : lastPart.answers[0],
    log,
  };
}
