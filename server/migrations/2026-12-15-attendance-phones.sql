-- One phone per staff member: a centre can ask that each person marks attendance
-- (punch in and out) from one registered phone only. This stops a colleague at the
-- centre from signing in as someone who is not there and punching for them.
ALTER TABLE centres ADD COLUMN IF NOT EXISTS attendance_one_phone BOOLEAN NOT NULL DEFAULT FALSE;

-- The phone registered to each person. The phone's identity is kept only as a hash.
-- device_hash is unique: one phone cannot belong to two people.
CREATE TABLE IF NOT EXISTS staff_phones (
  staff_id      INTEGER PRIMARY KEY REFERENCES staff(id) ON DELETE CASCADE,
  device_hash   TEXT NOT NULL UNIQUE,
  label         TEXT,                       -- "Android phone (app)", "iPhone", ...
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_by   INTEGER,                    -- NULL: registered by the first punch
  last_used_at  TIMESTAMPTZ
);

-- "Request approval": someone with a new phone asks to make it their attendance phone.
--   pending -> approved | rejected   (by the supervisor or admin of the centre)
CREATE TABLE IF NOT EXISTS staff_phone_requests (
  id          SERIAL PRIMARY KEY,
  staff_id    INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  centre_id   INTEGER,
  device_hash TEXT NOT NULL,
  label       TEXT,
  reason      TEXT,
  status      TEXT NOT NULL DEFAULT 'pending',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_by  INTEGER,
  decided_at  TIMESTAMPTZ
);

-- One open request at a time per person
CREATE UNIQUE INDEX IF NOT EXISTS staff_phone_requests_one_pending_idx ON staff_phone_requests (staff_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS staff_phone_requests_centre_pending_idx ON staff_phone_requests (centre_id) WHERE status = 'pending';
