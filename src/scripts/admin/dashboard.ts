// The admin dashboard: Overview, the two answer speed reports, Games and
// Players. Everything is rendered with textContent (never innerHTML), because
// player names and device strings come from players.

import { ApiError, getJSON } from "../api.ts";
import { lineChart } from "./line-chart.ts";
import { loadSubmissions, refreshSubmissionCount } from "./submissions.ts";

// ---- Auth --------------------------------------------------------------------

const token = sessionStorage.getItem("adminToken");
const unauthorized = (): never => {
  sessionStorage.removeItem("adminToken");
  location.href = "/admin/login?unauthorized=1";
  throw new Error("unauthorized");
};
if (!token) {
  // Not logged in: go to the login page and stop here (a pending top-level await halts the module).
  location.replace("/admin/login?unauthorized=1");
  await new Promise(() => {});
}
const auth = { Authorization: `Bearer ${token}` };

async function api<T>(path: string): Promise<T> {
  try {
    return await getJSON<T>(path, auth);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) unauthorized();
    throw error;
  }
}

document.querySelector("#logout")!.addEventListener("click", () => {
  sessionStorage.removeItem("adminToken");
  location.href = "/admin/login";
});

// ---- Helpers -------------------------------------------------------------------

type Child = Node | string | number | null | undefined | false;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") element.className = String(value);
    else if (key.startsWith("on") && typeof value === "function") element.addEventListener(key.slice(2), value as EventListener);
    else if (key in element) (element as unknown as Record<string, unknown>)[key] = value;
    else element.setAttribute(key, String(value));
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) element.append(typeof child === "number" ? String(child) : child);
  return element;
}

const $ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document) => root.querySelector<T>(selector)!;
const count = (n: number) => n.toLocaleString();
const seconds = (ms: number | null) => (ms === null ? "–" : `${(ms / 1000).toFixed(1)} s`);
const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "–");

const CENTRAL = "America/Chicago";
const centralDateTime = new Intl.DateTimeFormat("en-US", { timeZone: CENTRAL, dateStyle: "medium", timeStyle: "short" });
const when = (value: unknown) => (value ? centralDateTime.format(new Date(String(value))) : "–");
/** Today's date in Central time, "YYYY-MM-DD". */
const centralToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: CENTRAL }).format(new Date());
const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

const dayFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const monthFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" });
function periodLabel(period: string, group: string): string {
  const date = new Date(`${period}T00:00:00Z`);
  if (group === "month") return monthFormat.format(date);
  return group === "week" ? `Week of ${dayFormat.format(date)}` : dayFormat.format(date);
}

/** A table from headings and rows of cells. A cell is text, a node, or [content, className]. */
type Cell = Child | [Child, string];
function fillTable(table: HTMLTableElement, headings: (string | [string, string])[], rows: Cell[][], empty = "Nothing yet.") {
  const head = h("thead", {}, h("tr", {}, ...headings.map((heading) => (Array.isArray(heading) ? h("th", { scope: "col", class: heading[1] }, heading[0]) : h("th", { scope: "col" }, heading)))));
  const body = h("tbody");
  if (!rows.length) body.append(h("tr", {}, h("td", { colSpan: headings.length, class: "empty" }, empty)));
  for (const cells of rows) {
    body.append(h("tr", {}, ...cells.map((cell) => (Array.isArray(cell) ? h("td", { class: cell[1] }, cell[0]) : h("td", {}, cell)))));
  }
  table.replaceChildren(head, body);
}

function showError(container: Element, error: unknown) {
  console.error(error);
  container.replaceChildren(h("p", { class: "error", role: "alert" }, "This report couldn't be loaded. Try again in a moment."));
}

// ---- Tabs ----------------------------------------------------------------------

type TabId = "overview" | "speed-r" | "speed-v" | "games" | "players" | "submissions";
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const loaders: Record<TabId, () => Promise<void>> = {
  overview: loadOverview,
  "speed-r": () => loadSpeed("r"),
  "speed-v": () => loadSpeed("v"),
  games: loadGames,
  players: loadPlayers,
  submissions: () => loadSubmissions(auth, unauthorized),
};
let activeTab: TabId = "overview";
/** Tabs whose data is out of date (the range changed while they were hidden). */
const stale = new Set<TabId>(Object.keys(loaders) as TabId[]);

