-- The hidden Ludo game (opened by typing "ludo" on an empty part of the app).
-- A game is played live in the server's memory; only a finished game is saved here,
-- for the leaderboard. Practice games against the computer are never saved.
--
-- ludo_games:   one row per finished game.
-- ludo_results: one row per player of that game (place, points).
--               Points: 1st = 5, 2nd = 3, 3rd = 1, left the table early = 0.

CREATE TABLE IF NOT EXISTS ludo_games (
  id           SERIAL PRIMARY KEY,
  centre_id    INTEGER,                          -- centre of the person who opened the table
  players      INTEGER     NOT NULL,
  started_at   TIMESTAMPTZ NOT NULL,
  finished_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ludo_games_centre_idx ON ludo_games (centre_id, finished_at);

CREATE TABLE IF NOT EXISTS ludo_results (
  game_id      INTEGER     NOT NULL REFERENCES ludo_games(id) ON DELETE CASCADE,
  staff_id     INTEGER     NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  centre_id    INTEGER,
  place        INTEGER     NOT NULL,             -- 1 = winner
  points       INTEGER     NOT NULL DEFAULT 0,
  tokens_home  INTEGER     NOT NULL DEFAULT 0,
  left_early   BOOLEAN     NOT NULL DEFAULT FALSE,
  clean_sweep  BOOLEAN     NOT NULL DEFAULT FALSE, -- won before anyone else got a token home
  finished_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (game_id, staff_id)
);
CREATE INDEX IF NOT EXISTS ludo_results_staff_idx ON ludo_results (staff_id, finished_at);
CREATE INDEX IF NOT EXISTS ludo_results_time_idx ON ludo_results (finished_at);
