-- "No, not this customer" on an application's passport email card: that email (or every email of
-- its passport file) isn't suggested for that application again. Others may still link it.
CREATE TABLE IF NOT EXISTS passport_email_dismissals (
  tracking_id INTEGER NOT NULL REFERENCES service_tracking(id) ON DELETE CASCADE,
  email_key   TEXT NOT NULL,             -- the file number, or "email:<id>" when it has none
  staff_id    INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tracking_id, email_key)
);
