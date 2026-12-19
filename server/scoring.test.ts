import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COUNTDOWN_MS, TURN_MS } from "../shared/rules.ts";
import type { AnswerLogEntry, QuizPart } from "../shared/types.ts";
import { FIXED_SLACK_MS, SLACK_PER_PART_MS, scoreGame, type GameClaims } from "./scoring.ts";

const parts = new Map<string, QuizPart>(
  ["a", "b", "c"].map((id) => [id, { id, images: [`${id}1.jpg`, `${id}2.jpg`], answers: [`${id}-right`, `${id}-wrong`, "", ""] }]),
);

const T0 = 1_000_000;
const claims = (mode: "v" | "r" = "v", cd?: number): GameClaims => ({ typ: "game", v: 1, gid: "g1", mode, quiz: "q", t: T0, cd });
const right = (id: string, ms: number): AnswerLogEntry => ({ partId: id, choice: `${id}-right`, ms });
const wrong = (id: string, ms: number): AnswerLogEntry => ({ partId: id, choice: `${id}-wrong`, ms });
/** "now" for an honest veteran game whose answers took `ms` in total. */
const honestNow = (ms: number) => T0 + COUNTDOWN_MS + ms + 400;

describe("veteran scoring", () => {
  it("scores a perfect game with the shared formula", () => {
    const log = [right("a", 3200), right("b", 7980), right("c", 400)];
    const result = scoreGame(claims(), log, "win", parts, honestNow(11_580));
    assert.ok(result.ok);
    assert.equal(result.score, 420 + 301 + 490);
    assert.equal(result.correct, 3);
    assert.equal(result.deducted, 0);
    assert.equal(result.losingAnswer, null);
  });

  it("ends on a wrong answer and records the losing part", () => {
    const result = scoreGame(claims(), [right("a", 1000), wrong("b", 2000)], "selection", parts, honestNow(3000));
    assert.ok(result.ok);
    assert.equal(result.score, 475);
    assert.equal(result.correct, 1);
    assert.equal(result.losingAnswer, "b-right");
  });

  it("accepts a timeout as the final entry", () => {
    const log = [right("a", 1000), { partId: "b", choice: null, ms: TURN_MS }];
    const result = scoreGame(claims(), log, "timer", parts, honestNow(1000 + TURN_MS));
    assert.ok(result.ok);
    assert.equal(result.endType, "timer");
  });

  it("rejects answers after a wrong one", () => {
    const log = [wrong("a", 1000), right("b", 1000)];
    assert.deepEqual(scoreGame(claims(), log, "selection", parts, honestNow(2000)), { ok: false, error: "played_past_wrong" });
  });

  it("rejects a claimed win that the log shows is a loss", () => {
    assert.deepEqual(scoreGame(claims(), [wrong("a", 1000)], "win", parts, honestNow(1000)), { ok: false, error: "end_mismatch" });
  });

  it("rejects unknown, repeated, and too-fast parts", () => {
    const now = honestNow(3000);
    assert.equal((scoreGame(claims(), [right("zzz", 1000)], "selection", parts, now) as { error: string }).error, "bad_part");
    assert.equal((scoreGame(claims(), [right("a", 1000), right("a", 1000)], "win", parts, now) as { error: string }).error, "bad_part");
    assert.equal((scoreGame(claims(), [right("a", 10)], "selection", parts, now) as { error: string }).error, "bad_ms");
  });

  it("rejects more claimed time than actually passed", () => {
    const log = [right("a", 5000), right("b", 5000), right("c", 5000)];
    const result = scoreGame(claims(), log, "win", parts, T0 + COUNTDOWN_MS + 10_000);
    assert.deepEqual(result, { ok: false, error: "impossible_timing" });
  });

  it("game started from the Game over bar (no countdown): the full real time counts", () => {
    const log = [right("a", 1000), wrong("b", 2000)];
    // Honest: part 1 showed right after /start, no 3.75 s countdown.
    const honest = scoreGame(claims("v", 0), log, "selection", parts, T0 + 3000 + 400);
    assert.ok(honest.ok);
    assert.equal(honest.deducted, 0);
    // The same answers but claiming a countdown that never happened would be impossible.
    assert.deepEqual(scoreGame(claims("v", COUNTDOWN_MS), log, "selection", parts, T0 + 3000 + 400), { ok: false, error: "impossible_timing" });
  });

  it("asking for no countdown and waiting anyway only costs points", () => {
    const log = [right("a", 1000), wrong("b", 2000)];
    const now = T0 + COUNTDOWN_MS + 3000 + 400; // waited a countdown that wasn't declared
    const withCountdown = scoreGame(claims("v", COUNTDOWN_MS), log, "selection", parts, now);
    const without = scoreGame(claims("v", 0), log, "selection", parts, now + 2 * SLACK_PER_PART_MS + FIXED_SLACK_MS);
    assert.ok(withCountdown.ok && without.ok);
    assert.equal(withCountdown.deducted, 0);
    assert.ok(without.deducted > 0);
  });

  it("deducts real time the answers don't account for (e.g. switching tabs)", () => {
    const log = [right("a", 1000), right("b", 1000), right("c", 1000)];
    const hidden = 60_000;
    const allowance = 3 * SLACK_PER_PART_MS + FIXED_SLACK_MS;
    const result = scoreGame(claims(), log, "win", parts, T0 + COUNTDOWN_MS + 3000 + allowance + hidden);
    assert.ok(result.ok);
    assert.equal(result.deducted, Math.min(3 * 475, hidden / 40));
    assert.equal(result.score, 0);
  });
});

describe("rookie scoring", () => {
  it("counts correct answers, has no score, and needs every part", () => {
    const log = [right("a", 90_000), wrong("b", 1000), right("c", 50)];
    const result = scoreGame(claims("r"), log, "win", parts, T0 + 200_000);
    assert.ok(result.ok);
    assert.equal(result.correct, 2);
    assert.equal(result.score, 0);
    assert.deepEqual(scoreGame(claims("r"), log.slice(0, 2), "win", parts, T0 + 200_000), { ok: false, error: "incomplete" });
  });
});
