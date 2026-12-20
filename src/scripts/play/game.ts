// Name That Part: the play page ("Option A").
//
// Answers are checked instantly in the browser. The server starts the clock
// (POST /api/game/start), then recalculates the score from the answer log at
// the end (POST /api/game/finish). See shared/rules.ts for the formula both
// sides use.

import { COUNTDOWN_STEP_MS, EASY_PART_IDS, MS_PER_POINT, START_POINTS, TURN_MS, cleanName, pointsFor, shuffle } from "../../../shared/rules.ts";
import type {
  AnalyticsRequest,
  AnswerLogEntry,
  ClientImage,
  ClientPart,
  EndType,
  FinishRequest,
  FinishResponse,
  GameMode,
  NameResponse,
  PartsData,
  StartReason,
  StartRequest,
  StartResponse,
} from "../../../shared/types.ts";
import { ApiError, postJSON } from "../api.ts";
import { connectionType, deviceInfo, hasPlayed, markPlayed, visitorId } from "../visitor.ts";
import { renderScoreboard } from "../scoreboard-table.ts";

// ---- Elements ----------------------------------------------------------------

function $<T extends Element = HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing element: ${selector}`);
  return element;
}

const body = document.body;
const gameContainer = $("#game-container");
const stageSections = [...document.querySelectorAll<HTMLElement>("[data-stage]")];
const answersEl = $("#answer-buttons");
const buttons = [...answersEl.querySelectorAll<HTMLButtonElement>("[data-quiz-button]")];
const hintEl = $("#hint");
const feedbackEl = $("#answer-feedback");

// Rookie: how long the Right / Wrong feedback shows before the next part.
// Wrong stays longer so there's time to read the correct answer.
const ROOKIE_RIGHT_MS = 600;
const ROOKIE_WRONG_MS = 1400;
// Veteran loss: how long the "Game over" banner (and its progress bar) shows
// before a new Veteran game starts.
const VETERAN_END_MS = 3000;
const endBanner = $("#game-over-banner");
const endBannerReason = $("#game-over-banner-reason");
const endBannerNext = $("#game-over-banner-next");
const endBannerPlay = $<HTMLButtonElement>("#game-over-banner-play");
// Veteran games lost to the timer in a row. At 2 the player has probably
// walked away, so the next game waits for a "Play again" press instead of
// starting on its own (no endless loop in an abandoned tab).
let timeoutsInARow = 0;

// The banner sits outside #game-container, so it gets the photos' height from here.
const imagesSection = $('section[aria-label="Images"]');
new ResizeObserver(([entry]) => {
  $("#game-stage").style.setProperty("--photos-height", `${entry.borderBoxSize[0].blockSize}px`);
}).observe(imagesSection);
// If the save hasn't come back when the bar fills, wait at most this much longer.
const FINISH_WAIT_MS = 3000;
const hintText = hintEl.textContent ?? "";
const pointsEl = $("#current-points");
const totalEl = $("#total-points");
const progressText = $("#progress-text");
const progressBar = $<HTMLProgressElement>("#progress-bar");
const fakeProgressBar = $("#fake-progress-bar");

const overlay = $("#countdown-to-start");
const countdownEl = $("#countdown-seconds");
const spinnerMarkup = countdownEl.innerHTML;
const startErrorMessage = $("#start-error-message");

const gameOverTitle = $("#game-over-title");
const finalScoreEl = $("#final-score");
const funScoreEl = $("#fun-score");
const correctEl = $("#correct");
const scoreboardOffsetEl = $("#scoreboard-offset");
const rookieScoreEl = $("#rookie-score");
const rookieResultsEl = $("#rookie-results");
const scoreboardBody = $<HTMLTableSectionElement>("#scoreboard tbody");
const modeButtons = [...document.querySelectorAll<HTMLButtonElement>("#play-mode-buttons button")];
const shareButton = $<HTMLButtonElement>("#share");

const modeSwitchInputs = [...document.querySelectorAll<HTMLInputElement>('input[name="mode-switch"]')];
const howToPlayDialog = $<HTMLDialogElement>("#how-to-play");

const nameDialog = $<HTMLDialogElement>("#player-name");
const nameForm = $<HTMLFormElement>("#player-form-container");
const nameInput = $<HTMLInputElement>("#player-name-text");

/** The two quiz <img> elements. Replaced each part by the preloaded, decoded ones. */
let imageSlots = [...document.querySelectorAll<HTMLImageElement>("[data-quiz-image]")];

// ---- Data (step 1) -----------------------------------------------------------

const data: PartsData = JSON.parse($("#parts-data").textContent!);
const partsById = new Map(data.parts.map((part) => [part.id, part]));

// ---- State -------------------------------------------------------------------

// First-time visitors (nothing saved yet) play Veteran. Same rule as the inline script in index.astro.
let mode: GameMode = localStorage.getItem("gameMode") === "r" ? "r" : "v";
let parts: ClientPart[] = [];
let current = 0;
let total = 0;
let log: AnswerLogEntry[] = [];
let token = "";
let nameToken: string | null = null;
let statId = 0;

/** When the current part appeared (requestAnimationFrame time). 0 = not showing yet. */
let partStart = 0;
let rafId = 0;
let shownPoints = -1;
let pressed: { button: HTMLButtonElement; time: number } | null = null;
let preloaded = new Map<number, Promise<HTMLImageElement[]>>();
/** Increases each game so callbacks from an abandoned game do nothing. */
let gameNumber = 0;

// ---- Starting a game ---------------------------------------------------------

function orderParts(): ClientPart[] {
  const shuffled = shuffle(data.parts);
  if (hasPlayed()) return shuffled;

  // First-time players see a few easy parts first.
  const easy = new Set(EASY_PART_IDS);
  return [...shuffle(shuffled.filter((p) => easy.has(p.id))), ...shuffled.filter((p) => !easy.has(p.id))];
}

/**
 * The next Veteran game, set up during the "Game over" banner: parts picked
 * and the first images loading. No server call: /start is sent when the bar
 * fills, asking for no countdown (the bar was the countdown).
 */
type PreparedGame = {
  parts: ClientPart[];
  preloaded: Map<number, Promise<HTMLImageElement[]>>;
};

function prepareGame(): PreparedGame {
  const list = orderParts();
  const images = new Map<number, Promise<HTMLImageElement[]>>();
  preloadPart(0, "high", list, images);
  preloadPart(1, "low", list, images);
  return { parts: list, preloaded: images };
}

async function newGame(start: StartReason, prepared?: PreparedGame) {
  const thisGame = ++gameNumber;
  resetScreen();
  localStorage.setItem("gameMode", mode);

  parts = prepared?.parts ?? orderParts();
  current = 0;
  total = 0;
  log = [];
  token = "";
  nameToken = null;
  preloaded = prepared?.preloaded ?? new Map();
  updateProgress();

  // Step 2: part 1 at high priority, part 2 at low.
  preloadPart(0, "high");
  preloadPart(1, "low");

  // Started from the "Game over" bar: the bar was the countdown.
  if (prepared) overlay.hidden = true;

  try {
    await preloaded.get(0);
  } catch {
    return showStartError("The part images couldn't be loaded. Check your connection.");
  }
  if (thisGame !== gameNumber) return;

  // Step 3: the server's clock starts when this request arrives.
  let started: StartResponse;
  try {
    const request: StartRequest = { mode, quiz: data.quiz, uuid: visitorId(), start, countdown: !prepared };
    started = await postJSON<StartResponse>("/api/game/start", request);
  } catch (error) {
    // The page was built before the current parts were deployed.
    if (error instanceof ApiError && error.code === "stale_quiz") return location.reload();
    return showStartError("The game couldn't be started. Check your connection.");
  }
  if (thisGame !== gameNumber) return;
  token = started.token;

  if (started.countdownMs > 0) runCountdown(started.countdownMs, thisGame);
  else {
    overlay.hidden = true;
    void showPart(0, thisGame);
  }
}

function showStartError(message: string) {
  startErrorMessage.textContent = message;
  overlay.hidden = false;
  overlay.dataset.error = "";
}

$("#start-retry").addEventListener("click", () => {
  delete overlay.dataset.error;
  void newGame("retry");
});

// ---- Step 2: preloading images -----------------------------------------------

async function loadImage({ src, w, h }: ClientImage, priority: "high" | "low"): Promise<HTMLImageElement> {
  for (let attempt = 0; ; attempt++) {
    const image = new Image(w, h);
    image.fetchPriority = priority;
    image.src = src;
    try {
      await image.decode(); // downloaded *and* decoded, so it draws instantly
      return image;
    } catch (error) {
      if (attempt >= 1) throw error;
    }
  }
}

function preloadPart(index: number, priority: "high" | "low", list = parts, into = preloaded) {
  const part = list[index];
  if (!part || into.has(index)) return;
  const promise = Promise.all(part.images.map((image) => loadImage(image, priority)));
  promise.catch(() => {}); // handled when the part is shown
  into.set(index, promise);
}

/** Resolves when the part's images are ready, retrying on a flaky connection. */
async function partImages(index: number): Promise<HTMLImageElement[]> {
  for (;;) {
    try {
      return await preloaded.get(index)!;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      preloaded.delete(index);
      preloadPart(index, "high");
    }
  }
}

// ---- Step 4: countdown -------------------------------------------------------

function runCountdown(ms: number, thisGame: number) {
  overlay.hidden = false;
  const goAt = performance.now() + ms;

  const tick = () => {
    if (thisGame !== gameNumber) return;
    const remaining = goAt - performance.now();
    if (remaining <= 0) {
      overlay.hidden = true;
      void showPart(0, thisGame);
      return;
    }
    const step = String(Math.ceil(remaining / COUNTDOWN_STEP_MS));
    if (countdownEl.textContent !== step) {
      countdownEl.textContent = step;
      countdownEl.dataset.color = step === "3" ? "red" : step === "2" ? "yellow" : "green";
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ---- Step 5: showing a part and timing it ------------------------------------

async function showPart(index: number, thisGame: number) {
  partStart = 0;
  for (const slot of imageSlots) slot.dataset.blur = "true"; // only visible if the next images aren't ready yet

  const images = await partImages(index);
  if (thisGame !== gameNumber) return;

  images.forEach((image, i) => {
    image.dataset.quizImage = i === 0 ? "one" : "two";
    image.dataset.blur = "false";
    image.alt = `Part photo, view ${i + 1} of ${images.length}`;
    imageSlots[i].replaceWith(image);
  });
  imageSlots = images;

  fillAnswerButtons(parts[index]);
  updateProgress();
  for (const section of stageSections) section.dataset.blur = "false";
  gameContainer.inert = false;

  preloadPart(index + 1, "high");
  preloadPart(index + 2, "low");

  // The timer starts on the frame where the part becomes visible.
  shownPoints = -1;
  rafId = requestAnimationFrame((frameTime) => {
    partStart = frameTime;
    if (mode === "v") runPartTimer();
  });
}

function runPartTimer() {
  const elapsed = performance.now() - partStart;
  if (elapsed >= TURN_MS) {
    log.push({ partId: parts[current].id, choice: null, ms: TURN_MS });
    void gameOver("timer");
    return;
  }

  // Calculated from the clock, not counted down, so a slow or skipped frame
  // (or a background tab) can't slow the points down.
  const points = pointsFor(elapsed);
  if (points !== shownPoints) {
    shownPoints = points;
    pointsEl.textContent = String(points);
    pointsEl.classList.toggle("flare", points < 150);
  }
  rafId = requestAnimationFrame(runPartTimer);
}

function fillAnswerButtons(part: ClientPart) {
  const options = shuffle(part.answers);
  const used = new Set(options.filter(Boolean));

  options.forEach((answer, i) => {
    let text = answer;
    if (!text) {
      // A blank slot gets a random wrong answer that isn't already shown.
      const candidates = data.wrongAnswers.filter((wrong) => !used.has(wrong));
      text = candidates[Math.floor(Math.random() * candidates.length)];
      used.add(text);
    }
    buttons[i].textContent = text;
  });
}

function updateProgress() {
  const count = parts.length;
  progressText.textContent = `${Math.min(current + 1, count)} out of ${count}`;
  progressBar.max = Math.max(count, 1);
  progressBar.value = Math.min(current + 1, count);
  fakeProgressBar.style.width = `${count ? (current / count) * 100 : 0}%`;
}

// ---- Step 6: answering -------------------------------------------------------

// The time comes from the press; the answer only counts on a completed click,
// so a touch that turns into a scroll never picks an answer.
answersEl.addEventListener("pointerdown", (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>("[data-quiz-button]");
  if (button) pressed = { button, time: event.timeStamp };
});

answersEl.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>("[data-quiz-button]");
  if (!button?.textContent || gameContainer.inert || !partStart) return;
  const time = pressed?.button === button ? pressed.time : event.timeStamp; // keyboard: no pointerdown
  pressed = null;
  answer(button, time);
});

answersEl.addEventListener("animationend", (event) => {
  (event.target as Element).classList.remove("reward");
});

function answer(button: HTMLButtonElement, time: number) {
  cancelAnimationFrame(rafId);
  gameContainer.inert = true; // no double answers

  if (log.length === 0) {
    hintEl.textContent = "";
    for (const b of buttons) b.classList.remove("glow");
  }

  const part = parts[current];
  const choice = button.textContent!;
  const ms = Math.max(0, Math.round(time - partStart));
  const correct = choice === part.answers[0];
  log.push({ partId: part.id, choice, ms });

  if (mode === "v") {
    if (!correct) return void gameOver("selection");
    total += pointsFor(ms);
    totalEl.textContent = total.toLocaleString();
    button.classList.add("reward");
  }

  if (mode === "r") return showRookieFeedback(button, correct, part.answers[0]);

  nextPart();
}

function nextPart() {
  if (current === parts.length - 1) return void gameOver("win");

  current++;
  for (const b of buttons) b.textContent = "";
  pointsEl.textContent = "";
  void showPart(current, gameNumber);
}

/** Rookie only: marks the choice right or wrong (and shows the correct answer), then moves on. */
function showRookieFeedback(button: HTMLButtonElement, correct: boolean, correctAnswer: string) {
  const thisGame = gameNumber;
  button.dataset.result = correct ? "right" : "wrong";
  if (!correct) {
    const answerButton = buttons.find((b) => b.textContent === correctAnswer);
    if (answerButton) answerButton.dataset.result = "answer";
  }
  feedbackEl.textContent = correct ? "Right" : `Wrong, it's ${correctAnswer}`;

  setTimeout(
    () => {
      if (thisGame !== gameNumber) return; // a new game started meanwhile
      clearFeedback();
      nextPart();
    },
    correct ? ROOKIE_RIGHT_MS : ROOKIE_WRONG_MS,
  );
}

