// Limits for part submissions (/submit), shared by the form and the server.

import { MAX_ANSWER_LENGTH } from "./quiz.ts";

/** Each photo after the browser shrinks it. The server refuses anything bigger. */
export const MAX_PHOTO_BYTES = 1_000_000;
/** The browser shrinks photos so their longest side is at most this. */
export const MAX_PHOTO_SIDE = 1600;
/** Parts are shown at 800 × 600: smaller photos would look soft. */
export const MIN_PHOTO = { width: 800, height: 600 } as const;
export const MAX_EMAIL_LENGTH = 254;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const isEmail = (value: string) => value.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(value);

/**
 * The correct answer and up to 3 wrong ones, as a part's 4 answers ("" for each
 * wrong answer left out), or an error message.
 */
export function submissionAnswers(correct: unknown, wrong: unknown): string[] | string {
  const clean = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
  const answer = clean(correct);
  if (!answer) return "Enter the part's name.";
  if (!Array.isArray(wrong) || wrong.length > 3) return "Up to 3 wrong answers.";
  const others = wrong.map(clean).filter(Boolean);
  const all = [answer, ...others];
  if (all.some((a) => a.length > MAX_ANSWER_LENGTH)) return `Answers can be at most ${MAX_ANSWER_LENGTH} characters.`;
  if (new Set(all.map((a) => a.toLowerCase())).size !== all.length) return "Each answer needs to be different.";
  return [...all, "", "", ""].slice(0, 4);
}
