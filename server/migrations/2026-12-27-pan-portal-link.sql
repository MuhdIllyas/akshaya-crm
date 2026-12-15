-- PAN card: an "Open on UTIITSL" button on its applications. UTIITSL asks for the coupon number,
-- the date of birth and a CAPTCHA on every check, so there is no automatic check: the Sahayi
-- Portal Helper extension fills in the number and date, staff type the CAPTCHA, and the extension
-- reports the status. Applications with a 15-digit number open Protean's page instead.
-- Turns it on for PAN services that have no portal set yet, and asks for the date of birth on
-- them (optional: it can be made required in Service Management → Tracking details).
-- Needs 2026-12-21-tracking-fields.sql and 2026-12-24-portal-agents.sql.

UPDATE services
   SET portal = 'utiitsl'
 WHERE portal IS NULL
   AND regexp_replace(lower(name), '[^a-z]', '', 'g') IN ('pan', 'pancard', 'pancards', 'pancardservices', 'panservices');

UPDATE services
   SET tracking_fields = '[
  {"key":"application_number","label":"Coupon number","type":"text","required":null,"hint":"UTIITSL coupon number (a letter and 9 digits), or Protean''s 15-digit number"},
  {"key":"date_of_birth","label":"Date of birth","type":"date","required":null,"hint":"As on the PAN application. Needed to check the status on UTIITSL"}
]'::jsonb
 WHERE portal = 'utiitsl' AND tracking_fields IS NULL;