function clearFeedback() {
  for (const b of buttons) delete b.dataset.result;
  feedbackEl.textContent = "";
}

// ---- Step 7: game over -------------------------------------------------------

async function gameOver(endType: EndType) {
  cancelAnimationFrame(rafId);
  gameContainer.inert = true;
  const thisGame = gameNumber;
  markPlayed();
  timeoutsInARow = endType === "timer" ? timeoutsInARow + 1 : 0;

  const finish: FinishRequest = {
    token,
    endType,
    answers: log,
    uuid: visitorId(),
    connection: connectionType(),
    device: deviceInfo(),
  };

  const finishing = postJSON<FinishResponse>("/api/game/finish", finish, { keepalive: true });
  finishing.catch(() => {});

  // Veteran loss: when the banner's bar fills, a score that made the
  // scoreboard goes to the results screen (to enter a name); anything else
  // starts a new Veteran game.
  if (endType !== "win") {
    const result = finishing.then(
      (response) => {
        if (response.qualifies && response.nameToken && thisGame === gameNumber) {
          endBannerNext.textContent = "You made the scoreboard!";
        }
        return response;
      },
      () => null,
    );
    // Pick the next game's parts and load its first photos behind the banner,
    // unless the player has probably walked away (2 timeouts in a row: they'll
    // get a button instead).
    const next = timeoutsInARow < 2 ? prepareGame() : null;
    await showVeteranEnd(endType);
    if (thisGame !== gameNumber) return; // the player switched modes meanwhile

    const saved = await Promise.race([result, new Promise<null>((resolve) => setTimeout(resolve, FINISH_WAIT_MS, null))]);
    if (thisGame !== gameNumber) return;

    if (saved?.qualifies && saved.nameToken) {
      showGameOverScreen(endType);
      showResults(saved);
      return;
    }
    if (timeoutsInARow >= 2) {
      // Probably walked away: wait for them instead of starting another game.
      endBanner.dataset.waiting = "";
      endBannerPlay.hidden = false;
      endBannerPlay.focus();
      feedbackEl.textContent = "Press Play again when you're ready.";
      const event: AnalyticsRequest = { type: "double_timeout", uuid: visitorId() };
      postJSON("/api/analytics", event, { keepalive: true }).catch(() => {});
      return;
    }
    void newGame("auto_restart", next ?? undefined);
    return;
  }

  showGameOverScreen(endType);

  try {
    showResults(await finishing);
  } catch (error) {
    console.error(error);
    scoreboardOffsetEl.textContent = "This game couldn't be saved. Check your connection.";
  }
}