function selectTab(id: TabId, focus = false) {
  activeTab = id;
  for (const tab of tabs) {
    const selected = tab.id === `tab-${id}`;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(`#${tab.getAttribute("aria-controls")}`).hidden = !selected;
    if (selected && focus) tab.focus();
  }
  // The date range applies to Overview and the speed reports; "Group by" only to Overview.
  rangeForm.hidden = id === "players" || id === "submissions";
  $("[data-overview-only]", rangeForm).hidden = id !== "overview";
  history.replaceState(null, "", `#${id}`);
  if (stale.has(id)) {
    stale.delete(id);
    void loaders[id]();
  }
}

for (const [i, tab] of tabs.entries()) {
  tab.addEventListener("click", () => selectTab(tab.id.slice(4) as TabId));
  tab.addEventListener("keydown", (event) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const next = tabs[(i + step + tabs.length) % tabs.length];
    selectTab(next.id.slice(4) as TabId, true);
  });
}

// ---- Date range ----------------------------------------------------------------

const rangeForm = $<HTMLFormElement>("#range");
const fromInput = $<HTMLInputElement>('[name="from"]', rangeForm);
const toInput = $<HTMLInputElement>('[name="to"]', rangeForm);
const groupSelect = $<HTMLSelectElement>('[name="group"]', rangeForm);

function setRange(days: number) {
  const today = centralToday();
  toInput.value = today;
  fromInput.value = addDays(today, -(days - 1));
}
setRange(30);
toInput.max = centralToday();

const rangeQuery = () => `from=${fromInput.value}&to=${toInput.value}`;

function rangeChanged() {
  if (!fromInput.value || !toInput.value || fromInput.value > toInput.value) return;
  // Only the reports that use the range need reloading (Players never does; Games only when filtered by it).
  const dated: TabId[] = ["overview", "speed-r", "speed-v", ...(gameFilters.useRange.checked ? (["games"] as const) : [])];
  for (const id of dated) stale.add(id);
  if (!dated.includes(activeTab)) return;
  stale.delete(activeTab);
  void loaders[activeTab]();
}

rangeForm.addEventListener("change", rangeChanged);
rangeForm.addEventListener("submit", (event) => event.preventDefault());
for (const button of rangeForm.querySelectorAll<HTMLButtonElement>("[data-days]")) {
  button.addEventListener("click", () => {
    setRange(Number(button.dataset.days));
    if (Number(button.dataset.days) > 120 && groupSelect.value === "day") groupSelect.value = "week";
    rangeChanged();
  });
}

// ---- Overview --------------------------------------------------------------------

type Metrics = {
  visitors: number;
  pageViews: number;
  startsRookie: number;
  startsVeteran: number;
  finishesRookie: number;
  finishesVeteran: number;
  autoRestarts: number;
  doubleTimeouts: number;
};
type Tile = { visitors: number; pageViews: number; gamesStarted: number; gamesFinished: number };
type Overview = {
  range: { from: string; to: string; group: string };
  tiles: { today: Tile; week: Tile; month: Tile };
  totals: Metrics;
  series: (Metrics & { period: string })[];
  startReasons: { reason: string; mode: "r" | "v"; count: number }[];
  topPages: { path: string; views: number; visitors: number }[];
  topReferrers: { referrer: string; views: number; visitors: number }[];
};

// Categorical slots 1 and 2 of the dashboard palette, stepped for the dark page (validated).
const BLUE = "#338ced";
const ORANGE = "#e76624";

const stat = (label: string, value: string, detail?: string) =>
  h("div", { class: "tile" }, h("span", { class: "tile-label" }, label), h("span", { class: "tile-value" }, value), detail ? h("span", { class: "tile-detail" }, detail) : null);

const REASONS: Record<string, string> = {
  page_load: "Opened the page",
  play_again: "Play again",
  mode_switch: "Switched mode",
  auto_restart: "Auto restart",
  retry: "Retry after an error",
  unknown: "Unknown",
  null: "Unknown",
};

