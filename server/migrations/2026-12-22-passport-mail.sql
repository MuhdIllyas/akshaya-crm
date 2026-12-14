-- Passport email reader: Gmail accounts to read, and the details read from each passport email.
-- Emails themselves are never stored: only the few details below, about 1 KB per email.

CREATE TABLE IF NOT EXISTS mail_accounts (
  id               SERIAL PRIMARY KEY,
  centre_id        INTEGER REFERENCES centres(id) ON DELETE CASCADE,
  email            TEXT NOT NULL,
  app_password_enc TEXT NOT NULL,            -- AES-256-GCM, never sent back to the browser
  purpose          TEXT NOT NULL DEFAULT 'passport',
  is_active        BOOLEAN NOT NULL DEFAULT TRUE,
  last_checked_at  TIMESTAMP,
  last_ok_at       TIMESTAMP,
  last_error       TEXT,
  checking_until   TIMESTAMP,                -- a check is running (stops two at once)
  created_by       INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at       TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (email, purpose)
);

CREATE TABLE IF NOT EXISTS passport_emails (
  id                SERIAL PRIMARY KEY,
  account_id        INTEGER REFERENCES mail_accounts(id) ON DELETE SET NULL,
  message_id        TEXT NOT NULL UNIQUE,    -- so an email is never read twice
  received_at       TIMESTAMP,
  kind              TEXT NOT NULL,           -- ack | police | dispatch | printed | granted | other
  subject           TEXT,
  file_number       TEXT,
  applicant_name    TEXT,
  service_type      TEXT,
  psk               TEXT,
  visit_date        DATE,
  passport_number   TEXT,
  speed_post_number TEXT,
  police_station    TEXT,
  resubmit          BOOLEAN,
  tracking_id       INTEGER REFERENCES service_tracking(id) ON DELETE SET NULL,
  match_state       TEXT NOT NULL DEFAULT 'review', -- matched | review | ignored
  match_by          TEXT,                    -- file_number | name | staff
  candidates        JSONB,                   -- likely applications, for staff to pick from
  status_applied    TEXT,                    -- status label set from this email, if any
  note              TEXT,                    -- why it needs a look, or what was done
  resolved_by       INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at        TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_passport_emails_state ON passport_emails (match_state, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_passport_emails_file ON passport_emails (file_number);
CREATE INDEX IF NOT EXISTS idx_passport_emails_tracking ON passport_emails (tracking_id);