/**
 * Veteran loss: marks the wrong pick (if any) and shows the "Game over" banner
 * over the photos, with a bar that fills over VETERAN_END_MS. Veteran never
 * reveals the correct answer.
 */
function showVeteranEnd(endType: EndType): Promise<void> {
  const choice = log[log.length - 1]?.choice;
  const picked = buttons.find((b) => choice && b.textContent === choice);
  if (picked) picked.dataset.result = "wrong";

  const reason = endType === "timer" ? "Time's up" : "Wrong answer";
  endBannerReason.textContent = reason;
  endBannerNext.textContent = "Next game starting…";
  endBanner.style.setProperty("--end-ms", `${VETERAN_END_MS}ms`);
  endBanner.hidden = false; // showing it restarts the bar's animation
  feedbackEl.textContent = `${reason}. Game over. Next game starting.`;

  return new Promise((resolve) => setTimeout(resolve, VETERAN_END_MS));
}

function showGameOverScreen(endType: EndType) {
  body.dataset.gameOver = "true";
  body.dataset.gameEndType = endType;
  window.scrollTo(0, 0);

  const correctCount = log.filter((entry) => entry.choice === partsById.get(entry.partId)!.answers[0]).length;

  if (mode === "v") {
    gameOverTitle.textContent = `You ${endType === "win" ? "Win" : "Lose"}!`;
    finalScoreEl.textContent = total.toLocaleString(); // the browser's total until the server confirms it
    correctEl.textContent = `${correctCount} out of ${parts.length}`;
    funScoreEl.textContent = funScore(total);
  } else {
    rookieScoreEl.textContent = `${correctCount} correct out of ${parts.length}`;
    renderRookieResults();
  }
}