async function loadOverview() {
  const panel = $("#panel-overview");
  panel.setAttribute("aria-busy", "true");
  try {
    const data = await api<Overview>(`/api/admin/overview?${rangeQuery()}&group=${groupSelect.value}`);
    const { tiles, totals, series, range } = data;

    $("#now-tiles").replaceChildren(
      ...(
        [
          ["Today", tiles.today],
          ["This week", tiles.week],
          ["This month", tiles.month],
        ] as const
      ).map(([label, tile]) =>
        h(
          "div",
          { class: "tile-group" },
          h("h3", {}, label),
          h("div", { class: "tiles" }, stat("Visitors", count(tile.visitors)), stat("Page views", count(tile.pageViews)), stat("Games started", count(tile.gamesStarted)), stat("Games finished", count(tile.gamesFinished))),
        ),
      ),
    );

    $("#range-tiles").replaceChildren(
      stat("Unique visitors", count(totals.visitors)),
      stat("Page views", count(totals.pageViews)),
      stat("Rookie games started", count(totals.startsRookie), `${count(totals.finishesRookie)} finished (${percent(totals.finishesRookie, totals.startsRookie)})`),
      stat("Veteran games started", count(totals.startsVeteran), `${count(totals.finishesVeteran)} finished`),
      stat("Veteran auto restarts", count(totals.autoRestarts)),
      stat("Veteran double timeouts", count(totals.doubleTimeouts), "Play again button shown"),
    );

    const labels = series.map((row) => periodLabel(row.period, range.group));
    lineChart(
      $("#chart-traffic"),
      labels,
      [
        { name: "Unique visitors", color: BLUE, values: series.map((row) => row.visitors) },
        { name: "Page views", color: ORANGE, values: series.map((row) => row.pageViews) },
      ],
      `Unique visitors and page views by ${range.group}, ${range.from} to ${range.to}`,
    );
    lineChart(
      $("#chart-games"),
      labels,
      [
        { name: "Rookie", color: BLUE, values: series.map((row) => row.startsRookie) },
        { name: "Veteran", color: ORANGE, values: series.map((row) => row.startsVeteran) },
      ],
      `Games started by mode, by ${range.group}, ${range.from} to ${range.to}`,
    );

    fillTable(
      $("#series-table"),
      [range.group === "day" ? "Day" : range.group === "week" ? "Week" : "Month", "Visitors", "Page views", "Rookie started", "Rookie finished", "Veteran started", "Veteran finished", "Auto restarts", "Double timeouts"],
      series.map((row) => [labels[series.indexOf(row)], count(row.visitors), count(row.pageViews), count(row.startsRookie), count(row.finishesRookie), count(row.startsVeteran), count(row.finishesVeteran), count(row.autoRestarts), count(row.doubleTimeouts)]),
    );

    fillTable(
      $("#reasons-table"),
      ["Reason", "Mode", "Games"],
      data.startReasons.map((row) => [REASONS[row.reason] ?? row.reason, row.mode === "v" ? "Veteran" : "Rookie", count(row.count)]),
    );
    fillTable($("#pages-table"), ["Page", "Views", "Visitors"], data.topPages.map((row) => [row.path, count(row.views), count(row.visitors)]));
    fillTable(
      $("#referrers-table"),
      ["Site", "Views", "Visitors"],
      data.topReferrers.map((row) => [row.referrer, count(row.views), count(row.visitors)]),
      "No visits from other sites in this range.",
    );
  } catch (error) {
    showError($("#range-tiles"), error);
  } finally {
    panel.removeAttribute("aria-busy");
  }
}

// ---- Answer speed (one report per mode) ------------------------------------------

type PartSpeed = { id: string; answers: number; averageMs: number | null; medianMs: number | null; correct: number; timeouts: number; endedGames: number };
const partInfo: Record<string, { name: string; thumb: string }> = JSON.parse($("#part-info").textContent!);

/** Sorts a table's rows by a column when its header button is pressed. */
type SortState = { key: keyof PartSpeed | "name" | "accuracy"; descending: boolean };
const speedSort: Record<"r" | "v", SortState> = { r: { key: "averageMs", descending: true }, v: { key: "averageMs", descending: true } };
const speedData: Partial<Record<"r" | "v", { games: number; parts: PartSpeed[] }>> = {};

async function loadSpeed(mode: "r" | "v") {
  const panel = $(`#panel-speed-${mode}`);
  panel.setAttribute("aria-busy", "true");
  try {
    speedData[mode] = await api<{ games: number; parts: PartSpeed[] }>(`/api/admin/parts?mode=${mode}&${rangeQuery()}`);
    renderSpeed(mode);
  } catch (error) {
    showError($("[data-speed-note]", panel), error);
  } finally {
    panel.removeAttribute("aria-busy");
  }
}

