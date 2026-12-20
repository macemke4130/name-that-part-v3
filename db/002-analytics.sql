-- Name That Part v3: analytics. Run once, after 001-v3.sql, before deploying
-- the analytics release. Works on MySQL 5.7 and 8.
-- Back up first:  mysqldump <schema> users stats > backup.sql

-- 1. Player IDs grow from 8 characters to a full UUID (36). Existing 8-character
--    IDs stay as they are; only new visitors get full ones.
ALTER TABLE users MODIFY COLUMN uuid CHAR(36) NOT NULL;
ALTER TABLE stats MODIFY COLUMN uuid CHAR(36) NOT NULL;

-- 2. One row per event. Old rows are deleted by hand when no longer wanted, e.g.
--      DELETE FROM analytics WHERE created_at < '2025-01-01';
CREATE TABLE analytics (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  -- page_view, game_start, game_finish or double_timeout
  type        VARCHAR(24) NOT NULL,
  -- The visitor's ID from localStorage (users.uuid). NULL if it was missing.
  uuid        CHAR(36) NULL,
  -- game_start and game_finish: joins to stats.game_id
  game_id     CHAR(36) NULL,
  game_mode   ENUM('r', 'v') NULL,
  -- page_view: the page's path, e.g. /scoreboard
  path        VARCHAR(64) NULL,
  -- page_view: the other site's domain only, e.g. reddit.com
  referrer    VARCHAR(128) NULL,
  ip          VARCHAR(45) NULL,
  -- page_view and game_finish: the same summary stats.device_info had
  device_info JSON NULL,
  connection  VARCHAR(8) NULL,
  -- Extras for each type. game_start: {"start": "page_load" | "play_again" |
  -- "mode_switch" | "auto_restart" | "retry"}. game_finish: {"end": "w" | "s" | "t", "score": n}
  data        JSON NULL,
  created_at  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY analytics_time (created_at, type),
  KEY analytics_visitor (uuid, created_at),
  KEY analytics_game (game_id)
);

-- No longer written from this release on (old values kept, dropped later):
--   stats.ip, stats.device_info, stats.connection -> the game_finish event
--   users.play_again_count                         -> game_start events with a start other than page_load