function funScore(score: number): string {
  const messages: Record<number, string> = {
    0: "Don't Give Up!",
    13: "Bad Luck.",
    69: "Nice.",
    420: "Blaze It.",
    666: "Hail Satan.",
    777: "Jackpot.", // Suggested by Brennan
  };
  return messages[score] ?? "";
}

function renderRookieResults() {
  const fragment = document.createDocumentFragment();
  for (const entry of log) {
    const part = partsById.get(entry.partId)!;
    const correct = entry.choice === part.answers[0];

    const li = document.createElement("li");
    li.className = `rookie-answer ${correct ? "correct" : "incorrect"}`;

    const images = document.createElement("div");
    images.className = "rookie-images";
    part.images.forEach((image, i) => {
      const img = new Image(400, 300);
      img.src = image.src;
      img.alt = `Part photo, view ${i + 1} of ${part.images.length}`;
      img.loading = "lazy";
      images.append(img);
    });

    const answerContainer = document.createElement("div");
    answerContainer.className = "answer-container";
    const background = document.createElement("div");
    background.className = "answer-background";
    const label = document.createElement("div");
    label.className = "answer";
    label.textContent = correct ? "Correct" : "Wrong";
    answerContainer.append(background, label);

    li.append(images, answerContainer);
    fragment.append(li);
  }
  rookieResultsEl.replaceChildren(fragment);
}