function renderSpeed(mode: "r" | "v") {
  const panel = $(`#panel-speed-${mode}`);
  const data = speedData[mode]!;
  const sort = speedSort[mode];
  const accuracy = (p: PartSpeed) => (p.answers ? p.correct / p.answers : -1);
  const value = (p: PartSpeed): number | string =>
    sort.key === "name" ? (partInfo[p.id]?.name ?? p.id).toLowerCase() : sort.key === "accuracy" ? accuracy(p) : ((p[sort.key] as number | null) ?? -1);
  const parts = [...data.parts].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    const order = x < y ? -1 : x > y ? 1 : 0;
    return sort.descending ? -order : order;
  });

  $("[data-speed-note]", panel).textContent =
    `${count(data.games)} finished ${mode === "v" ? "Veteran" : "Rookie"} game${data.games === 1 ? "" : "s"} in this range. ` +
    (mode === "v"
      ? "Times are answers only; timeouts are counted separately. A Veteran game that ends on a wrong answer still counts."
      : "Rookie games are only saved when every part is answered, so abandoned games aren't included.");

  const columns: [string, SortState["key"]][] = [
    ["Part", "name"],
    ["Answers", "answers"],
    ["Average", "averageMs"],
    ["Median", "medianMs"],
    ["Correct", "accuracy"],
    ...(mode === "v" ? ([["Timeouts", "timeouts"], ["Ended the game", "endedGames"]] as [string, SortState["key"]][]) : []),
  ];

  const table = $<HTMLTableElement>("table", panel);
  const headRow = h("tr", {}, h("th", { scope: "col" }, h("span", { class: "sr-only" }, "Photo")));
  for (const [label, key] of columns) {
    const active = sort.key === key;
    headRow.append(
      h(
        "th",
        { scope: "col", "aria-sort": active ? (sort.descending ? "descending" : "ascending") : "none" },
        h(
          "button",
          {
            type: "button",
            class: "sort",
            onclick: () => {
              speedSort[mode] = { key, descending: active ? !sort.descending : key !== "name" };
              renderSpeed(mode);
            },
          },
          label,
          h("span", { "aria-hidden": "true", class: "sort-arrow" }, active ? (sort.descending ? "▼" : "▲") : ""),
        ),
      ),
    );
  }
  const body = h("tbody");
  for (const p of parts) {
    const info = partInfo[p.id];
    body.append(
      h(
        "tr",
        {},
        h("td", { class: "thumb" }, info ? h("img", { src: info.thumb, alt: "", width: 80, height: 60, loading: "lazy" }) : null),
        h("td", { class: "part-name" }, info?.name ?? p.id),
        h("td", { class: "num" }, count(p.answers)),
        h("td", { class: "num" }, seconds(p.averageMs)),
        h("td", { class: "num" }, seconds(p.medianMs)),
        h("td", { class: "num" }, percent(p.correct, p.answers)),
        ...(mode === "v" ? [h("td", { class: "num" }, count(p.timeouts)), h("td", { class: "num" }, count(p.endedGames))] : []),
      ),
    );
  }
  table.replaceChildren(h("thead", {}, headRow), body);
}

// ---- Games -------------------------------------------------------------------------

type AnswerEntry = { partId: string; choice: string | null; ms: number };
type Game = {
  id: number;
  uuid: string;
  mode: "r" | "v";
  correct: number;
  totalParts: number;
  score: number;
  seconds: number | null;
  name: string | null;
  endType: "w" | "s" | "t";
  losingPart: string | null;
  endedAt: string;
  answers: AnswerEntry[] | null;
  ip: string | null;
  device: Record<string, unknown> | string | null;
  connection: string | null;
};

const gamesForm = $<HTMLFormElement>("#game-filters");
const gameFilters = {
  mode: $<HTMLSelectElement>('[name="mode"]', gamesForm),
  end: $<HTMLSelectElement>('[name="end"]', gamesForm),
  uuid: $<HTMLInputElement>('[name="uuid"]', gamesForm),
  useRange: $<HTMLInputElement>('[name="useRange"]', gamesForm),
  showIps: $<HTMLInputElement>('[name="showIps"]', gamesForm),
};
let gamesPage = 1;
const END_LABELS = { w: "Win", s: "Wrong answer", t: "Timeout" } as const;

