// The parts editor page (/admin/parts). Talks to /api/admin/quiz-editor, which
// only exists locally. Text is always set with textContent.

import { ApiError, getJSON } from "../api.ts";

type Part = { id: string; images: string[]; answers: string[]; easy?: boolean; pinnedId: boolean };
type Photo = { name: string; width: number | null; height: number | null; usedBy: string[] };
type Problem = { photo?: string; part?: string; message: string };
type State = { version: string; parts: Part[]; photos: Photo[]; problems: Problem[] };
type Filter = "all" | "blank" | "fewer" | "full" | "problems";

// ---- Auth ----------------------------------------------------------------------

const token = sessionStorage.getItem("adminToken");
if (!token) {
  location.replace("/admin/login?unauthorized=1");
  await new Promise(() => {});
}
const auth = { Authorization: `Bearer ${token}` };
const unauthorized = () => {
  sessionStorage.removeItem("adminToken");
  location.href = "/admin/login?unauthorized=1";
};

const API = "/api/admin/quiz-editor";

async function send(method: "POST" | "PATCH", path: string, body: unknown): Promise<State> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, { method, headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    // In dev the API server restarts as soon as quiz.json changes, which can cut
    // off the reply to a save that worked. Look again once it's back.
    const before = state.version;
    for (let attempt = 0; attempt < 10; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const fresh = await getJSON<State>(API, auth).catch(() => null);
      if (fresh) {
        if (fresh.version !== before) return fresh;
        break;
      }
    }
    throw new Error("The API server didn't answer, and quiz.json wasn't changed. Try again.");
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) unauthorized();
  if (!response.ok) throw new Error(data.message ?? "The change couldn't be saved.");
  return data as State;
}

// ---- Elements and helpers ------------------------------------------------------

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") element.className = String(value);
    else if (key.startsWith("on") && typeof value === "function") element.addEventListener(key.slice(2), value as EventListener);
    else if (key in element) (element as unknown as Record<string, unknown>)[key] = value;
    else element.setAttribute(key, String(value));
  }
  for (const child of children) if (child) element.append(child);
  return element;
}

const statusEl = $("#status");
const dialog = $<HTMLDialogElement>("#part-dialog");
const form = $<HTMLFormElement>("#part-form");
const field = (i: number) => form.elements.namedItem(`answer${i}`) as HTMLInputElement;
const selectionBar = $("#selection-bar");

let state: State;
/** Checked filters; results are combined (a part shows if it matches any of them). "all" is never mixed with the others. */
let filters = new Set<Filter>(["all"]);
/** Up to two unused photos picked for a new part, in the order picked. */
let selected: string[] = [];

// ---- Photo previews: fetched with the admin token, shown as blob URLs ------------

const previewUrls = new Map<string, Promise<string>>();
let active = 0;
const waiting: (() => void)[] = [];
const slot = async () => {
  if (active >= 6) await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
};
const release = () => {
  active--;
  waiting.shift()?.();
};

function previewUrl(name: string): Promise<string> {
  let url = previewUrls.get(name);
  if (!url) {
    url = (async () => {
      await slot();
      try {
        const response = await fetch(`${API}/photo/${encodeURIComponent(name)}`, { headers: auth });
        if (!response.ok) throw new Error(String(response.status));
        return URL.createObjectURL(await response.blob());
      } finally {
        release();
      }
    })();
    previewUrls.set(name, url);
  }
  return url;
}

/** Loads previews only when they scroll near the screen. */
const lazy = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const img = entry.target as HTMLImageElement;
      lazy.unobserve(img);
      const name = img.dataset.photo!;
      previewUrl(name).then(
        (url) => {
          loaded.set(name, url);
          img.src = url;
        },
        () => img.replaceWith(h("span", { class: "photo-missing" }, "Couldn't load")),
      );
    }
  },
  { rootMargin: "400px" },
);

/** A transparent pixel until the preview arrives, so the box keeps its size and the alt text stays hidden. */
const PLACEHOLDER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/** Previews already fetched: a re-drawn image shows at once instead of blinking through the placeholder. */
const loaded = new Map<string, string>();

