-- PAN card: the date of birth is required at service entry, as for Passport (UTIITSL asks for it
-- on every status check). An Instant PAN isn't checked on UTIITSL, so it stays optional there.
-- Safe to run again. Needs 2026-12-27-pan-portal-link.sql.

UPDATE services s
   SET tracking_fields = (
         SELECT jsonb_agg(CASE WHEN f->>'key' = 'date_of_birth' THEN f || '{"required":"entry"}'::jsonb ELSE f END ORDER BY n)
           FROM jsonb_array_elements(s.tracking_fields) WITH ORDINALITY AS t(f, n))
 WHERE s.portal = 'utiitsl'
   AND jsonb_typeof(s.tracking_fields) = 'array'
   AND s.tracking_fields @> '[{"key":"date_of_birth"}]'::jsonb;

-- A sub-category's field replaces the service's one with the same key
UPDATE subcategories sub
   SET tracking_fields = '[{"key":"date_of_birth","label":"Date of birth","type":"date","required":null}]'::jsonb
  FROM services s
 WHERE s.id = sub.service_id AND s.portal = 'utiitsl'
   AND sub.name ILIKE '%instant%' AND sub.tracking_fields IS NULL;