// ---- Steps 8–9: the server's result, scoreboard and name entry ---------------

function showResults(result: FinishResponse) {
  if (result.mode !== "v") return;
  statId = result.statId;

  finalScoreEl.textContent = result.score.toLocaleString();
  funScoreEl.textContent = funScore(result.score);
  if (result.deducted > 0) {
    funScoreEl.textContent = `${result.deducted.toLocaleString()} points were deducted for time away from the game.`;
  }

  renderScoreboard(scoreboardBody, result.scoreboard, result.statId);
  scoreboardOffsetEl.textContent = scoreboardMessage(result);
  document.querySelector(`#scoreboard-${result.statId}`)?.scrollIntoView({ block: "center" });

  if (result.qualifies && result.nameToken) {
    nameToken = result.nameToken;
    nameInput.value = localStorage.getItem("lastPlayerName") ?? "";
    nameDialog.showModal();
    nameInput.select();
  }
}

function scoreboardMessage(result: FinishResponse): string {
  const rows = result.scoreboard;
  if (!rows.length || result.score === 0) return "";

  const seconds = (points: number) => ((points * MS_PER_POINT) / 1000).toFixed(2);
  const points = (n: number) => `${n.toLocaleString()} point${n === 1 ? "" : "s"}`;

  if (result.rank === 1) {
    const next = rows.find((row) => row.id !== result.statId);
    if (!next) return "New first place!";
    if (next.score === result.score) {
      return `Tied for first place! 1 point (${seconds(1)} seconds) away from being alone in first place!`;
    }
    const ahead = result.score - next.score;
    return `New first place! ${points(ahead)} (${seconds(ahead)} seconds) ahead of the previous first place!`;
  }

  if (result.qualifies) {
    const behind = rows[0].score + 1 - result.score;
    return `${points(behind)} (${seconds(behind)} seconds) from first place!`;
  }

  const behind = rows[rows.length - 1].score + 1 - result.score;
  return `${points(behind)} (${seconds(behind)} seconds) from the scoreboard!`;
}

nameForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = cleanName(nameInput.value);
  if (!name || !nameToken) return;

  const submit = nameForm.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  submit.disabled = true;
  try {
    const saved = await postJSON<NameResponse>("/api/game/name", { nameToken, name });
    localStorage.setItem("lastPlayerName", saved.name);
    nameToken = null;
    const row = document.querySelector(`#scoreboard-${statId}`);
    const cell = row?.querySelector(".player-name");
    if (cell) cell.textContent = saved.name;
    nameDialog.close();
    row?.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (error) {
    console.error(error);
    alert("Your name couldn't be saved. Please try again.");
  } finally {
    submit.disabled = false;
  }
});

$("#cancel-player-name").addEventListener("click", () => nameDialog.close());

// ---- Play again, switching modes, sharing ------------------------------------

// Results screen and the banner's button (after 2 timeouts in a row).
function playAgain() {
  timeoutsInARow = 0; // someone is here
  void newGame("play_again");
}
$("#play-again").addEventListener("click", playAgain);
endBannerPlay.addEventListener("click", playAgain);

/** Starts a new game in `next` mode. A mode can't change mid-game: it's signed into the game token at the start. */
function switchMode(next: GameMode) {
  timeoutsInARow = 0; // someone is here
  mode = next;
  void newGame("mode_switch");
}

// Changing modes mid-game drops the current game and starts a new one right away.
for (const input of modeSwitchInputs) {
  input.addEventListener("change", () => switchMode(input.value === "v" ? "v" : "r"));
}

// The header switch can also be dragged: the slider follows the pointer and,
// on release, settles on the nearer side. A press that barely moves is an
// ordinary click on a label (the radios handle that, and the arrow keys).
const modeSwitch = $("#mode-switch");
const modeSlider = $(".mode-slider");
const DRAG_START_PX = 6;
let drag: { pointerId: number; startX: number; from: number; travel: number; offset: number; moved: boolean } | null = null;
let swallowClick = false;