function photoImg(name: string, label: string): HTMLImageElement {
  const url = loaded.get(name);
  const img = h("img", { alt: label, width: 400, height: 300, src: url ?? PLACEHOLDER });
  img.dataset.photo = name;
  if (!url) lazy.observe(img);
  return img;
}

// ---- Rendering -------------------------------------------------------------------

const problemsFor = (part: Part) => state.problems.filter((p) => p.part === part.id || (p.photo && part.images.includes(p.photo)));
const unused = () => state.photos.filter((photo) => photo.usedBy.length === 0);
const hasBlank = (part: Part) => part.answers.some((answer) => answer === "");
const filesWithProblems = () => state.problems.filter((p) => p.photo && !state.photos.some((photo) => photo.name === p.photo));

function counts() {
  const partProblems = state.parts.filter((part) => problemsFor(part).length).length;
  const photoProblems = unused().filter((photo) => state.problems.some((p) => p.photo === photo.name)).length;
  return {
    all: state.parts.length + unused().length,
    blank: unused().length,
    fewer: state.parts.filter(hasBlank).length,
    full: state.parts.filter((part) => !hasBlank(part)).length,
    problems: partProblems + photoProblems + filesWithProblems().length,
  };
}

function partCard(part: Part): HTMLElement {
  const problems = problemsFor(part);
  const answers = h(
    "ol",
    { class: "answers" },
    ...part.answers.map((answer, i) =>
      h(
        "li",
        { class: i === 0 ? "correct" : answer ? "" : "random" },
        i === 0 ? h("span", { class: "sr-only" }, "Correct answer: ") : null,
        answer || "Random wrong answer",
      ),
    ),
  );
  return h(
    "article",
    { class: `part-card${problems.length ? " has-problem" : ""}` },
    h("div", { class: "card-photos" }, ...part.images.map((name, i) => photoImg(name, `${part.answers[0]}, photo ${i + 1}`))),
    answers,
    h("p", { class: "muted small" }, `id: ${part.id}${part.pinnedId ? " (kept from an earlier name)" : ""}`),
    ...problems.map((p) => h("p", { class: "error small" }, p.message)),
    h(
      "div",
      { class: "card-actions" },
      h("button", { type: "button", onclick: () => openEdit(part) }, "Edit wrong answers"),
      h(
        "label",
        { class: "easy-toggle", title: "Easy parts come first for players who have never finished a game." },
        h("input", { type: "checkbox", checked: part.easy === true, onchange: (event: Event) => setEasy(part, event.target as HTMLInputElement) }),
        " Easy part",
      ),
    ),
  );
}

/** Shows which photos are picked, in place: picking a photo doesn't redraw the page. */
function markPicked(button: HTMLButtonElement) {
  const name = button.dataset.name!;
  const order = selected.indexOf(name);
  button.setAttribute("aria-pressed", String(order !== -1));
  button.setAttribute("aria-label", `${name}${order !== -1 ? `, picked ${order + 1} of 2` : ""}`);
  button.querySelector(".pick-badge")?.remove();
  if (order !== -1) button.append(h("span", { class: "pick-badge", "aria-hidden": "true" }, String(order + 1)));
}

function photoTile(photo: Photo): HTMLElement {
  const problems = state.problems.filter((p) => p.photo === photo.name);
  const tile = h(
    "div",
    { class: `photo-tile${problems.length ? " has-problem" : ""}` },
    h(
      "button",
      {
        type: "button",
        class: "photo-pick",
        "data-name": photo.name,
        onclick: () => toggle(photo.name),
      },
      photoImg(photo.name, ""),
    ),
    h("span", { class: "photo-name small", title: photo.name }, photo.name.replace(/\.jpg$/, "")),
    h("span", { class: "muted small" }, photo.width ? `${photo.width} × ${photo.height}` : ""),
    ...problems.map((p) => h("span", { class: "error small" }, p.message)),
  );
  markPicked(tile.querySelector<HTMLButtonElement>(".photo-pick")!);
  return tile;
}

