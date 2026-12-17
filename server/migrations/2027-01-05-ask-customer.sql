-- "Ask the customer" on a task: when the customer was last messaged from it, by whom, and what
-- was asked, so two people don't ask twice. Safe to run twice.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS customer_asked_at TIMESTAMPTZ;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS customer_asked_by INTEGER REFERENCES staff(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS customer_asked_text TEXT;
