-- Bills & Renewals, step 1: services that come back every period (KSEB, taxes, welfare payments),
-- the bills each customer has, and one row per period of a bill. Safe to run twice: a service
-- that already has bill settings keeps them.

ALTER TABLE services ADD COLUMN IF NOT EXISTS service_kind TEXT NOT NULL DEFAULT 'application';
ALTER TABLE services ADD COLUMN IF NOT EXISTS bill_settings JSONB;
DO $$ BEGIN
  ALTER TABLE services ADD CONSTRAINT services_service_kind_check CHECK (service_kind IN ('application', 'bill'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- One bill of a customer: the home KSEB connection, the shop's, a plot of land, a vehicle.
CREATE TABLE IF NOT EXISTS bill_accounts (
  id             SERIAL PRIMARY KEY,
  centre_id      INTEGER NOT NULL REFERENCES centres(id) ON DELETE CASCADE,
  service_id     INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  subcategory_id INTEGER REFERENCES subcategories(id) ON DELETE SET NULL,
  customer_name  TEXT NOT NULL,
  phone          TEXT NOT NULL,                    -- last 10 digits
  label          TEXT,                             -- "Home", "Shop"
  details        JSONB NOT NULL DEFAULT '{}',      -- consumer number, survey number…
  match_key      TEXT,                             -- the details squeezed together; NULL while one is missing
  remind_ok      BOOLEAN NOT NULL DEFAULT FALSE,   -- the customer agreed to WhatsApp reminders
  remind_ok_at   TIMESTAMPTZ,
  period_months  INTEGER,                          -- the period paid for last time
  paid_until     DATE,                             -- end of the last period paid for (not KSEB)
  active         BOOLEAN NOT NULL DEFAULT TRUE,    -- FALSE = not followed any more
  created_by     INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bill_accounts_phone_idx ON bill_accounts (centre_id, phone, service_id);
CREATE INDEX IF NOT EXISTS bill_accounts_match_idx ON bill_accounts (centre_id, service_id, match_key);

-- One period of a bill. At most one per bill is open.
CREATE TABLE IF NOT EXISTS bill_cycles (
  id             SERIAL PRIMARY KEY,
  account_id     INTEGER NOT NULL REFERENCES bill_accounts(id) ON DELETE CASCADE,
  prev_id        INTEGER REFERENCES bill_cycles(id) ON DELETE SET NULL,
  state          TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'paid', 'elsewhere', 'skipped', 'lapsed')),
  expected_on    DATE,                             -- when the next bill should be out (KSEB)
  bill_date      DATE,
  due_date       DATE,                             -- last day to pay, or the day the paid period ends
  amount         NUMERIC(12, 2),
  entry_id       INTEGER REFERENCES service_entries(id) ON DELETE SET NULL,  -- the entry that paid it
  reminded_at    TIMESTAMPTZ,
  reminded_by    INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  reminded_how   TEXT,                             -- 'told' (by phone or in person); WhatsApp comes later
  reminder_count INTEGER NOT NULL DEFAULT 0,
  undo           JSONB,                            -- what this row and its bill looked like before the last action
  closed_at      TIMESTAMPTZ,
  closed_by      INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS bill_cycles_one_open_idx ON bill_cycles (account_id) WHERE state = 'open';
CREATE INDEX IF NOT EXISTS bill_cycles_account_idx ON bill_cycles (account_id);
CREATE INDEX IF NOT EXISTS bill_cycles_prev_idx ON bill_cycles (prev_id);
CREATE INDEX IF NOT EXISTS bill_cycles_entry_idx ON bill_cycles (entry_id);

-- First settings, by service name: only the ones that take payments. "KSEB" (new connection, load change…)
-- and "Motor Welfare" (new application) are applications. Admins change this in Service Management.
UPDATE services SET service_kind = 'bill', bill_settings =
  '{"fields":[{"key":"consumer_number","label":"Consumer number"},{"key":"registered_mobile","label":"Mobile registered with KSEB","type":"phone"}],"due":{"type":"after_bill","months":2},"remindDays":10,"maxReminders":2}'
 WHERE bill_settings IS NULL AND lower(trim(name)) ~ '^kseb (bills?|bill payments?|payments?)$';

UPDATE services SET service_kind = 'bill', bill_settings =
  '{"fields":[{"key":"village","label":"Village"},{"key":"survey_number","label":"Survey number"},{"key":"thandaper_number","label":"Thandaper number"}],"due":{"type":"yearly","month":3,"day":31},"remindDays":10,"maxReminders":2}'
 WHERE bill_settings IS NULL AND lower(trim(name)) ~ '^land tax( payments?)?$';

UPDATE services SET service_kind = 'bill', bill_settings =
  '{"fields":[{"key":"panchayat","label":"Panchayat"},{"key":"ward","label":"Ward"},{"key":"house_number","label":"House number"}],"due":{"type":"yearly","month":3,"day":31},"remindDays":10,"maxReminders":2}'
 WHERE bill_settings IS NULL AND lower(trim(name)) ~ '^building tax( payments?)?$';

UPDATE services SET service_kind = 'bill', bill_settings =
  '{"fields":[{"key":"vehicle_number","label":"Vehicle number"}],"due":{"type":"period","choices":[3,6,12]},"remindDays":10,"maxReminders":2}'
 WHERE bill_settings IS NULL AND lower(trim(name)) ~ '^vehicle tax( payments?)?$';

UPDATE services SET service_kind = 'bill', bill_settings =
  '{"fields":[{"key":"member_number","label":"Member number"}],"due":{"type":"period","choices":[3,6,12]},"remindDays":10,"maxReminders":2}'
 WHERE bill_settings IS NULL AND lower(trim(name)) ~ '^(knrk payments?|welfare payments?|motor( vehicle)?( workers?)? welfare( fund)? payments?)$';
