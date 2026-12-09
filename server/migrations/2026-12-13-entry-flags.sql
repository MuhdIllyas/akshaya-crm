-- A supervisor (or admin) sends a service entry back to the staff member who made it,
-- with the reason ("UPI shows ₹500 but the entry says cash"). The staff member fixes
-- the entry and replies; the supervisor then closes it.
--   open     -> waiting for the staff member
--   answered -> staff replied, waiting for the supervisor to look
--   resolved -> closed
CREATE TABLE IF NOT EXISTS entry_flags (
  id            SERIAL PRIMARY KEY,
  entry_id      INTEGER NOT NULL REFERENCES service_entries(id) ON DELETE CASCADE,
  centre_id     INTEGER,
  staff_id      INTEGER NOT NULL,          -- who has to answer (the entry's staff member)
  flagged_by    INTEGER NOT NULL,
  reason        TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open',
  reply         TEXT,
  replied_at    TIMESTAMPTZ,
  resolved_by   INTEGER,
  resolved_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS entry_flags_staff_open_idx ON entry_flags (staff_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS entry_flags_centre_unresolved_idx ON entry_flags (centre_id) WHERE status <> 'resolved';
-- One flag at a time per entry
CREATE UNIQUE INDEX IF NOT EXISTS entry_flags_one_unresolved_idx ON entry_flags (entry_id) WHERE status <> 'resolved';
