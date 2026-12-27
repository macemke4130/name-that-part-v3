-- Name That Part v3: part submissions (/submit). Run once, after
-- 002-analytics.sql, before deploying the submissions release. Works on MySQL 5.7 and 8.
--
-- Photos are kept here only until they're dealt with: rejecting a submission,
-- or deleting it after its part is in the game, removes the row and its photos.
-- Each photo is at most 1 MB and at most 100 submissions can wait at once
-- (server/routes/submissions.ts), so the table stays under about 200 MB.

CREATE TABLE submissions (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  status      ENUM('pending', 'approved') NOT NULL DEFAULT 'pending',
  -- The same shape as a part's answers in quiz.json: 4 strings, the first
  -- correct, "" where the submitter left a wrong answer blank.
  answers     JSON NOT NULL,
  -- Optional, so the submitter can be told their part was added.
  email       VARCHAR(254) NULL,
  -- The visitor's ID from localStorage (users.uuid), and their IP, for spotting abuse.
  uuid        CHAR(36) NULL,
  ip          VARCHAR(45) NULL,
  -- JPEGs re-encoded by the browser (no camera or location metadata), at most 1600 px.
  photo1      MEDIUMBLOB NOT NULL,
  photo2      MEDIUMBLOB NOT NULL,
  created_at  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  reviewed_at TIMESTAMP(3) NULL,
  PRIMARY KEY (id),
  KEY submissions_status (status, created_at)
) DEFAULT CHARSET = utf8mb4;
