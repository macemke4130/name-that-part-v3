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
| `db/` | `schema-v2.sql` (the v2 tables), `001-v3.sql` (the v3 migration), `002-analytics.sql` (the analytics table, full-length player IDs) and `003-submissions.sql` (parts sent in from `/submit`). |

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
| `part_submitted` | the server, in `POST /api/submissions` | |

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

1. Put the photos in `src/assets/parts/` (`.jpg`). Any size works: the build resizes and center-crops every part photo to 800 × 600. Photos smaller than that look soft.
2. Run `npm run dev`, log in, and open the parts editor (`/admin/parts`, linked from the dashboard). Pick two unused photos, choose **Make a part**, and type the correct answer plus up to 3 wrong ones (blank ones are filled with a random wrong answer from another part). Saving writes `data/quiz.json` and sets `version` to today's date (Central time), with a count for later saves the same day: `12/26/2026`, `12/26/2026-2`… The News page shows only the date.
3. Commit `data/quiz.json` and deploy. A page cached from before the deploy is told to reload when it starts a game.

The editor only works locally: `quiz.json` is read at build time, and files written on Heroku don't survive a restart. It can change a part's wrong answers but not its correct answer, and it doesn't delete parts. The "Easy part" checkbox on a card marks a part `"easy": true`: players who have never finished a game see the easy parts first. Its filters show parts with blank answers, parts with all 4 answers, unused photos, and problems (a photo the build would ignore or that's too small); check several to combine them. You can still edit `quiz.json` by hand: each entry needs `images` (2 file names) and `answers` (4, the first one correct).

Each part's id comes from its correct answer: "Shimano Road Shroud Bolt" becomes `shimano-road-shroud-bolt` (`shared/quiz.ts`). The id is saved with every game, so renaming a part's correct answer would change it. To rename one, keep the old id by adding it to the entry: `"id": "the-old-id"`. A missing photo, a repeated answer, a wrong number of answers or two parts with the same id stops the build (and `npm test`).

### Parts sent in by players

Anyone can send in a part from `/submit` ("Submit a part" in the menu): two photos, the correct answer, up to 3 wrong answers and an optional email. The browser redraws each photo as a JPEG of at most 1600 px, which removes the camera's metadata (including where it was taken); the server refuses photos that still have metadata, are under 800 × 600 or over 1 MB, and takes at most 10 submissions an hour from one IP and 100 waiting at once.

Submissions wait in the `submissions` table, photos included, and are only visible in the dashboard's **Submissions** tab. To add one to the game:

1. **Approve** it in the dashboard (production). **Reject** deletes it and its photos.
2. **Download photos** saves them as `submission-<id>-1.jpg` and `-2.jpg`. Move them into `src/assets/parts/`.
3. Make the part in the local parts editor as usual (the answers are on the dashboard card), then commit and deploy.
4. **Delete (part added)** in the dashboard removes the submission and its photos. Email the submitter first if they left an address.

## Deploying v3 (first time)

1. Back up the database, then run `db/001-v3.sql`. It merges duplicate user rows, adds the new columns and indexes, and widens the admin password column.
2. Set an admin password: `npm run hash-password -- 'your-password' your@email`, then run the `UPDATE` it prints. Plain-text passwords no longer log in.
3. Back up the database, then run `db/002-analytics.sql`. It creates the `analytics` table and widens the player ID columns to 36 characters. The server warns at startup if a migration is missing.
4. Back up the database, then run `db/003-submissions.sql`. It creates the `submissions` table for `/submit`.
5. On Heroku, set `NODE_ENV=production` and `JWT_SECRET`. Heroku runs `npm run build` on deploy and `npm start` from the `Procfile`.

This project is funded and maintained completely by myself in my free time, so if you play and enjoy it, please share with your friends.
