-- Bills & Renewals: every time staff contacted a customer about a bill, and what came of it.
-- 'no_answer' leaves the bill in its list, so that someone tries again. Safe to run twice.

CREATE TABLE IF NOT EXISTS bill_contacts (
  id         SERIAL PRIMARY KEY,
  cycle_id   INTEGER NOT NULL REFERENCES bill_cycles(id) ON DELETE CASCADE,
  how        TEXT NOT NULL CHECK (how IN ('called', 'whatsapp', 'in_person', 'no_answer', 'told')), -- 'told': before this table
  staff_id   INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bill_contacts_cycle_idx ON bill_contacts (cycle_id);

INSERT INTO bill_contacts (cycle_id, how, staff_id, created_at)
SELECT c.id, 'told', c.reminded_by, c.reminded_at FROM bill_cycles c
 WHERE c.reminded_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM bill_contacts x WHERE x.cycle_id = c.id);
