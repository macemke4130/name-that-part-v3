// Renders scoreboard rows into a <tbody>. Shared by the scoreboard page and
// the play page's game-over screen. Text only (no innerHTML), so player names
// can never inject markup.

import type { ScoreboardRow } from "../../shared/types.ts";

const dateFormat = new Intl.DateTimeFormat(undefined, { month: "long", day: "numeric", year: "numeric" });

export function renderScoreboard(tbody: HTMLTableSectionElement, rows: readonly ScoreboardRow[], highlightId?: number) {
  const fragment = document.createDocumentFragment();

  for (const row of rows) {
    const tr = document.createElement("tr");
    tr.id = `scoreboard-${row.id}`;
    if (row.id === highlightId) tr.classList.add("mine");

    const cells: [string, string][] = [
      ["rank", String(row.rank)],
      ["player-name", row.name ?? ""], // empty → CSS shows "Mystery Nerd"
      ["score", row.score.toLocaleString()],
      ["parts", `${row.correct} out of ${row.total}`],
      ["date", dateFormat.format(new Date(row.endedAt))],
    ];
    for (const [className, text] of cells) {
      const td = document.createElement("td");
      td.className = className;
      td.textContent = text;
      tr.append(td);
    }
    fragment.append(tr);
  }

  tbody.replaceChildren(fragment);
}
