import assert from "node:assert/strict";
import { describe, it } from "node:test";
import quizJson from "../data/quiz.json" with { type: "json" };
import { loadQuiz, partId, type QuizSource } from "../shared/quiz.ts";

const part = (answer: string, extra: Partial<QuizSource["parts"][number]> = {}) => ({ images: ["a.jpg", "b.jpg"], answers: [answer, "Wrong", "", ""], ...extra });
const quizWith = (...parts: QuizSource["parts"]): QuizSource => ({ version: "1", parts });

describe("quiz.json ids", () => {
  it("turns the correct answer into an id", () => {
    assert.equal(partId("Shimano Road Shroud Bolt"), "shimano-road-shroud-bolt");
    assert.equal(partId("Sturmey-Archer  Cable (Adjuster)"), "sturmey-archer-cable-adjuster");
    assert.equal(partId("Côte d'Azur & Co."), "cote-d-azur-and-co");
  });

  it("the real quiz.json loads, with unique ids", () => {
    const quiz = loadQuiz(quizJson as QuizSource);
    assert.ok(quiz.parts.length > 0);
    assert.equal(new Set(quiz.parts.map((p) => p.id)).size, quiz.parts.length);
  });

  it("an explicit id wins (to keep an id after renaming)", () => {
    const quiz = loadQuiz(quizWith(part("Pinarello Headset Top Cap", { id: "pinnarello-headset-top-cap" })));
    assert.equal(quiz.parts.at(-1)!.id, "pinnarello-headset-top-cap");
  });

  it("refuses two parts with the same id", () => {
    assert.throws(() => loadQuiz(quizWith(part("Spoke Nipple"), part("Spoke  Nipple!"))), /already used by part/);
  });

  it("refuses a missing correct answer, a repeated answer, wrong counts and a bad id", () => {
    assert.throws(() => loadQuiz(quizWith(part(""))), /can't be empty/);
    assert.throws(() => loadQuiz(quizWith(part("Valve Core", { answers: ["Valve Core", "Valve Core", "", ""] }))), /listed twice/);
    assert.throws(() => loadQuiz(quizWith(part("Valve Core", { images: ["a.jpg"] }))), /exactly 2 images/);
    assert.throws(() => loadQuiz(quizWith(part("Valve Core", { answers: ["Valve Core", "", ""] }))), /exactly 4 answers/);
    assert.throws(() => loadQuiz(quizWith(part("Valve Core", { id: "Valve Core" }))), /isn't a valid id/);
  });

  it("keeps the easy flag, and refuses one that isn't true or false", () => {
    assert.equal(loadQuiz(quizWith(part("Star Nut", { easy: true }))).parts[0].easy, true);
    assert.throws(() => loadQuiz(quizWith(part("Star Nut", { easy: "yes" as unknown as boolean }))), /"easy" must be true or false/);
  });
});
