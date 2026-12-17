-- The portal agents, automatic follow-up tasks and passport emails only work on applications
-- entered from this date on (org_settings "agents_start_date", "YYYY-MM-DD"). Older applications
-- are updated by hand, as before. The superadmin can change it on the Agent Summary page.
--
-- First time: today. Where the agents have already been at work, the day of the oldest entry, so
-- nothing they follow now is dropped. Safe to run again: a saved date is kept.
CREATE TABLE IF NOT EXISTS org_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_by integer,
  updated_at timestamptz DEFAULT now()
);

INSERT INTO org_settings (key, value)
SELECT 'agents_start_date',
       to_jsonb(to_char(COALESCE(
         CASE WHEN EXISTS (SELECT 1 FROM portal_checks)
              THEN (SELECT MIN(created_at)::date FROM service_entries) END,
         (NOW() AT TIME ZONE 'Asia/Kolkata')::date), 'YYYY-MM-DD'))
ON CONFLICT (key) DO NOTHING;

-- A waiting passport email that belongs to an application from before that date: it is listed
-- under "Older" instead of "To link". Worked out again each time the email is looked at.
ALTER TABLE passport_emails ADD COLUMN IF NOT EXISTS for_older BOOLEAN NOT NULL DEFAULT FALSE;
