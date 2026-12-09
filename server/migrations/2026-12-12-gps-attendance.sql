-- GPS attendance: a centre can require staff to be inside the centre when they punch
-- in or out. The spot is the centre's own latitude/longitude (Centre Management, or
-- Settings → GPS attendance → "Use where I am now"); these columns add the radius
-- and the on/off switch.
ALTER TABLE centres ADD COLUMN IF NOT EXISTS attendance_radius_m INTEGER NOT NULL DEFAULT 10;
ALTER TABLE centres ADD COLUMN IF NOT EXISTS attendance_gps_required BOOLEAN NOT NULL DEFAULT FALSE;

-- What the phone reported for each punch: metres from the centre spot and the GPS
-- accuracy (± metres). NULL for punches made before the rule, or edited by an admin.
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS punch_in_distance_m REAL;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS punch_in_accuracy_m REAL;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS punch_out_distance_m REAL;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS punch_out_accuracy_m REAL;
