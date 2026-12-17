-- Passport applications are checked on Passport Seva about once a day (no CAPTCHA), from the moment
-- they have a file number and a date of birth in their tracking details.
-- Turns it on for the Passport service where no portal is set yet, and asks for both details if
-- the service has no tracking fields. Safe to run again.
-- Needs 2026-12-21-tracking-fields.sql and 2026-12-24-portal-agents.sql.

UPDATE services
   SET portal = 'passport'
 WHERE portal IS NULL
   AND regexp_replace(lower(name), '[^a-z]', '', 'g') IN ('passport', 'passports', 'passportservice', 'passportservices', 'passportseva');

UPDATE services SET tracking_fields = '[
  {"key":"application_number","label":"ARN","type":"text","required":"tracking","hint":"From the online application"},
  {"key":"date_of_birth","label":"Date of birth","type":"date","required":"entry"},
  {"key":"file_number","label":"File number","type":"text","required":null,"hint":"Arrives by email after the PSK visit"}
]'::jsonb
 WHERE portal = 'passport' AND tracking_fields IS NULL;
