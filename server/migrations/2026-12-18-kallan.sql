-- Kallan & Police, the second game in the hidden game room. It shares the Ludo
-- tables: `game` says which game a row is ('ludo' or 'kallan').
--
-- For Kallan & Police a result also keeps the player's final total (score), how
-- often they were Police (tries) and caught Kallan (catches), how often they got
-- away as Kallan (escapes), and whether they were Raja three rounds in a row.

ALTER TABLE ludo_games   ADD COLUMN IF NOT EXISTS game      TEXT    NOT NULL DEFAULT 'ludo';
ALTER TABLE ludo_results ADD COLUMN IF NOT EXISTS game      TEXT    NOT NULL DEFAULT 'ludo';
ALTER TABLE ludo_results ADD COLUMN IF NOT EXISTS score     INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ludo_results ADD COLUMN IF NOT EXISTS catches   INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ludo_results ADD COLUMN IF NOT EXISTS tries     INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ludo_results ADD COLUMN IF NOT EXISTS escapes   INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ludo_results ADD COLUMN IF NOT EXISTS royal_run BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS ludo_results_game_idx ON ludo_results (game, finished_at);
