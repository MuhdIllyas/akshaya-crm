-- Aadhaar: an "Open on UIDAI" button on its applications. UIDAI asks for a CAPTCHA on every
-- check, so there is no automatic check: the Sahayi Portal Helper extension fills in the number,
-- staff type the CAPTCHA, and the extension reports UIDAI's reply.
-- Turns it on for the Aadhaar enrolment / update and online correction services that have no
-- portal set yet; admins can change it in Service Management → Portal check.
-- Needs 2026-12-24-portal-agents.sql (services.portal).

UPDATE services
   SET portal = 'uidai'
 WHERE portal IS NULL
   AND regexp_replace(lower(name), '[^a-z]', '', 'g') IN (
     'aadhaarenrollment', 'aadhaarenrolment', 'aadhaarenrollmentandupdate', 'aadhaarenrolmentandupdate',
     'aadhaarupdate', 'aadhaarupdation', 'aadhaaronlinecorrection', 'aadhaaronlineupdate'
   );
