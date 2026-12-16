// The "Automatic tasks" chat: one private chat per staff member that holds every task Sahayi
// makes for them (stuck applications, portal checks, missing numbers, scheduled tasks), instead
// of one chat per application. Tasks given by a person stay in the normal chats.
//
//   chat_conversations: channel = 'internal', context_type = 'auto_tasks', context_id = <staff id>,
//                       centre_id = NULL (it follows the person, also to another centre)
//   chat_messages:      one 'task' card per task, as in any chat
//
// The service behind a task comes from the task itself (tasks.related_service_entry_id).

import pool from "../db.js";
import { io } from "../server.js";
import { getUnreadCount } from "./messageRouter.js";

export const AUTO_TASKS = "auto_tasks";
export const AUTO_TASKS_NAME = "Automatic tasks";

/** The staff member's "Automatic tasks" chat, made the first time it is needed. */
export async function getAutoTaskChat(db, staffId) {
  const find = async () =>
    (await db.query(
      `SELECT * FROM chat_conversations WHERE channel = 'internal' AND context_type = $1 AND context_id = $2`,
      [AUTO_TASKS, staffId]
    )).rows[0];

  let chat = await find();
  if (!chat) {
    // Two jobs at the same moment: the unique index lets only one of them make it
    await db.query(
      `INSERT INTO chat_conversations (name, is_group, channel, context_type, context_id, centre_id, created_by, status, created_at)
       VALUES ($1, false, 'internal', $2, $3, NULL, $3, 'active', NOW())
       ON CONFLICT DO NOTHING`,
      [AUTO_TASKS_NAME, AUTO_TASKS, staffId]
    );
    chat = await find();
  }
  if (chat.status !== "active") {
    await db.query(`UPDATE chat_conversations SET status = 'active', archived_at = NULL WHERE id = $1`, [chat.id]);
    chat.status = "active";
  }
  await db.query(
    `INSERT INTO chat_participants (conversation_id, staff_id, participant_type, role, joined_at)
     VALUES ($1, $2, 'staff', 'owner', NOW()) ON CONFLICT (conversation_id, staff_id) DO NOTHING`,
    [chat.id, staffId]
  );
  return chat;
}

/** Tells the owner's open Messenger about a new card (also when the chat itself is new). */
export async function announceAutoCard(staffId, message, task) {
  const payload = { ...message, data: task, live_task_data: task };
  const conversationId = Number(message.conversation_id);
  const unread = await getUnreadCount(staffId, conversationId);
  io.to(`user:${staffId}`).emit("new_message", payload);
  io.to(`user:${staffId}`).emit("conversation_updated", {
    conversationId,
    unread,
    lastMessage: message.message,
    lastMessageSenderId: null,
    lastMessageSender: null,
    lastMessageSenderType: "system",
    time: message.created_at,
  });
}

const SHOW_AFTER_MS = 1000;

/**
 * Call after tasks were completed, closed or reopened, with the same client when in a transaction.
 * A closed task no longer counts as unread in the "Automatic tasks" chat, and its card changes in
 * every Messenger that is open. The card is announced a moment later, read again from the
 * database, so a transaction that is rolled back announces nothing wrong.
 */
export async function settleTaskCards(db, taskIds) {
  const ids = [...new Set((taskIds || []).map(Number).filter(Boolean))];
  if (!ids.length) return;
  await db.query(
    `INSERT INTO chat_message_reads (message_id, staff_id, read_at)
     SELECT m.id, c.context_id, NOW()
       FROM tasks t
       JOIN chat_conversations c ON c.id = t.conversation_id AND c.context_type = $2
       JOIN chat_messages m ON m.conversation_id = c.id AND m.message_type = 'task' AND m.message = t.id::text
      WHERE t.id = ANY($1::int[]) AND t.status NOT IN ('pending', 'in_progress')
     ON CONFLICT (message_id, staff_id) DO NOTHING`,
    [ids, AUTO_TASKS]
  );
  setTimeout(() => {
    announceTaskCards(ids).catch((e) => console.error("Non-fatal: task card update failed:", e.message));
  }, SHOW_AFTER_MS);
}

async function announceTaskCards(ids) {
  const { rows } = await pool.query(
    `SELECT row_to_json(t) AS task, t.conversation_id, c.context_type, p.staff_id
       FROM tasks t
       JOIN chat_conversations c ON c.id = t.conversation_id
       JOIN chat_participants p ON p.conversation_id = c.id AND p.participant_type = 'staff'
      WHERE t.id = ANY($1::int[])`,
    [ids]
  );
  const counted = new Set();
  for (const r of rows) {
    const conversationId = Number(r.conversation_id);
    io.to(`user:${r.staff_id}`).emit("task_card_updated", { conversationId, task: r.task });
    if (r.context_type !== AUTO_TASKS || counted.has(conversationId)) continue;
    counted.add(conversationId);
    io.to(`user:${r.staff_id}`).emit("unread_update", {
      conversationId,
      unread: await getUnreadCount(r.staff_id, conversationId),
    });
  }
}

/**
 * An automatic task was given to someone else: its card moves to that person's own chat (adding
 * them to this one would show them somebody's private list). Returns a function to call after
 * COMMIT, or null when the task isn't in such a chat.
 */
export async function moveAutoTaskCard(db, taskId, newStaffId) {
  const { rows } = await db.query(
    `SELECT c.id, c.context_id FROM tasks t JOIN chat_conversations c ON c.id = t.conversation_id
      WHERE t.id = $1 AND c.context_type = $2`,
    [taskId, AUTO_TASKS]
  );
  const from = rows[0];
  if (!from) return null;
  if (Number(from.context_id) === Number(newStaffId)) return () => settleTaskCards(pool, [taskId]);

  const to = await getAutoTaskChat(db, newStaffId);
  const { rows: cards } = await db.query(
    `UPDATE chat_messages SET conversation_id = $1, created_at = NOW()
      WHERE conversation_id = $2 AND message_type = 'task' AND message = $3
      RETURNING *`,
    [to.id, from.id, String(taskId)]
  );
  await db.query(`DELETE FROM chat_message_reads WHERE message_id = ANY($1::int[])`, [cards.map((c) => c.id)]);
  await db.query(`UPDATE tasks SET conversation_id = $1 WHERE id = $2`, [to.id, taskId]);
  await db.query(`UPDATE chat_conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1`, [to.id]);

  return async () => {
    try {
      const task = (await pool.query(`SELECT * FROM tasks WHERE id = $1`, [taskId])).rows[0];
      for (const card of cards) {
        io.to(`user:${from.context_id}`).emit("message_deleted", { conversationId: Number(from.id), messageId: card.id });
        await announceAutoCard(newStaffId, card, task);
      }
      io.to(`user:${from.context_id}`).emit("unread_update", {
        conversationId: Number(from.id),
        unread: await getUnreadCount(from.context_id, from.id),
      });
    } catch (e) {
      console.error("Non-fatal: moved task card not announced:", e.message);
    }
  };
}
