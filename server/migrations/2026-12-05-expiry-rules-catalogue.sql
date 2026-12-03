-- Expiry rules for the default organization's catalogue, as decided by the owner on 2026-12-05.
-- Matched by service / sub-category name. Run with --org default.
-- Rule shapes: see server/utils/expiryRules.js. Sub-category NULL = same as the service.

-- Passport: PCC (police clearance certificate) is valid for 1 year
UPDATE subcategories sub SET expiry_rule = '{"type":"after","amount":1,"unit":"years"}'
  FROM services s
 WHERE sub.service_id = s.id AND lower(trim(s.name)) = 'passport' AND lower(trim(sub.name)) = 'pcc';

-- eDistrict: the service stays "staff enter the date"; each certificate gets its own rule
UPDATE subcategories sub SET expiry_rule = '{"type":"after","amount":1,"unit":"years"}'
  FROM services s
 WHERE sub.service_id = s.id AND lower(trim(s.name)) = 'edistrict'
   AND lower(trim(sub.name)) IN ('income', 'non-creamy creamy');

UPDATE subcategories sub SET expiry_rule = '{"type":"after","amount":3,"unit":"years"}'
  FROM services s
 WHERE sub.service_id = s.id AND lower(trim(s.name)) = 'edistrict'
   AND lower(trim(sub.name)) IN ('caste', 'community', 'family membership');

-- lifelong (Domicile, Legal Heir, Nativity, One and the Same) and one-time / transaction certificates
UPDATE subcategories sub SET expiry_rule = '{"type":"none"}'
  FROM services s
 WHERE sub.service_id = s.id AND lower(trim(s.name)) = 'edistrict'
   AND lower(trim(sub.name)) IN ('domicile', 'legal heir', 'nativity', 'one and the same',
                                 'posession certificate', 'possession certificate', 'non attachment',
                                 'non re-marriage', 'relationship certificate');

-- KNRK Payment: the next payment is due after the period paid for ("Above 3 Year" varies: staff enter it)
UPDATE subcategories sub SET expiry_rule = '{"type":"after","amount":6,"unit":"months"}'
  FROM services s
 WHERE sub.service_id = s.id AND lower(trim(s.name)) = 'knrk payment' AND lower(trim(sub.name)) LIKE 'upto 6 months%';
UPDATE subcategories sub SET expiry_rule = '{"type":"after","amount":1,"unit":"years"}'
  FROM services s
 WHERE sub.service_id = s.id AND lower(trim(s.name)) = 'knrk payment' AND lower(trim(sub.name)) = '1 year payment';
UPDATE subcategories sub SET expiry_rule = '{"type":"after","amount":2,"unit":"years"}'
  FROM services s
 WHERE sub.service_id = s.id AND lower(trim(s.name)) = 'knrk payment' AND lower(trim(sub.name)) = '2 year payment';

-- Vehicle Tax: Half Year 6 months, Quarterly 3 months, Yearly 1 year (Green Tax / Tax Payment: staff enter it)
UPDATE subcategories sub SET expiry_rule = '{"type":"after","amount":6,"unit":"months"}'
  FROM services s
 WHERE sub.service_id = s.id AND lower(trim(s.name)) = 'vehicle tax' AND lower(trim(sub.name)) = 'half year';
UPDATE subcategories sub SET expiry_rule = '{"type":"after","amount":3,"unit":"months"}'
  FROM services s
 WHERE sub.service_id = s.id AND lower(trim(s.name)) = 'vehicle tax' AND lower(trim(sub.name)) = 'quarterly';
UPDATE subcategories sub SET expiry_rule = '{"type":"after","amount":1,"unit":"years"}'
  FROM services s
 WHERE sub.service_id = s.id AND lower(trim(s.name)) = 'vehicle tax' AND lower(trim(sub.name)) = 'yearly';

-- 1 year from the date of service
UPDATE services SET expiry_rule = '{"type":"after","amount":1,"unit":"years"}', has_expiry = TRUE
 WHERE lower(trim(name)) IN ('jeevan praman', 'gas ekyc', 'mustering');

-- Norka, KNRK, Labour Department, Welfare Payments: staff enter the date (already the case)
