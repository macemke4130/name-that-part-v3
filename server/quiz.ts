import quizJson from "../data/quiz.json" with { type: "json" };
import { loadQuiz, type QuizSource } from "../shared/quiz.ts";
import type { QuizPart } from "../shared/types.ts";

// Ids come from each part's correct answer; a bad quiz.json stops the server at startup.
const quiz = loadQuiz(quizJson as QuizSource);

/** Games started against a different version (a page cached from before a deploy) are refused at start/finish. */
export const QUIZ_VERSION = quiz.version;
export const partsById: ReadonlyMap<string, QuizPart> = new Map(quiz.parts.map((part) => [part.id, part]));
