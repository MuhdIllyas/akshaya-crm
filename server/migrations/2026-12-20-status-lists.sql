-- Status lists per service (see server/utils/statusLists.js).
--
-- services.status_list / subcategories.status_list: JSON array of
--   { "key": "police_verification", "label": "Police verification",
--     "stage": "pending"|"in_progress"|"resubmit"|"rejected"|"completed",
--     "days": 21,          -- optional: expected days in this status ("overdue" after that)
--     "notify": true }     -- optional, default true: WhatsApp the customer on this status
-- NULL on a subcategory = same as the service; NULL on a service = the default list.
--
-- service_tracking.status stays the STAGE (reports, dashboards and badges read it);
-- service_tracking.status_key is the chosen status from the list, and
-- service_tracking.current_step now holds that status's label (what customers see).
ALTER TABLE services ADD COLUMN IF NOT EXISTS status_list JSONB;
ALTER TABLE subcategories ADD COLUMN IF NOT EXISTS status_list JSONB;

-- current_step holds the status label now, so the old fixed step names can't limit it
ALTER TABLE service_tracking DROP CONSTRAINT IF EXISTS service_tracking_current_step_check;

ALTER TABLE service_tracking ADD COLUMN IF NOT EXISTS status_key TEXT;
ALTER TABLE service_tracking ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMP;

-- Every status change, from staff now and later from the email reader / portal agents.
CREATE TABLE IF NOT EXISTS service_tracking_status_history (
  id SERIAL PRIMARY KEY,
  service_tracking_id INTEGER NOT NULL REFERENCES service_tracking(id) ON DELETE CASCADE,
  from_key TEXT,
  from_label TEXT,
  to_key TEXT NOT NULL,
  to_label TEXT NOT NULL,
  stage TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'staff',   -- staff | email | agent | system
  note TEXT,
  changed_by INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_st_status_history_tracking
  ON service_tracking_status_history (service_tracking_id, changed_at);

-- ---------------------------------------------------------------------------
-- Starting lists agreed on 2026-12-14 (only where nothing is set yet).
-- ---------------------------------------------------------------------------

-- Passport (all kinds except PCC)
UPDATE services SET status_list = '[
  {"key":"applied","label":"Applied (ARN)","stage":"pending","days":3},
  {"key":"appointment_booked","label":"Appointment booked","stage":"in_progress"},
  {"key":"psk_visited","label":"PSK visited","stage":"in_progress","days":3},
  {"key":"police_verification","label":"Police verification","stage":"in_progress","days":21},
  {"key":"granted","label":"Granted","stage":"in_progress","days":7},
  {"key":"printed","label":"Printed","stage":"in_progress","days":3},
  {"key":"dispatched","label":"Dispatched","stage":"in_progress","days":7},
  {"key":"delivered","label":"Delivered","stage":"completed"},
  {"key":"resubmit","label":"Documents to resubmit","stage":"resubmit"},
  {"key":"on_hold","label":"On hold","stage":"rejected"},
  {"key":"rejected","label":"Rejected","stage":"rejected"}
]'::jsonb
 WHERE lower(trim(name)) = 'passport' AND status_list IS NULL;

-- Police clearance certificate: no printing or dispatch
UPDATE subcategories sub SET status_list = '[
  {"key":"applied","label":"Applied (ARN)","stage":"pending","days":3},
  {"key":"appointment_booked","label":"Appointment booked","stage":"in_progress"},
  {"key":"psk_visited","label":"PSK visited","stage":"in_progress","days":3},
  {"key":"police_verification","label":"Police verification","stage":"in_progress","days":21},
  {"key":"issued","label":"PCC issued","stage":"completed"},
  {"key":"resubmit","label":"Documents to resubmit","stage":"resubmit"},
  {"key":"rejected","label":"Rejected","stage":"rejected"}
]'::jsonb
  FROM services s
 WHERE sub.service_id = s.id AND lower(trim(s.name)) = 'passport'
   AND lower(trim(sub.name)) = 'pcc' AND sub.status_list IS NULL;

