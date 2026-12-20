// Game rules shared by the browser (for display) and the server (for scoring).
// Because both sides import the same numbers and the same formula, the score
// the player sees is the score the server calculates.

import type { QuizPart } from "./types.ts";

export const START_POINTS = 500;
export const MS_PER_POINT = 40;
export const TURN_MS = 20_000;

/** Length of each step of the Veteran 3 → 2 → 1 countdown. Change this one number: the browser and the server both follow it. */
export const COUNTDOWN_STEP_MS = 750;
export const COUNTDOWN_MS = COUNTDOWN_STEP_MS * 3;

export const SCOREBOARD_SIZE = 100;

/** A visitor's ID: a full UUID, or the 8 characters v2 and early v3 handed out. */
export const isPlayerId = (value: unknown): value is string =>
  typeof value === "string" && /^(?:[0-9a-f]{8}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.test(value);
export const NAME_MAX_LENGTH = 32;

/** Shown first to players who have never finished a game. */
export const EASY_PART_IDS = ["star-nut", "straddle-cable-carrier", "sturmey-archer-cable-adjuster", "park-tool-truing-stand-arm-cap"];

/** Points for answering a part after `ms` milliseconds. */
export const pointsFor = (ms: number) => Math.max(0, START_POINTS - Math.floor(ms / MS_PER_POINT));

/** Fisher–Yates shuffle. Returns a new array; every order is equally likely. */
export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Every wrong answer in the quiz that isn't also some part's correct answer,
 * without duplicates. Used to fill a part's blank ("") answer slots.
 */
export function wrongAnswerPool(parts: readonly QuizPart[]): string[] {
  const correct = new Set(parts.map((p) => p.answers[0]));
  const pool = new Set<string>();
  for (const part of parts) {
    for (const answer of part.answers.slice(1)) {
      if (answer && !correct.has(answer)) pool.add(answer);
    }
  }
  return [...pool];
}

/** Equal scores share a rank; the next distinct score gets the next number. Input must be sorted by score, highest first. */
export function denseRanks(scores: readonly number[]): number[] {
  let rank = 0;
  let previous: number | undefined;
  return scores.map((score) => {
    if (score !== previous) rank++;
    previous = score;
    return rank;
  });
}

/** Trim, drop control characters and commas, collapse whitespace, cap the length. */
export function cleanName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\p{Cc}\p{Cf},]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_MAX_LENGTH);
}
