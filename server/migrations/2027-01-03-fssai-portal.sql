-- FSSAI licences and registrations: an "Open on FSSAI" button on their applications.
-- FoSCoS asks for a CAPTCHA on every check, so there is no automatic check: the Sahayi Portal
-- Helper extension (1.6.0) fills in the Application Reference No., staff type the CAPTCHA, and the
-- extension reports the status. Applications not looked at for 3 days get a reminder task, and so
-- do those still without a 17-digit number a day after the entry.
-- Turns it on for these services if they have no portal set yet; admins can change it in
-- Service Management → Portal check. Safe to run again.
-- Needs 2026-12-24-portal-agents.sql (services.portal).

UPDATE services
   SET portal = 'fssai'
 WHERE portal IS NULL
   AND regexp_replace(lower(name), '[^a-z]', '', 'g') IN
       ('fssai', 'fssailicence', 'fssailicense', 'fssairegistration', 'fssailicenceregistration', 'fssailicenseregistration',
        'foodlicence', 'foodlicense', 'foodsafetylicence', 'foodsafetylicense');
