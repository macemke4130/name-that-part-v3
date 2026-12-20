# Name That Part

...is a game for bicycle nerds.

https://www.namethatpart.com

This is version 3. Version 1 was built while I was learning React and GraphQL; version 2 was a from-scratch rewrite in vanilla TypeScript with a REST API, JSON and MySQL. Version 3 keeps v2's game and design, and rebuilds it on Astro and a TypeScript Express server so scores are calculated on the server and pages load faster.

## How it fits together

| Folder | What's there |
|---|---|
| `src/` | The Astro site. Builds to static files in `dist/`. |
| `server/` | Express (TypeScript, run directly by Node 24). Serves `dist/` with compression and handles every `/api` call. |
| `shared/` | Types and game rules imported by both the browser and the server, so they always agree on scoring. |
| `data/quiz.json` | Every part. `answers[0]` is the correct answer; `""` is filled with a random wrong answer. |
| `src/assets/parts/` | Part photos. The build converts them to AVIF with content-hashed names. |
| `db/` | `schema-v2.sql` (the v2 tables), `001-v3.sql` (the v3 migration) and `002-analytics.sql` (the analytics table, full-length player IDs). |

### A game, in requests

1. **Page load.** The home page (`index.html`) is the game. It already contains every part and its optimized image URLs, baked in at build time. No API call.
2. **`POST /api/game/start`.** Sent once part 1's images are decoded. The server starts its clock and returns a signed token. No database call.
3. **Playing.** Answers are checked instantly in the browser and logged with how long each took.
4. **`POST /api/game/finish`.** The server checks the token, replays the answer log with the shared rules, calculates the score itself, checks the claimed times against the real time that passed, and saves the game in one transaction. The response includes the scoreboard.
5. **`POST /api/game/name`.** Only for a game that made the scoreboard, using a short-lived token that can name only that row, once.

The browser's own total is only ever a preview; the scoreboard shows the server's number.

### Modes

The game starts as soon as the home page loads. First-time visitors play Veteran (the timer and the scoreboard); Rookie (no timer, no scoreboard) is one switch away, and the mode last played is remembered. The mode switch in the header starts a new game in the other mode right away, even mid-game (a mode is signed into the game token, so it can't change during a game). A returning Veteran player goes straight into the countdown. A Veteran loss shows a short "Game over" banner with a progress bar, saves the game in the background, and starts a new Veteran game when the bar fills. The bar is that game's countdown: its photos preload behind the banner, and when the bar fills `/start` is sent with `countdown: false`, so part 1 shows with no 3, 2, 1. The token records the countdown (`cd`), and scoring subtracts only that. If the score made the scoreboard, the results screen opens instead, so the player can enter a name. After two timeout losses in a row (the player has probably walked away), the banner shows a Play again button instead of starting another game. A win always shows the results screen. `/play` redirects to `/`, and site news lives at `/news`.

### Analytics

Every event is a row in the `analytics` table, written in the background so it never slows a request:

| Event | Recorded by | Extras |
|---|---|---|
| `page_view` | the browser, on every page except the admin pages (`POST /api/analytics`) | path, the referring site's domain, device, connection |
| `game_start` | the server, in `/api/game/start` | `data.start`: `page_load`, `play_again`, `mode_switch`, `auto_restart` or `retry` |
| `game_finish` | the server, in `/api/game/finish` | end type, score, IP, device, connection |
| `double_timeout` | the browser, when the Play again button appears after two Veteran timeouts | |

Requests from bots (crawlers, link previewers, headless browsers) aren't recorded. A visitor is the ID in `localStorage` (`uuid`), created on the first page view: a full UUID for new visitors, the old 8 characters for existing ones. Answer speed for each part comes from the answer logs in `stats.answers` (finished games only). Old rows are deleted by hand, e.g. `DELETE FROM analytics WHERE created_at < '2025-01-01'`.

The admin dashboard (`/admin/dashboard`) shows visitors, page views and game events by day, week or month (Central time, weeks start Monday), answer speed for each part in each mode, every game (filters, answer logs, CSV, renaming or hiding a scoreboard name) and every player.

## Development

```sh
cp .env.example .env    # fill in the database and JWT_SECRET
npm install
npm run dev             # Astro on :4321 (open this), Express API on :3002
```

| Command | Does |
|---|---|
| `npm run dev` | Astro dev server plus the API, with `/api` forwarded to Express |
| `npm run build` | Builds the site to `dist/` |
| `npm start` | Runs Express, serving `dist/` and the API (what Heroku runs) |
| `npm run preview` | Build, then start, to try the production setup locally |
| `npm test` | Scoring tests |
| `npm run check` | Type-checks the site and the server |
| `npm run hash-password -- 'pw' email` | Prints the SQL to set a hashed admin password |

## Adding parts

1. Put the two photos in `src/assets/parts/`.
2. Add an entry to `data/quiz.json` with a new, permanent `id` (it's stored with every game, so never change it), and update `version`.
3. Build and deploy. A page cached from before the deploy is told to reload when it starts a game.

## Deploying v3 (first time)

1. Back up the database, then run `db/001-v3.sql`. It merges duplicate user rows, adds the new columns and indexes, and widens the admin password column.
2. Set an admin password: `npm run hash-password -- 'your-password' your@email`, then run the `UPDATE` it prints. Plain-text passwords no longer log in.
3. Back up the database, then run `db/002-analytics.sql`. It creates the `analytics` table and widens the player ID columns to 36 characters. The server warns at startup if either migration is missing.
4. On Heroku, set `NODE_ENV=production` and `JWT_SECRET`. Heroku runs `npm run build` on deploy and `npm start` from the `Procfile`.

This project is funded and maintained completely by myself in my free time, so if you play and enjoy it, please share with your friends.
