-- Scan to desk: a document scanned with a staff member's phone, waiting for them on
-- their desk computer. Private to that staff member. The file is kept outside the
-- public uploads folder and both the row and the file are removed after 7 days
-- (customers' documents should not pile up here).
CREATE TABLE IF NOT EXISTS desk_scans (
  id            SERIAL PRIMARY KEY,
  staff_id      INTEGER NOT NULL,
  centre_id     INTEGER,
  file_name     TEXT NOT NULL,          -- the name shown and downloaded
  stored_path   TEXT NOT NULL,          -- path relative to the server folder
  mime_type     TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL,
  pages         INTEGER NOT NULL DEFAULT 1,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  downloaded_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS desk_scans_staff_idx ON desk_scans (staff_id, created_at DESC);
