-- Name That Part v3 migration. Run once against the production schema
-- before deploying v3. Every new column allows NULL, so existing rows keep working.
-- Back up first:  mysqldump <schema> users stats admin > backup.sql

-- 1. users.uuid must be unique for the single-statement user upsert.
--    v2 could create duplicate rows (two requests racing), so check first:
SELECT uuid, COUNT(*) AS copies FROM users GROUP BY uuid HAVING copies > 1;

--    If that returns rows, merge them: add the duplicates' counts into the
--    oldest row, then delete the newer copies.
UPDATE users keep
  JOIN (SELECT uuid, MIN(id) AS keep_id, SUM(games_played) AS games, SUM(play_again_count) AS replays
          FROM users GROUP BY uuid HAVING COUNT(*) > 1) dup
    ON keep.id = dup.keep_id
   SET keep.games_played = dup.games, keep.play_again_count = dup.replays;

DELETE newer FROM users newer
  JOIN users older ON newer.uuid = older.uuid AND newer.id > older.id;

ALTER TABLE users ADD UNIQUE KEY users_uuid (uuid);

-- 2. stats: one row per game_id, the full answer log, real duration and IP.
ALTER TABLE stats
  ADD COLUMN game_id CHAR(36) NULL,
  ADD COLUMN answers JSON NULL,
  ADD COLUMN game_duration_ms INT UNSIGNED NULL,
  ADD COLUMN ip VARCHAR(45) NULL,
  -- v2 todo: SMALLINT overflows on very long rookie games.
  MODIFY COLUMN game_duration_in_seconds INT UNSIGNED NOT NULL,
  ADD UNIQUE KEY stats_game_id (game_id),
  ADD INDEX stats_scoreboard (game_mode, final_score);

-- 3. admin: room for a scrypt hash. Then store one with:
--      npm run hash-password -- 'your-password' your@email
--    and run the UPDATE it prints. Plain-text passwords no longer log in.
ALTER TABLE admin MODIFY COLUMN password VARCHAR(255) NOT NULL;

-- No longer written by v3 (kept so old rows and the v2 code still work):
--   users.player_names       -> derived from stats.display_name per uuid
--   stats.game_end_local_time -> the scoreboard formats game_end_date_time
