-- Photo background (My Profile → Background photo): the staff member's own picture behind
-- every page, and what the app needs to match its colours (the photo's colours, the one
-- picked, blur and card strength). Used while staff.ui_theme = 'photo'; kept when they
-- switch to another theme so they can switch back.
ALTER TABLE staff ADD COLUMN IF NOT EXISTS ui_photo TEXT;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS ui_photo_settings JSONB;