function gamesQuery(): string {
  const params = new URLSearchParams();
  if (gameFilters.mode.value) params.set("mode", gameFilters.mode.value);
  if (gameFilters.end.value) params.set("end", gameFilters.end.value);
  if (gameFilters.uuid.value.trim()) params.set("uuid", gameFilters.uuid.value.trim().toLowerCase());
  if (gameFilters.useRange.checked) {
    params.set("from", fromInput.value);
    params.set("to", toInput.value);
  }
  return params.toString();
}

function deviceSummary(device: Game["device"]): string {
  if (!device) return "–";
  if (typeof device === "string") return device;
  const browser = [device.browserName, String(device.browserVersion ?? "").split(".")[0]].filter(Boolean).join(" ");
  return [browser, device.os, device.device, device.screenSize].filter(Boolean).join(" · ") || "–";
}

/** A player ID, shortened, as a button that filters the games to that player. */
function playerButton(uuid: string): HTMLButtonElement {
  return h(
    "button",
    {
      type: "button",
      class: "player-id",
      title: `Show ${uuid}'s games`,
      onclick: () => {
        gameFilters.uuid.value = uuid;
        gameFilters.mode.value = "";
        gameFilters.end.value = "";
        gamesPage = 1;
        if (activeTab !== "games") stale.add("games");
        selectTab("games");
        if (!stale.has("games")) void loadGames();
      },
    },
    uuid.slice(0, 8),
  );
}

function answerLog(game: Game): Node {
  if (!game.answers?.length) return document.createTextNode("–");
  const list = h("ol", { class: "answer-log" });
  for (const entry of game.answers) {
    const info = partInfo[entry.partId];
    const right = entry.choice !== null && entry.choice === info?.name;
    list.append(
      h(
        "li",
        { class: right ? "right" : "wrong" },
        h("span", { class: "mark", "aria-hidden": "true" }, entry.choice === null ? "⏱" : right ? "✓" : "✗"),
        h("span", { class: "sr-only" }, entry.choice === null ? "Timed out:" : right ? "Right:" : "Wrong:"),
        ` ${info?.name ?? entry.partId}`,
        entry.choice !== null && !right ? h("span", { class: "picked" }, ` (picked ${entry.choice})`) : null,
        h("span", { class: "ms" }, ` ${seconds(entry.ms)}`),
      ),
    );
  }
  return h("details", {}, h("summary", {}, `${game.answers.length} answer${game.answers.length === 1 ? "" : "s"}`), list);
}

async function rename(game: Game, hide: boolean) {
  let name = "";
  if (hide) {
    if (!confirm(`Hide "${game.name}"? The scoreboard will show "Mystery Nerd", and the player can't set it again.`)) return;
  } else {
    const entered = prompt("New scoreboard name:", game.name ?? "");
    if (entered === null || !entered.trim()) return;
    name = entered;
  }
  const response = await fetch(`/api/admin/games/${game.id}/name`, {
    method: "PATCH",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (response.status === 401) unauthorized();
  if (!response.ok) return alert("The name couldn't be changed.");
  void loadGames();
}

function nameCell(game: Game): Node {
  const label = game.name === "" ? h("em", {}, "Hidden") : game.name ? h("span", {}, game.name) : h("span", { class: "muted" }, "–");
  const tools = h(
    "span",
    { class: "row-tools" },
    h("button", { type: "button", onclick: () => rename(game, false) }, game.name ? "Rename" : "Name"),
    game.name ? h("button", { type: "button", onclick: () => rename(game, true) }, "Hide") : null,
  );
  return h("div", { class: "name-cell" }, label, game.mode === "v" ? tools : null);
}

async function loadGames() {
  const table = $<HTMLTableElement>("#games-table");
  $("#panel-games").setAttribute("aria-busy", "true");
  try {
    const query = gamesQuery();
    const data = await api<{ page: number; pageSize: number; total: number; games: Game[] }>(`/api/admin/games?page=${gamesPage}&${query}`);
    const showIps = gameFilters.showIps.checked;
    fillTable(
      table,
      ["Ended (Central)", "Player", "Mode", ["Correct", "num"], ["Score", "num"], ["Seconds", "num"], "Name", "Ended by", "Losing part", "IP", "Device", "Answers"],
      data.games.map((game) => [
        [when(game.endedAt), "nowrap"],
        playerButton(game.uuid),
        game.mode === "v" ? "Veteran" : "Rookie",
        [`${game.correct} / ${game.totalParts}`, "num nowrap"],
        [count(game.score), "num"],
        [game.seconds === null ? "–" : count(game.seconds), "num"],
        nameCell(game),
        END_LABELS[game.endType] ?? game.endType,
        [game.losingPart ?? "–", "small"],
        [showIps ? (game.ip ?? "–") : game.ip ? "••••" : "–", "nowrap"],
        [`${deviceSummary(game.device)}${game.connection ? ` · ${game.connection}` : ""}`, "small"],
        answerLog(game),
      ]),
      "No games match these filters.",
    );
    renderPager($('[data-pager="games"]'), data.page, data.pageSize, data.total, (page) => {
      gamesPage = page;
      void loadGames();
    });
  } catch (error) {
    if (error instanceof ApiError && error.code === "bad_filter") {
      table.replaceChildren(h("caption", { class: "error", role: "alert" }, "That player ID isn't valid."));
    } else showError(table, error);
  } finally {
    $("#panel-games").removeAttribute("aria-busy");
  }
}

gamesForm.addEventListener("change", (event) => {
  if ((event.target as HTMLInputElement).name === "uuid") return; // filtered on Enter or blur below
  gamesPage = 1;
  void loadGames();
});
gameFilters.uuid.addEventListener("change", () => {
  gamesPage = 1;
  void loadGames();
});
gamesForm.addEventListener("submit", (event) => event.preventDefault());

$("#games-csv").addEventListener("click", async () => {
  const response = await fetch(`/api/admin/games.csv?${gamesQuery()}`, { headers: auth });
  if (response.status === 401) unauthorized();
  if (!response.ok) return alert("The CSV couldn't be created.");
  const url = URL.createObjectURL(await response.blob());
  const name = /filename="?([^";]+)"?/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "games.csv";
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
});

