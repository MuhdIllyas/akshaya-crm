-- A type (sub-category) can have its own website, bill details and portal check.
-- NULL = the same as its service; portal 'none' = not checked although the service is.
-- Safe to run twice.

ALTER TABLE subcategories ADD COLUMN IF NOT EXISTS website TEXT;
ALTER TABLE subcategories ADD COLUMN IF NOT EXISTS bill_settings JSONB;
ALTER TABLE subcategories ADD COLUMN IF NOT EXISTS portal TEXT;

-- "Welfare Payments" has a type per fund: the motor one is fetched from the motor fund's website.
-- A bill of a type with its own details is told apart by them (match_key starts with the type).
WITH motor AS (
  UPDATE subcategories t SET
         website = COALESCE(t.website, 'https://kmtwwfb.kerala.gov.in/index.php/paymentservice/paymentservice'),
         bill_settings = jsonb_set(
           CASE WHEN jsonb_array_length(s.bill_settings->'fields') = 1 AND s.bill_settings->'fields'->0->>'key' = 'member_number'
                THEN jsonb_set(s.bill_settings, '{fields,0,label}', '"Vehicle number or employee code"') ELSE s.bill_settings END,
           '{site}', '"motor"')
    FROM services s
   WHERE s.id = t.service_id AND t.bill_settings IS NULL AND t.name ~* 'motor'
     AND s.service_kind = 'bill' AND lower(trim(s.name)) ~ '^welfare payments?$'
     AND COALESCE(s.bill_settings->>'site', '') = '' AND jsonb_typeof(s.bill_settings->'fields') = 'array'
  RETURNING t.id
)
UPDATE bill_accounts a SET match_key = 'type=' || motor.id || '|' || a.match_key
  FROM motor WHERE a.subcategory_id = motor.id AND a.match_key IS NOT NULL;
