// Types shared by the Astro front end and the Express server.

export type GameMode = "r" | "v";
export type EndType = "win" | "selection" | "timer";

/** One part, after shared/quiz.ts has filled in its id. answers[0] is the correct answer; "" means "fill with a random wrong answer". */
export type QuizPart = {
  id: string;
  images: string[];
  answers: string[];
  /** Shown first to players who have never finished a game. Set with "Easy part" in /admin/parts. */
  easy?: boolean;
};

export type Quiz = {
  version: string;
  parts: QuizPart[];
};

/** An image after the build step has run it through astro:assets. */
export type ClientImage = { src: string; w: number; h: number };

export type ClientPart = {
  id: string;
  images: ClientImage[];
  answers: string[];
  /** Only present (true) on easy parts. */
  easy?: true;
};

/** The JSON the build writes into play.html. */
export type PartsData = {
  quiz: string;
  parts: ClientPart[];
  wrongAnswers: string[];
};

/** One answered (or timed-out) part. choice is null only for a timeout. */
export type AnswerLogEntry = {
  partId: string;
  choice: string | null;
  ms: number;
};

export type DeviceInfo = {
  lang: string;
  mobile: boolean;
  screenSize: string;
  userAgent: string;
};

/** Why a game started, recorded with its game_start event. */
export type StartReason = "page_load" | "play_again" | "mode_switch" | "auto_restart" | "retry";

export type StartRequest = {
  mode: GameMode;
  quiz: string;
  uuid: string;
  start: StartReason;
  /** false: no 3, 2, 1 before part 1 (a Veteran game started from the "Game over" bar). */
  countdown?: boolean;
};
export type StartResponse = { token: string; countdownMs: number };

export type FinishRequest = {
  token: string;
  endType: EndType;
  answers: AnswerLogEntry[];
  uuid: string;
  connection: string | null;
  device: DeviceInfo;
};

/** POST /api/analytics: the events only the browser knows about. */
export type AnalyticsRequest =
  | { type: "page_view"; uuid: string; path: string; referrer: string | null; device: DeviceInfo; connection: string | null }
  | { type: "double_timeout"; uuid: string };

export type ScoreboardRow = {
  id: number;
  rank: number;
  name: string | null;
  score: number;
  correct: number;
  total: number;
  endedAt: string;
};

export type FinishResponse = {
  mode: GameMode;
  score: number;
  correct: number;
  totalParts: number;
  /** Points removed because more real time passed than the answers account for. */
  deducted: number;
  statId: number;
  rank: number | null;
  qualifies: boolean;
  nameToken: string | null;
  scoreboard: ScoreboardRow[];
};

export type NameRequest = { nameToken: string; name: string };
export type NameResponse = { name: string };

export type ApiErrorBody = { error: string };
