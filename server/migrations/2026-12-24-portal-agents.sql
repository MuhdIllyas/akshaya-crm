-- Portal agents: Sahayi checks a government portal for an application's status (K-SMART first).
-- services.portal says which portal a service is checked on; service_tracking keeps the latest
-- result; portal_checks keeps each check (no personal details: no names, no phone numbers).

ALTER TABLE services ADD COLUMN IF NOT EXISTS portal TEXT; -- 'ksmart' | NULL

ALTER TABLE service_tracking ADD COLUMN IF NOT EXISTS portal_state JSONB;          -- latest good result
ALTER TABLE service_tracking ADD COLUMN IF NOT EXISTS portal_checked_at TIMESTAMP;  -- last attempt
ALTER TABLE service_tracking ADD COLUMN IF NOT EXISTS portal_ok_at TIMESTAMP;       -- last good result
ALTER TABLE service_tracking ADD COLUMN IF NOT EXISTS portal_changed_at TIMESTAMP;  -- portal status last changed
ALTER TABLE service_tracking ADD COLUMN IF NOT EXISTS portal_next_check_at TIMESTAMP;
ALTER TABLE service_tracking ADD COLUMN IF NOT EXISTS portal_error TEXT;

CREATE INDEX IF NOT EXISTS idx_service_tracking_portal_due ON service_tracking (portal_next_check_at);

CREATE TABLE IF NOT EXISTS portal_checks (
  id                  SERIAL PRIMARY KEY,
  service_tracking_id INTEGER NOT NULL REFERENCES service_tracking(id) ON DELETE CASCADE,
  portal              TEXT NOT NULL,
  ok                  BOOLEAN NOT NULL,
  outcome             TEXT,      -- running | returned | approved | closed | null on error
  portal_status       TEXT,
  portal_stage        TEXT,
  summary             TEXT,
  error               TEXT,
  changed             BOOLEAN NOT NULL DEFAULT FALSE,
  status_applied      TEXT,      -- Sahayi status set from this check, if any
  manual              BOOLEAN NOT NULL DEFAULT FALSE,
  checked_by          INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at          TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_portal_checks_tracking ON portal_checks (service_tracking_id, created_at DESC);

-- K-SMART services are checked on K-SMART
UPDATE services SET portal = 'ksmart'
 WHERE portal IS NULL AND regexp_replace(lower(name), '[^a-z]', '', 'g') IN ('ksmart', 'ksmartservices');

-- …and, when they have no status list of their own, end in "Approved" (counts as completed),
-- so the customer's message says "Approved" when K-SMART approves the application
UPDATE services SET status_list = '[
  {"key":"pending","label":"Pending","stage":"pending"},
  {"key":"in_progress","label":"In progress","stage":"in_progress"},
  {"key":"resubmit","label":"Documents to resubmit","stage":"resubmit"},
  {"key":"delayed","label":"Delayed","stage":"rejected"},
  {"key":"approved","label":"Approved","stage":"completed"}
]'::jsonb
 WHERE portal = 'ksmart' AND status_list IS NULL;