// ---- Players -----------------------------------------------------------------------

type Player = { uuid: string; names: string | null; gamesPlayed: number; replays: number; firstSeen: string; lastGame: string | null; bestScore: number | null };
let playersPage = 1;
const playerSearch = $<HTMLFormElement>("#player-search");

async function loadPlayers() {
  $("#panel-players").setAttribute("aria-busy", "true");
  try {
    const q = encodeURIComponent($<HTMLInputElement>('[name="q"]', playerSearch).value.trim());
    const data = await api<{ page: number; pageSize: number; total: number; players: Player[] }>(`/api/admin/players?page=${playersPage}&q=${q}`);
    fillTable(
      $("#players-table"),
      ["Player", "Names", ["Games", "num"], ["Replays", "num"], "First seen (Central)", "Last game (Central)", ["Best Veteran score", "num"]],
      data.players.map((player) => [
        playerButton(player.uuid),
        player.names ?? h("span", { class: "muted" }, "–"),
        [count(player.gamesPlayed), "num"],
        [count(player.replays), "num"],
        [when(player.firstSeen), "nowrap"],
        [when(player.lastGame), "nowrap"],
        [player.bestScore === null ? "–" : count(player.bestScore), "num"],
      ]),
      "No players match.",
    );
    renderPager($('[data-pager="players"]'), data.page, data.pageSize, data.total, (page) => {
      playersPage = page;
      void loadPlayers();
    });
  } catch (error) {
    showError($("#players-table"), error);
  } finally {
    $("#panel-players").removeAttribute("aria-busy");
  }
}

playerSearch.addEventListener("submit", (event) => {
  event.preventDefault();
  playersPage = 1;
  void loadPlayers();
});

// ---- Paging ------------------------------------------------------------------------

function renderPager(nav: HTMLElement, page: number, pageSize: number, total: number, go: (page: number) => void) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  nav.replaceChildren(
    h("button", { type: "button", disabled: page <= 1, onclick: () => go(page - 1) }, "Previous"),
    h("span", {}, `Page ${page} of ${count(pages)} · ${count(total)} total`),
    h("button", { type: "button", disabled: page >= pages, onclick: () => go(page + 1) }, "Next"),
  );
}

// ---- Start ---------------------------------------------------------------------------

const fromHash = location.hash.slice(1) as TabId;
selectTab(fromHash in loaders ? fromHash : "overview");
// The tab shows how many submissions are waiting for review, whichever tab is open.
if (stale.has("submissions")) void refreshSubmissionCount(auth);
