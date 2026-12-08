-- Push notifications: where to send a staff member's notifications so they show in
-- the phone's (or computer's) notification bar when Sahayi is not open.
-- One row per browser or app install that the person switched notifications on in.
--   kind 'web' : a browser or an iPhone Home Screen install (Web Push). endpoint is
--                the push service address, p256dh / auth are the browser's keys.
--   kind 'fcm' : the Android app (Firebase). endpoint is the app's token.
-- Only the title of a notification is ever sent (see utils/push.js).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id          SERIAL PRIMARY KEY,
  staff_id    INTEGER NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'web',
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT,
  auth        TEXT,
  device      TEXT,                               -- "iPhone", "Android", "Windows" ... for the list
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_ok_at  TIMESTAMPTZ,                        -- last time a push was accepted
  fail_count  INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS push_subscriptions_staff_idx ON push_subscriptions (staff_id);
