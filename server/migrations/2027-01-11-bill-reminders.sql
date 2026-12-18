-- Bills & Renewals: reminders sent on WhatsApp from Sahayi, in Malayalam or English. Safe to run twice.

-- The language a customer was last written to in: offered first the next time
ALTER TABLE bill_accounts ADD COLUMN IF NOT EXISTS message_lang TEXT CHECK (message_lang IN ('ml', 'en'));
-- The language of a reminder Sahayi sent. NULL: staff contacted the customer themselves
ALTER TABLE bill_contacts ADD COLUMN IF NOT EXISTS lang TEXT;