-- eDistrict certificates
UPDATE services SET status_list = '[
  {"key":"submitted","label":"Submitted","stage":"pending","days":2},
  {"key":"village_office","label":"Pending at Village Office","stage":"in_progress","days":7},
  {"key":"taluk_office","label":"Pending at Taluk Office","stage":"in_progress","days":7},
  {"key":"approved","label":"Approved","stage":"completed"},
  {"key":"returned","label":"Returned","stage":"resubmit"},
  {"key":"delayed","label":"Delayed","stage":"rejected","notify":false},
  {"key":"rejected","label":"Rejected","stage":"rejected"}
]'::jsonb
 WHERE lower(trim(name)) = 'edistrict' AND status_list IS NULL;

-- Bill and fee payments: done the moment they are paid
UPDATE services SET status_list = '[
  {"key":"pending","label":"Pending","stage":"pending"},
  {"key":"paid","label":"Paid","stage":"completed"},
  {"key":"failed","label":"Payment failed","stage":"rejected"}
]'::jsonb
 WHERE lower(trim(name)) IN ('kseb bill', 'land tax', 'building tax', 'water bill',
                             'lic premium', 'knrk payment', 'camera fine')
   AND status_list IS NULL;

-- ---------------------------------------------------------------------------
-- Existing applications: give each one the status matching its stage, so the
-- screens show the same thing as before. Old "paid" rows keep status 'paid'
-- (reports count paid and completed together).
-- ---------------------------------------------------------------------------
WITH lists AS (
  SELECT st.id, st.status,
         COALESCE(sc.status_list, s.status_list, '[
           {"key":"pending","label":"Pending","stage":"pending"},
           {"key":"in_progress","label":"In progress","stage":"in_progress"},
           {"key":"resubmit","label":"Resubmit","stage":"resubmit"},
           {"key":"delayed","label":"Delayed","stage":"rejected"},
           {"key":"completed","label":"Completed","stage":"completed"}
         ]'::jsonb) AS list
    FROM service_tracking st
    JOIN service_entries se ON se.id = st.service_entry_id
    LEFT JOIN services s ON s.id = se.category_id
    LEFT JOIN subcategories sc ON sc.id = se.subcategory_id
   WHERE st.status_key IS NULL
), picked AS (
  SELECT l.id,
         (SELECT item FROM jsonb_array_elements(l.list) WITH ORDINALITY AS t(item, n)
           WHERE item->>'stage' = CASE WHEN l.status = 'paid' THEN 'completed' ELSE l.status END
           ORDER BY n LIMIT 1) AS item,
         l.list->0 AS first_item
    FROM lists l
)
UPDATE service_tracking st
   SET status_key = COALESCE(p.item, p.first_item)->>'key',
       current_step = LEFT(COALESCE(p.item, p.first_item)->>'label', 100),
       status_changed_at = COALESCE(st.updated_at, NOW())
  FROM picked p
 WHERE p.id = st.id;

-- Follow-up tasks: an application past its status's usual days (or in a Follow-up
-- status such as Delayed) gets one task for the assigned staff. follow_up_ref is
-- "<tracking id>:<status key>:<status changed at, epoch>", so the same stay in a
-- status never makes two tasks; going back into that status later makes a new one.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS related_tracking_id INTEGER
  REFERENCES service_tracking(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS follow_up_ref TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS tasks_follow_up_ref_key ON tasks (follow_up_ref) WHERE follow_up_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS tasks_related_tracking_idx ON tasks (related_tracking_id) WHERE related_tracking_id IS NOT NULL;
-- Tasks made by Sahayi itself (follow-ups, scheduled reminders) have no person who assigned them.
ALTER TABLE tasks ALTER COLUMN assigned_by DROP NOT NULL;
