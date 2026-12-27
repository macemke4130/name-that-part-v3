// Reads data/quiz.json for both the build (src/lib/parts.ts) and the server
// (server/quiz.ts), so they always agree on every part's id.
//
// A part's id comes from its correct answer (answers[0]): "Shimano Road Shroud
// Bolt" → "shimano-road-shroud-bolt". The id is saved with every game, so it
// must never change. Renaming a part's answer changes its id; to keep the old
// id, write it into the entry: "id": "the-old-id".

import type { Quiz, QuizPart } from "./types.ts";

/** One entry as written in quiz.json: `id` is optional. */
export type QuizPartSource = Omit<QuizPart, "id"> & { id?: string };
export type QuizSource = { version: string; parts: QuizPartSource[] };

/** "Sturmey-Archer Cable Adjuster" → "sturmey-archer-cable-adjuster". Accents dropped, & → and. */
export function partId(answer: string): string {
  return answer
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** stats.losing_part stores a part's correct answer in a VARCHAR(64). */
export const MAX_ANSWER_LENGTH = 64;

/**
 * The quiz version is the date of the last change, Central time, with a count
 * for later changes the same day: "12/26/2026", then "12/26/2026-2", "-3"…
 * Every change gets a new version, so pages built before a deploy always reload.
 */
export function nextVersion(current: string, today: string): string {
  const [date, count] = current.split("-");
  if (date !== today) return today;
  return `${today}-${(Number(count) || 1) + 1}`;
}

/** The date part of a version, for showing to players: "12/26/2026-2" → "12/26/2026". */
export const versionDate = (version: string) => version.split("-")[0];

/** Fills in missing ids and checks every entry. Throws one error listing every problem. */
export function loadQuiz(source: QuizSource): Quiz {
  const problems: string[] = [];
  const seen = new Map<string, number>();

  if (typeof source.version !== "string" || !source.version) problems.push('quiz.json needs a "version".');

  const parts: QuizPart[] = source.parts.map((part, i) => {
    const where = `Part ${i + 1} (${part.answers?.[0] || "no answer"})`;
    if (!Array.isArray(part.answers) || part.answers.length !== 4) problems.push(`${where}: needs exactly 4 answers.`);
    if (!Array.isArray(part.images) || part.images.length !== 2) problems.push(`${where}: needs exactly 2 images.`);
    const answers = Array.isArray(part.answers) ? part.answers : [];
    if (!answers[0]?.trim()) problems.push(`${where}: answers[0] (the correct answer) can't be empty.`);
    if (answers.some((answer) => typeof answer !== "string" || answer.length > MAX_ANSWER_LENGTH)) {
      problems.push(`${where}: every answer must be text of at most ${MAX_ANSWER_LENGTH} characters.`);
    }
    if (part.easy !== undefined && typeof part.easy !== "boolean") problems.push(`${where}: "easy" must be true or false.`);
    const filled = answers.filter(Boolean);
    if (new Set(filled).size !== filled.length) problems.push(`${where}: the same answer is listed twice.`);

    const id = part.id ?? partId(answers[0] ?? "");
    if (!ID_PATTERN.test(id)) problems.push(`${where}: "${id}" isn't a valid id (lowercase letters, numbers and single hyphens).`);
    const other = seen.get(id);
    if (other !== undefined) problems.push(`${where}: id "${id}" is already used by part ${other + 1}. Give one of them an explicit "id".`);
    seen.set(id, i);
    return { ...part, id };
  });

  if (problems.length) throw new Error(`data/quiz.json has problems:\n  ${problems.join("\n  ")}`);
  return { version: source.version, parts };
}
