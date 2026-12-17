-- One private "Automatic tasks" chat per staff member (see utils/autoTaskChat.js).
--
-- Tasks Sahayi makes by itself (stuck applications, portal checks, missing numbers, scheduled
-- tasks) each used to open a chat for their application. From now on they go to the staff
-- member's own chat: context_type = 'auto_tasks', context_id = staff id.
--
-- This moves the open ones there and hides the application chats that held nothing else.
-- Hidden = 'archived': nothing is deleted, and a new message or "Open service chat" brings a
-- chat back. Chats where a person wrote something, gave a task, or that somebody pinned stay.
-- Safe to run twice.

CREATE UNIQUE INDEX IF NOT EXISTS uniq_auto_tasks_chat
  ON chat_conversations (context_id) WHERE context_type = 'auto_tasks';

-- Cards are looked up by the chat their task is in
CREATE INDEX IF NOT EXISTS idx_tasks_conversation ON tasks (conversation_id);

-- Automatic tasks that are still in another chat
CREATE TEMP TABLE auto_task_cards ON COMMIT DROP AS
SELECT t.id AS task_id, t.assigned_to AS staff_id, t.status, m.id AS message_id, m.conversation_id
  FROM tasks t
  JOIN chat_conversations c ON c.id = t.conversation_id AND c.context_type IS DISTINCT FROM 'auto_tasks'
  JOIN chat_messages m ON m.conversation_id = c.id AND m.message_type = 'task'
                      AND m.sender_type = 'system' AND m.message = t.id::text
 WHERE t.source IN ('status_overdue', 'portal_agent', 'scheduled')
   AND t.assigned_by IS NULL
   AND t.assigned_to IS NOT NULL;

INSERT INTO chat_conversations (name, is_group, channel, context_type, context_id, centre_id, created_by, status, created_at)
SELECT DISTINCT 'Automatic tasks', false, 'internal', 'auto_tasks', a.staff_id, NULL::int, a.staff_id, 'active', NOW()::timestamp
  FROM auto_task_cards a
  JOIN staff s ON s.id = a.staff_id
 WHERE a.status IN ('pending', 'in_progress')
   AND NOT EXISTS (SELECT 1 FROM chat_conversations x WHERE x.context_type = 'auto_tasks' AND x.context_id = a.staff_id);

INSERT INTO chat_participants (conversation_id, staff_id, participant_type, role, joined_at)
SELECT c.id, c.context_id, 'staff', 'owner', NOW()
  FROM chat_conversations c
 WHERE c.context_type = 'auto_tasks'
ON CONFLICT (conversation_id, staff_id) DO NOTHING;

UPDATE chat_messages m
   SET conversation_id = c.id
  FROM auto_task_cards a
  JOIN chat_conversations c ON c.context_type = 'auto_tasks' AND c.context_id = a.staff_id
 WHERE m.id = a.message_id AND a.status IN ('pending', 'in_progress');

UPDATE tasks t
   SET conversation_id = c.id
  FROM auto_task_cards a
  JOIN chat_conversations c ON c.context_type = 'auto_tasks' AND c.context_id = a.staff_id
 WHERE t.id = a.task_id AND a.status IN ('pending', 'in_progress');

UPDATE chat_conversations c
   SET last_message_at = x.last_at, updated_at = NOW()
  FROM (SELECT conversation_id, MAX(created_at) AS last_at FROM chat_messages WHERE is_deleted = false GROUP BY 1) x
 WHERE x.conversation_id = c.id AND c.context_type = 'auto_tasks';

-- Application chats that held only automatic tasks
CREATE TEMP TABLE auto_only_chats ON COMMIT DROP AS
SELECT c.id
  FROM chat_conversations c
 WHERE c.id IN (SELECT conversation_id FROM auto_task_cards)
   AND c.context_type = 'service_entry'
   AND c.status = 'active'
   AND NOT EXISTS (SELECT 1 FROM chat_participants p WHERE p.conversation_id = c.id AND p.pinned_at IS NOT NULL)
   AND NOT EXISTS (
     SELECT 1 FROM chat_messages m
      WHERE m.conversation_id = c.id
        AND m.is_deleted = false
        AND m.id NOT IN (SELECT message_id FROM auto_task_cards)
        AND NOT (m.sender_type = 'system' AND m.message LIKE '✅ Task completed:%'));

-- What is left in them must not keep counting as unread
INSERT INTO chat_message_reads (message_id, staff_id, read_at)
SELECT m.id, p.staff_id, NOW()
  FROM auto_only_chats a
  JOIN chat_messages m ON m.conversation_id = a.id AND m.is_deleted = false
  JOIN chat_participants p ON p.conversation_id = a.id AND p.staff_id IS NOT NULL
ON CONFLICT (message_id, staff_id) DO NOTHING;

UPDATE chat_conversations
   SET status = 'archived', archived_at = NOW(), updated_at = NOW()
 WHERE id IN (SELECT id FROM auto_only_chats);