function render() {
  const c = counts();
  for (const [key, value] of Object.entries(c)) $(`[data-count="${key}"]`).textContent = `(${value})`;
  $("#summary").textContent = `Version ${state.version} · ${state.parts.length} parts · ${state.photos.length} photos, ${unused().length} unused`;

  const on = (f: Filter) => filters.has("all") || filters.has(f);
  const parts = state.parts.filter(
    (part) =>
      filters.has("all") ||
      (on("fewer") && hasBlank(part)) ||
      (on("full") && !hasBlank(part)) ||
      (on("problems") && problemsFor(part).length > 0),
  );
  const photos = unused().filter((photo) => on("blank") || (on("problems") && state.problems.some((p) => p.photo === photo.name)));
  const files = on("problems") ? filesWithProblems() : [];

  $("#parts-section").hidden = parts.length === 0;
  $("#part-list").replaceChildren(...parts.map(partCard));
  $("#photos-section").hidden = photos.length === 0;
  $("#photo-list").replaceChildren(...photos.map(photoTile));
  $("#files-section").hidden = files.length === 0;
  $("#file-list").replaceChildren(...files.map((p) => h("li", {}, h("code", {}, p.photo!), ` ${p.message}`)));
  if (!parts.length && !photos.length && !files.length) {
    $("#part-list").replaceChildren(h("p", { class: "note" }, filters.size === 1 && filters.has("problems") ? "No problems found." : "Nothing here."));
    $("#parts-section").hidden = false;
  }
  renderSelection();
}

function renderSelection() {
  selectionBar.hidden = selected.length === 0;
  $("#selection-text").textContent = selected.length === 1 ? "1 photo picked. Pick one more." : `2 photos picked: ${selected.join(" and ")}`;
  $<HTMLButtonElement>("#make-part").disabled = selected.length !== 2;
}

function toggle(name: string) {
  if (selected.includes(name)) selected = selected.filter((n) => n !== name);
  else selected = [...selected, name].slice(-2); // a third pick replaces the first
  for (const button of document.querySelectorAll<HTMLButtonElement>(".photo-pick")) markPicked(button);
  renderSelection();
}

// ---- Making and editing parts ------------------------------------------------------

/** null: making a new part from `selected`; otherwise the part being edited. */
let editing: Part | null = null;

function openDialog(title: string, images: string[], answers: string[], lockCorrect: boolean) {
  $("#part-dialog-title").textContent = title;
  $("#part-dialog-photos").replaceChildren(...images.map((name, i) => photoImg(name, `Photo ${i + 1}`)));
  answers.forEach((answer, i) => (field(i).value = answer));
  field(0).readOnly = lockCorrect;
  $("#correct-note").textContent = lockCorrect
    ? "The correct answer names the part and can't be changed here."
    : "It names the part, and can't be changed in this tool after saving.";
  $("#part-dialog-error").textContent = "";
  dialog.showModal();
  (lockCorrect ? field(1) : field(0)).focus();
}

function openEdit(part: Part) {
  editing = part;
  openDialog("Edit wrong answers", part.images, part.answers, true);
}

$("#make-part").addEventListener("click", () => {
  if (selected.length !== 2) return;
  editing = null;
  openDialog("Make a part", selected, ["", "", "", ""], false);
});
$("#clear-selection").addEventListener("click", () => {
  selected = [];
  render();
});
$("#part-cancel").addEventListener("click", () => dialog.close());

