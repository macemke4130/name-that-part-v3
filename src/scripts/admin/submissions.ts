// The dashboard's Submissions tab: parts sent in from /submit. Photos are
// fetched with the admin token and shown as blob URLs (they're never public).
// Submitted text is always set with textContent.

import { ApiError, getJSON } from "../api.ts";

type Submission = {
  id: number;
  status: "pending" | "approved";
  answers: string[];
  email: string | null;
  uuid: string | null;
  createdAt: string;
  reviewedAt: string | null;
  bytes: number;
  partId: string;
  existingPart: boolean;
};

const API = "/api/admin/submissions";
type Auth = Record<string, string>;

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

const list = document.querySelector<HTMLElement>("#submissions-list")!;
const statusEl = document.querySelector<HTMLElement>("#submissions-status")!;
const countEl = document.querySelector<HTMLElement>("#submissions-count")!;
const when = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });

let auth: Auth = {};
let onUnauthorized: () => void = () => {};
/** Blob URLs of the photos on screen, released when the list is redrawn. */
let photoUrls: string[] = [];

function showCount(submissions: Submission[]) {
  const pending = submissions.filter((s) => s.status === "pending").length;
  countEl.textContent = pending ? `(${pending})` : "";
  countEl.setAttribute("aria-label", pending ? `${pending} waiting for review` : "");
}

export async function refreshSubmissionCount(headers: Auth) {
  try {
    showCount((await getJSON<{ submissions: Submission[] }>(API, headers)).submissions);
  } catch {
    // The count is a nicety: the tab itself reports errors when opened.
  }
}

async function request(method: "POST" | "DELETE", path: string) {
  const response = await fetch(`${API}${path}`, { method, headers: auth });
  if (response.status === 401) onUnauthorized();
  if (!response.ok && response.status !== 404) throw new Error(String(response.status));
}

function photo(submission: Submission, n: 1 | 2): HTMLElement {
  const name = `submission-${submission.id}-${n}.jpg`;
  const img = h("img", { alt: `${submission.answers[0]}, photo ${n}`, width: 400, height: 300 });
  const link = h("a", { class: "photo-download", download: name, title: `Download ${name}` }, img);
  fetch(`${API}/${submission.id}/photo/${n}`, { headers: auth })
    .then((response) => (response.ok ? response.blob() : Promise.reject(new Error(String(response.status)))))
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      photoUrls.push(url);
      img.src = url;
      link.href = url;
    })
    .catch(() => img.replaceWith(h("span", { class: "photo-missing" }, "Couldn't load")));
  return link;
}

async function act(button: HTMLButtonElement, method: "POST" | "DELETE", path: string, done: string) {
  button.disabled = true;
  try {
    await request(method, path);
    statusEl.textContent = done;
    await loadSubmissions(auth, onUnauthorized);
  } catch (error) {
    console.error(error);
    statusEl.textContent = "That didn't work. Try again in a moment.";
    button.disabled = false;
  }
}

/** Downloads both photos with names the parts editor will list as unused photos. */
function downloadPhotos(card: HTMLElement) {
  for (const link of card.querySelectorAll<HTMLAnchorElement>("a.photo-download[href]")) link.click();
}

function card(submission: Submission): HTMLElement {
  const [correct, ...wrong] = submission.answers;
  const pending = submission.status === "pending";
  const element = h(
    "article",
    { class: `submission-card${pending ? "" : " approved"}` },
    h("div", { class: "card-photos" }, photo(submission, 1), photo(submission, 2)),
    h(
      "ol",
      { class: "answers" },
      h("li", { class: "correct" }, h("span", { class: "sr-only" }, "Correct answer: "), correct),
      ...wrong.map((answer) => h("li", { class: answer ? "" : "random" }, answer || "Random wrong answer")),
    ),
    submission.existingPart ? h("p", { class: "error small" }, `A part with the id "${submission.partId}" is already in the game.`) : null,
    h(
      "p",
      { class: "muted small" },
      `#${submission.id} · sent ${when.format(new Date(submission.createdAt))}`,
      submission.reviewedAt ? ` · approved ${when.format(new Date(submission.reviewedAt))}` : "",
      ` · ${Math.round(submission.bytes / 1024)} KB`,
    ),
    submission.email ? h("p", { class: "small" }, "Email: ", h("a", { href: `mailto:${submission.email}` }, submission.email)) : null,
  );
  const actions = h("div", { class: "card-actions" });
  if (pending) {
    actions.append(
      h("button", { type: "button", onclick: (e: Event) => act(e.currentTarget as HTMLButtonElement, "POST", `/${submission.id}/approve`, `Approved #${submission.id}.`) }, "Approve"),
      h(
        "button",
        {
          type: "button",
          class: "danger",
          onclick: (e: Event) => {
            if (confirm(`Reject "${correct}"? Its photos are deleted.`)) void act(e.currentTarget as HTMLButtonElement, "DELETE", `/${submission.id}`, `Rejected #${submission.id}.`);
          },
        },
        "Reject",
      ),
    );
  } else {
    actions.append(
      h("button", { type: "button", onclick: () => downloadPhotos(element) }, "Download photos"),
      h(
        "button",
        {
          type: "button",
          onclick: (e: Event) => {
            if (confirm(`Delete submission #${submission.id}? Do this once "${correct}" is in the game: its photos are deleted.`)) {
              void act(e.currentTarget as HTMLButtonElement, "DELETE", `/${submission.id}`, `Deleted #${submission.id}.`);
            }
          },
        },
        "Delete (part added)",
      ),
    );
  }
  element.append(actions);
  return element;
}

export async function loadSubmissions(headers: Auth, unauthorized: () => void) {
  auth = headers;
  onUnauthorized = unauthorized;
  const panel = document.querySelector<HTMLElement>("#panel-submissions")!;
  panel.setAttribute("aria-busy", "true");
  try {
    const { submissions } = await getJSON<{ submissions: Submission[] }>(API, auth);
    for (const url of photoUrls) URL.revokeObjectURL(url);
    photoUrls = [];
    showCount(submissions);
    const pending = submissions.filter((s) => s.status === "pending");
    const approved = submissions.filter((s) => s.status === "approved");
    list.replaceChildren(
      h("h3", {}, `Waiting for review (${pending.length})`),
      pending.length ? h("div", { class: "part-grid" }, ...pending.map(card)) : h("p", { class: "note" }, "Nothing to review."),
      h("h3", {}, `Approved, not in the game yet (${approved.length})`),
      approved.length ? h("div", { class: "part-grid" }, ...approved.map(card)) : h("p", { class: "note" }, "None."),
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return onUnauthorized();
    console.error(error);
    list.replaceChildren(h("p", { class: "error", role: "alert" }, "Submissions couldn't be loaded. Has db/003-submissions.sql been run?"));
  } finally {
    panel.removeAttribute("aria-busy");
  }
}
