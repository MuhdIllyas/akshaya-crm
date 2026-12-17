-- eDistrict: an "Open on eDistrict" button on its applications (no automatic check: the site
-- turns away servers). Turns it on for services named eDistrict that have no portal set yet;
-- admins can change it in Service Management → Portal check.
-- Needs 2026-12-24-portal-agents.sql (services.portal).

UPDATE services
   SET portal = 'edistrict'
 WHERE portal IS NULL
   AND regexp_replace(lower(name), '[^a-z]', '', 'g') IN ('edistrict', 'edistrictservices', 'edistrictcertificates');
