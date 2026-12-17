-- Tracking fields per service (Service Management → Tracking details).
-- A list of {key, label, type, required, options?, hint?}; a sub-category's list
-- adds to its service's. Values are saved on the application in tracking_values;
-- the "application_number" field uses service_tracking.application_number.

ALTER TABLE services ADD COLUMN IF NOT EXISTS tracking_fields JSONB;
ALTER TABLE subcategories ADD COLUMN IF NOT EXISTS tracking_fields JSONB;
ALTER TABLE service_tracking ADD COLUMN IF NOT EXISTS tracking_values JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Passport: the ARN is known when the application is made; the file number
-- arrives by email after the PSK visit; date of birth is needed to check status.
UPDATE services SET tracking_fields = '[
  {"key":"application_number","label":"ARN","type":"text","required":"tracking","hint":"From the online application"},
  {"key":"date_of_birth","label":"Date of birth","type":"date","required":"entry"},
  {"key":"file_number","label":"File number","type":"text","required":null,"hint":"Arrives by email after the PSK visit"}
]'::jsonb
 WHERE lower(trim(name)) = 'passport' AND tracking_fields IS NULL;
