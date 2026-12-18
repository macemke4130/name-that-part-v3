import quizJson from "../data/quiz.json" with { type: "json" };
import type { Quiz, QuizPart } from "../shared/types.ts";

const quiz = quizJson as Quiz;

/** Games started against a different version (a page cached from before a deploy) are refused at start/finish. */
export const QUIZ_VERSION = quiz.version;
export const partsById: ReadonlyMap<string, QuizPart> = new Map(quiz.parts.map((part) => [part.id, part]));
