-- Ration card: an "Open on Civil Supplies" button on its applications. The department's status
-- page asks for a CAPTCHA on every check, so there is no automatic check: the Sahayi Portal
-- Helper extension fills in the number, staff type the CAPTCHA, and the extension reports the
-- status. Applications not looked at for 7 days get a reminder task.
-- Turns it on for ration card services that have no portal set yet; admins can change it in
-- Service Management → Portal check. Safe to run again.
-- Needs 2026-12-24-portal-agents.sql (services.portal).

UPDATE services
   SET portal = 'civilsupplies'
 WHERE portal IS NULL
   AND regexp_replace(lower(name), '[^a-z]', '', 'g') IN ('rationcard', 'rationcards', 'rationcardservice', 'rationcardservices', 'civilsupplies');
