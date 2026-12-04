-- Messenger: internal notes and "Done" chats.
--
-- is_internal: a staff-only note written inside a customer chat. It is never
-- sent to WhatsApp and never shown in the customer portal.
-- Done chats reuse chat_conversations.status = 'archived' (archived_at is when
-- the chat was closed). A new message brings the chat back to 'active'.

ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS is_internal BOOLEAN NOT NULL DEFAULT false;

-- The daily auto-close job looks for quiet active chats.
CREATE INDEX IF NOT EXISTS idx_chat_conversations_status_last_msg
  ON chat_conversations (status, last_message_at);
