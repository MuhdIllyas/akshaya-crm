-- More expiry rules for the default organization, decided by the owner on 2026-12-05.
-- Covers the names production uses (Musturing, GAS Musturing, "Quaterly") and services
-- that weren't in the first list. Run with --org default.

-- 1 year from the date of service (same as Mustering / Gas eKyc in the earlier file)
UPDATE services SET expiry_rule = '{"type":"after","amount":1,"unit":"years"}', has_expiry = TRUE
 WHERE lower(trim(name)) IN ('musturing', 'gas musturing');

-- Vehicle Tax: quarterly is 3 months (production spells it "Quaterly")
UPDATE subcategories sub SET expiry_rule = '{"type":"after","amount":3,"unit":"months"}'
  FROM services s
 WHERE sub.service_id = s.id AND lower(trim(s.name)) = 'vehicle tax'
   AND lower(trim(sub.name)) IN ('quaterly', 'quarterly');

-- FSSAI: staff enter the date; the form suggests 1 year (customers may pay for 2, 3 or 5)
UPDATE services SET expiry_rule = '{"type":"manual","suggest":{"amount":1,"unit":"years"}}', has_expiry = TRUE
 WHERE lower(trim(name)) = 'fssai';

-- Digital Signature: staff enter the date (1 or 2 years, as the customer wants)
UPDATE services SET expiry_rule = '{"type":"manual"}', has_expiry = TRUE
 WHERE lower(trim(name)) = 'digital signature';

-- Niramaya Insurance and IMAGE affiliation: run to 31 March each year
UPDATE services SET expiry_rule = '{"type":"yearly","month":3,"day":31}', has_expiry = TRUE
 WHERE lower(trim(name)) IN ('niramaya insurance', 'image');

-- KSPCB White Category intimation: one-time registration, no expiry
UPDATE services SET expiry_rule = '{"type":"none"}', has_expiry = FALSE
 WHERE lower(trim(name)) = 'kspcb';
