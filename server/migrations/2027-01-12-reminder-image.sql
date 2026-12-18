-- Bills & Renewals: the picture at the top of the WhatsApp bill reminder, one per WhatsApp account.
-- It names the centre, like the footer of the template. Safe to run twice.
ALTER TABLE communication_accounts ADD COLUMN IF NOT EXISTS reminder_image TEXT;
