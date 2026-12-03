-- How long what a service issues stays valid (see server/utils/expiryRules.js).
-- services.expiry_rule: {"type":"none"|"manual"} | {"type":"after","amount":10,"unit":"years"}
--                       | {"type":"yearly","month":3,"day":31}
-- subcategories.expiry_rule: same shapes, NULL = same as the service.
ALTER TABLE services ADD COLUMN IF NOT EXISTS expiry_rule JSONB;
ALTER TABLE subcategories ADD COLUMN IF NOT EXISTS expiry_rule JSONB;

-- Every service keeps what it does today: "has expiry" becomes "staff enter the date".
UPDATE services
   SET expiry_rule = CASE WHEN has_expiry THEN '{"type":"manual"}'::jsonb ELSE '{"type":"none"}'::jsonb END
 WHERE expiry_rule IS NULL;

-- Rules agreed on 2026-12-04, applied only where a service still has the old yes/no setting.
UPDATE services SET expiry_rule = '{"type":"after","amount":10,"unit":"years"}', has_expiry = TRUE
 WHERE lower(trim(name)) = 'passport' AND expiry_rule->>'type' IN ('manual', 'none');

UPDATE subcategories sub SET expiry_rule = '{"type":"after","amount":5,"unit":"years"}'
  FROM services s
 WHERE sub.service_id = s.id AND lower(trim(s.name)) = 'passport'
   AND lower(trim(sub.name)) = 'minor passport' AND sub.expiry_rule IS NULL;

UPDATE services SET expiry_rule = '{"type":"after","amount":2,"unit":"months"}', has_expiry = TRUE
 WHERE lower(trim(name)) = 'kseb bill' AND expiry_rule->>'type' IN ('manual', 'none');

UPDATE services SET expiry_rule = '{"type":"yearly","month":3,"day":31}', has_expiry = TRUE
 WHERE lower(trim(name)) IN ('land tax', 'building tax') AND expiry_rule->>'type' IN ('manual', 'none');