// In dev, Astro reloads this page whenever quiz.json changes: before or just
// after a save's reply arrives. So a save is noted in sessionStorage first, and
// its result kept there for a few seconds, for the reloaded page to show.
const PENDING_KEY = "partsEditorPendingSave";
const STATUS_KEY = "partsEditorStatus";
const savedMessage = (version: string) => `Saved to data/quiz.json. Version is now ${version}. Commit and deploy to put it in the game.`;
function showStatus(message: string) {
  statusEl.textContent = message;
  sessionStorage.setItem(STATUS_KEY, JSON.stringify({ message, at: Date.now() }));
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const answers = [0, 1, 2, 3].map((i) => field(i).value.replace(/\s+/g, " ").trim());
  const save = $<HTMLButtonElement>("#part-save");
  save.disabled = true;
  const before = state.version;
  sessionStorage.setItem(PENDING_KEY, before);
  try {
    state = editing
      ? await send("PATCH", `/parts/${encodeURIComponent(editing.id)}`, { answers })
      : await send("POST", "/parts", { images: selected, answers });
    if (!editing) selected = [];
    dialog.close();
    render();
    showStatus(state.version === before ? "Nothing changed." : savedMessage(state.version));
  } catch (error) {
    $("#part-dialog-error").textContent = (error as Error).message;
  } finally {
    sessionStorage.removeItem(PENDING_KEY);
    save.disabled = false;
  }
});

async function setEasy(part: Part, box: HTMLInputElement) {
  const easy = box.checked;
  box.disabled = true;
  sessionStorage.setItem(PENDING_KEY, state.version);
  try {
    state = await send("PATCH", `/parts/${encodeURIComponent(part.id)}`, { easy });
    render();
    showStatus(`${part.answers[0]} is ${easy ? "now" : "no longer"} an easy part. ${savedMessage(state.version)}`);
  } catch (error) {
    box.checked = !easy;
    box.disabled = false;
    showStatus((error as Error).message);
  } finally {
    sessionStorage.removeItem(PENDING_KEY);
  }
}

// ---- Filters and start --------------------------------------------------------------

const filterInputs = [...document.querySelectorAll<HTMLInputElement>('input[name="filter"]')];
for (const input of filterInputs) {
  input.addEventListener("change", () => {
    const value = input.value as Filter;
    if (value === "all" || !filterInputs.some((i) => i.checked)) {
      // "All" clears the others, and clearing everything falls back to "All".
      for (const i of filterInputs) i.checked = i.value === "all";
    } else {
      filterInputs.find((i) => i.value === "all")!.checked = false;
    }
    filters = new Set(filterInputs.filter((i) => i.checked).map((i) => i.value as Filter));
    render();
  });
}
// Browsers can restore checkbox state on reload: start from what is checked.
if (!filterInputs.some((i) => i.checked)) filterInputs.find((i) => i.value === "all")!.checked = true;
if (filterInputs.find((i) => i.value === "all")!.checked) for (const i of filterInputs) i.checked = i.value === "all";
filters = new Set(filterInputs.filter((i) => i.checked).map((i) => i.value as Filter));

/** After a save, the API server is often still restarting when the page reloads: keep trying for a few seconds. */
async function loadState(): Promise<State> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await getJSON<State>(API, auth);
    } catch (error) {
      const restarting = !(error instanceof ApiError) || error.status >= 500; // no answer, or the dev proxy's 502/500
      if (!restarting || attempt >= 10) throw error;
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
  }
}

try {
  state = await loadState();
  $("#editor").hidden = false;
  render();
  // Reloaded by the dev server during or just after a save?
  const pendingFrom = sessionStorage.getItem(PENDING_KEY);
  const recent = JSON.parse(sessionStorage.getItem(STATUS_KEY) ?? "null") as { message: string; at: number } | null;
  if (pendingFrom !== null) {
    sessionStorage.removeItem(PENDING_KEY);
    showStatus(state.version !== pendingFrom ? savedMessage(state.version) : "The last save didn't finish. Please try again.");
  } else if (recent && Date.now() - recent.at < 10_000) {
    statusEl.textContent = recent.message;
  }
} catch (error) {
  if (error instanceof ApiError && error.status === 401) unauthorized();
  else if (error instanceof ApiError && error.code === "local_only") $("#local-only").hidden = false;
  else {
    console.error(error);
    $("#load-error").hidden = false;
    $("#load-error").textContent = "The parts couldn't be loaded. Is the API server running (npm run dev)?";
  }
}
