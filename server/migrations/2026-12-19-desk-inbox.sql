-- Phone <-> desk: Scan to desk grows into one private inbox per staff member.
--  * kind:      scan | signature | photo | file | text | customer
--  * direction: to_desk (sent from the phone, picked up on the computer)
--               to_phone (sent from the computer, picked up on the phone)
--  * body:      the text itself, for kind = 'text' (no file then)
--  * from_label: who it came from when it was not the staff member (a customer's name)
-- Rows and files are still removed after 7 days (routes/deskScans.js KEEP_DAYS).
ALTER TABLE desk_scans ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'scan';
ALTER TABLE desk_scans ADD COLUMN IF NOT EXISTS direction TEXT NOT NULL DEFAULT 'to_desk';
ALTER TABLE desk_scans ADD COLUMN IF NOT EXISTS body TEXT;
ALTER TABLE desk_scans ADD COLUMN IF NOT EXISTS from_label TEXT;
ALTER TABLE desk_scans ADD COLUMN IF NOT EXISTS upload_link_id INTEGER;
ALTER TABLE desk_scans ALTER COLUMN stored_path DROP NOT NULL;
ALTER TABLE desk_scans ALTER COLUMN mime_type DROP NOT NULL;
ALTER TABLE desk_scans ALTER COLUMN size_bytes SET DEFAULT 0;

CREATE INDEX IF NOT EXISTS desk_scans_staff_dir_idx ON desk_scans (staff_id, direction, created_at DESC);
-- for the 7-day sweep, which now clears everyone's old items at once
CREATE INDEX IF NOT EXISTS desk_scans_created_idx ON desk_scans (created_at);

-- Customer upload: a short-lived link (shown as a QR code) that lets a customer send
-- their documents from their own phone straight into a staff member's inbox. Only a
-- hash of the link's secret is kept, so the database alone cannot open a link.
CREATE TABLE IF NOT EXISTS customer_upload_links (
  id             SERIAL PRIMARY KEY,
  token_hash     TEXT NOT NULL UNIQUE,
  staff_id       INTEGER NOT NULL,
  centre_id      INTEGER,
  customer_name  TEXT NOT NULL,
  max_files      INTEGER NOT NULL DEFAULT 10,
  files_received INTEGER NOT NULL DEFAULT 0,
  expires_at     TIMESTAMPTZ NOT NULL,
  closed_at      TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS customer_upload_links_staff_idx ON customer_upload_links (staff_id, created_at DESC);