modeSwitch.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  const travel = modeSlider.offsetWidth; // the slider moves by its own width (translate: 100%)
  drag = { pointerId: event.pointerId, startX: event.clientX, from: mode === "v" ? travel : 0, travel, offset: 0, moved: false };
});

modeSwitch.addEventListener("pointermove", (event) => {
  if (!drag || event.pointerId !== drag.pointerId) return;
  const dx = event.clientX - drag.startX;
  if (!drag.moved) {
    if (Math.abs(dx) < DRAG_START_PX) return;
    drag.moved = true;
    modeSwitch.setPointerCapture(event.pointerId);
    modeSwitch.dataset.dragging = "";
  }
  drag.offset = Math.min(drag.travel, Math.max(0, drag.from + dx));
  modeSlider.style.translate = `${drag.offset}px 0`;
});

function endDrag(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  const { moved, offset, travel } = drag;
  drag = null;
  if (!moved) return; // a click: the label does the rest
  delete modeSwitch.dataset.dragging;
  modeSlider.style.translate = ""; // back to the stylesheet's position, with its transition
  if (event.type === "pointercancel") return;
  // The click that follows a drag would pick whichever label it ended on.
  swallowClick = true;
  setTimeout(() => (swallowClick = false), 0);
  const next: GameMode = offset > travel / 2 ? "v" : "r";
  if (next !== mode) switchMode(next); // resetScreen() checks the matching radio, so the slider settles there
}
modeSwitch.addEventListener("pointerup", endDrag);
modeSwitch.addEventListener("pointercancel", endDrag);
modeSwitch.addEventListener(
  "click",
  (event) => {
    if (!swallowClick) return;
    event.preventDefault();
    event.stopPropagation();
  },
  true,
);

for (const button of modeButtons) {
  button.addEventListener("click", () => switchMode(button.dataset.gameMode === "r" ? "r" : "v"));
}

$("#how-to-play-button").addEventListener("click", () => howToPlayDialog.showModal());

function syncModeSwitch() {
  for (const input of modeSwitchInputs) input.checked = input.value === mode;
}

if ("share" in navigator) {
  shareButton.hidden = false;
  shareButton.addEventListener("click", () => {
    navigator
      .share({
        url: "https://www.namethatpart.com",
        text: `Think you're a real bicycle nerd? Test your skills with "Name That Part"!`,
        title: "Name That Part - Bicycle Game",
      })
      .catch(() => {}); // the player closed the share sheet
  });
}

// ---- Helpers -----------------------------------------------------------------

/** Puts the page back to its starting state, for the first game and every replay. */
function resetScreen() {
  cancelAnimationFrame(rafId);
  if (nameDialog.open) nameDialog.close();

  body.dataset.gameMode = mode;
  body.dataset.gameOver = "false";
  delete body.dataset.gameEndType;
  for (const button of modeButtons) button.classList.toggle("active", button.dataset.gameMode === mode);
  syncModeSwitch();

  gameContainer.inert = true;
  for (const section of stageSections) section.dataset.blur = "true";
  for (const slot of imageSlots) slot.dataset.blur = "true";
  hintEl.textContent = hintText;
  for (const button of buttons) {
    button.textContent = "";
    button.classList.add("glow");
    button.classList.remove("reward");
  }
  clearFeedback();
  endBanner.hidden = true;
  delete endBanner.dataset.waiting;
  endBannerPlay.hidden = true;

  pointsEl.textContent = String(START_POINTS);
  pointsEl.classList.remove("flare");
  totalEl.textContent = "0";

  for (const el of [gameOverTitle, finalScoreEl, funScoreEl, correctEl, scoreboardOffsetEl, rookieScoreEl]) el.textContent = "";
  rookieResultsEl.replaceChildren();
  scoreboardBody.replaceChildren();

  delete overlay.dataset.error;
  countdownEl.innerHTML = spinnerMarkup;
  countdownEl.dataset.color = "red";
  overlay.hidden = mode !== "v";

  window.scrollTo(0, 0);
}

void newGame("page_load");
