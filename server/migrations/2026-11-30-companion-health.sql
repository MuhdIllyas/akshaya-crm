-- More companion phone status from the heartbeat (app 1.3+), so a phone that is
-- online but not forwarding (no live connection, payments waiting, battery
-- saving on) shows on Settings → Companion devices.
ALTER TABLE companion_devices
  ADD COLUMN IF NOT EXISTS socket_connected BOOLEAN,
  ADD COLUMN IF NOT EXISTS outbox_pending INTEGER,
  ADD COLUMN IF NOT EXISTS recovered_payments INTEGER,
  ADD COLUMN IF NOT EXISTS battery_unrestricted BOOLEAN;
