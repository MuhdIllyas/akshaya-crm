-- Each staff member's colour theme (Settings → sidebar theme picker), saved on the
-- account so it follows them to any computer. NULL means the default (ocean).
ALTER TABLE staff ADD COLUMN IF NOT EXISTS ui_theme TEXT;
