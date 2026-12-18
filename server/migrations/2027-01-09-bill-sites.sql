-- Bills & Renewals: the website an amount can be fetched from, per service (bill_settings.site).
-- KSEB had one already, by its name. KNRK needs the member's date of birth as well, and the motor
-- welfare fund takes a vehicle number (owner) or an employee code (worker).
-- Admins change this in Service Management. Safe to run twice: a service that has the setting is left alone.

UPDATE services SET bill_settings = jsonb_set(bill_settings, '{site}', '"kseb"')
 WHERE service_kind = 'bill' AND NOT bill_settings ? 'site' AND name ~* 'kseb'
   AND bill_settings->'fields' @> '[{"type":"phone"}]';

UPDATE services SET bill_settings = jsonb_set(
         CASE WHEN bill_settings->'fields' @> '[{"type":"date"}]' THEN bill_settings
              ELSE jsonb_set(bill_settings, '{fields}', bill_settings->'fields' || '[{"key":"date_of_birth","label":"Date of birth","type":"date"}]') END,
         '{site}', '"knrk"')
 WHERE service_kind = 'bill' AND NOT bill_settings ? 'site' AND lower(trim(name)) ~ '^knrk payments?$';

-- "Welfare Payments" only where every type of it is motor welfare: other funds have other websites
UPDATE services s SET bill_settings = jsonb_set(
         CASE WHEN jsonb_array_length(bill_settings->'fields') = 1 AND bill_settings->'fields'->0->>'key' = 'member_number'
              THEN jsonb_set(bill_settings, '{fields,0,label}', '"Vehicle number or employee code"') ELSE bill_settings END,
         '{site}', '"motor"')
 WHERE service_kind = 'bill' AND NOT bill_settings ? 'site'
   AND (lower(trim(name)) ~ '^motor( vehicle)?( workers?)? welfare( fund)? payments?$'
        OR (lower(trim(name)) ~ '^welfare payments?$'
            AND EXISTS (SELECT 1 FROM subcategories c WHERE c.service_id = s.id)
            AND NOT EXISTS (SELECT 1 FROM subcategories c WHERE c.service_id = s.id AND c.name !~* 'motor')));
