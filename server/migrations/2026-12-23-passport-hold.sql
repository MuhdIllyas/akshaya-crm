-- Passport emails: the slip's "On Hold Remarks" and "Next Appointment Date and Time"
ALTER TABLE passport_emails ADD COLUMN IF NOT EXISTS hold_remarks TEXT;
ALTER TABLE passport_emails ADD COLUMN IF NOT EXISTS next_appointment TIMESTAMP; -- India time
