// "Ask the customer" on a task about a service: sends the customer the usual application status
// message on WhatsApp, with what staff wrote as its note ("Please bring the original ration card").
//
// It uses the approved status template, so it also reaches customers who haven't written to the
// centre in the last 24 hours. Staff always see and can change the text before it goes.

import pool from "../db.js";
import { logActivity } from "./activityLogger.js";
import { cleanParam } from "./automationParams.js";
import { sendMessage } from "./messageRouter.js";
import { resolveStatusList, currentStatus } from "./statusLists.js";
import { PORTALS, lastState } from "./portalAgents.js";
import { PORTAL_SQL } from "./agentsStart.js";

export const MAX_TEXT = 400;       // the template has room for about this much
const QUIET_FROM = 21, QUIET_TO = 8; // as scheduled reminders: no messages from 9 PM to 8 AM
const AGAIN_AFTER_S = 60;          // a double click never sends twice

const fail = (status, message) => Object.assign(new Error(message), { status });
const istHour = () => Number(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata", hour: "numeric", hourCycle: "h23" }));

async function loadTask(id, user) {
  if (!Number.isInteger(Number(id)) || Number(id) <= 0) throw fail(404, "Task not found");
  const { rows } = await pool.query(
    `SELECT t.id, t.title, t.status AS task_status, t.source, t.assigned_to, t.related_service_entry_id, t.customer_asked_at, t.customer_asked_text, t.customer_asked_by,
            ab.name AS customer_asked_by_name,
            se.customer_name, se.phone, sf.centre_id,
            s.name AS service_name, ${PORTAL_SQL} AS portal, s.status_list AS service_list, sub.name AS subcategory_name, sub.status_list AS sub_list,
            st.id AS tracking_id, st.application_number, st.status, st.status_key, st.current_step, st.public_token, st.portal_state, st.tracking_values
       FROM tasks t
       LEFT JOIN service_entries se ON se.id = t.related_service_entry_id
       LEFT JOIN staff sf ON sf.id = se.staff_id
       LEFT JOIN services s ON s.id = se.category_id
       LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
       LEFT JOIN staff ab ON ab.id = t.customer_asked_by
       LEFT JOIN LATERAL (SELECT * FROM service_tracking x WHERE x.service_entry_id = se.id
                           ORDER BY (x.id = t.related_tracking_id) DESC NULLS LAST, x.id LIMIT 1) st ON TRUE
      WHERE t.id = $1`,
    [Number(id)]
  );
  const t = rows[0];
  if (!t) throw fail(404, "Task not found");
  const admin = user.role === "superadmin" || (user.role === "admin" && Number(user.centre_id) === Number(t.centre_id));
  if (!admin && Number(t.assigned_to) !== Number(user.id)) throw fail(403, "Only the person this task is with, or an admin, can message the customer from it");
  if (!t.related_service_entry_id || !t.centre_id) throw fail(400, "This task isn't linked to a service entry");
  return t;
}

/** Between 9 PM and 8 AM customers are not messaged. */
export const isQuietNow = () => istHour() >= QUIET_FROM || istHour() < QUIET_TO;

/** Why the customer can't be messaged, in words for staff; null when they can. */
function blockedBy(t) {
  if (!["pending", "in_progress"].includes(t.task_status || "pending")) return "This task is closed.";
  if (!String(t.phone || "").replace(/\D/g, "")) return "This entry has no customer phone number.";
  if (!t.tracking_id || !t.public_token) return "This entry isn't being tracked yet, so there is no status message to send.";
  if (isQuietNow()) return "Customers are not messaged between 9 PM and 8 AM.";
  return null;
}

/** What to start from: the portal's own words when it sent the application back, else nothing. */
function draftFor(t) {
  const portal = PORTALS[t.portal];
  const state = portal ? lastState(portal, t) : null;
  if (!state || !["returned", "closed"].includes(state.outcome)) return "";
  return `${portal.label} has sent your application back: "${state.label}". Please contact us with the required documents or corrections so that we can submit it again.`.slice(0, MAX_TEXT);
}

const askedInfo = (t) => (t.customer_asked_at
  ? { at: t.customer_asked_at, by: t.customer_asked_by_name || null, text: t.customer_asked_text }
  : null);

export async function askPreview(taskId, user) {
  const t = await loadTask(taskId, user);
  const item = currentStatus(resolveStatusList(t.service_list, t.sub_list), t.status_key, t.status, t.current_step);
  return {
    customer: t.customer_name, phone: t.phone, service: [t.service_name, t.subcategory_name].filter(Boolean).join(" – "),
    applicationNumber: t.application_number || null, statusLabel: item?.label || null,
    draft: draftFor(t), blocked: blockedBy(t), asked: askedInfo(t), max: MAX_TEXT,
  };
}

export async function askCustomer(taskId, user, rawText, io) {
  const t = await loadTask(taskId, user);
  const text = cleanParam(String(rawText || "").slice(0, MAX_TEXT));
  if (text === "-" || text.length < 5) throw fail(400, "Write what you need from the customer first");
  const blocked = blockedBy(t);
  if (blocked) throw fail(400, blocked);

  // Claimed before sending, so two clicks (or two people) can't both send
  const claim = await pool.query(
    `UPDATE tasks SET customer_asked_at = NOW(), customer_asked_by = $2, customer_asked_text = $3
      WHERE id = $1 AND (customer_asked_at IS NULL OR customer_asked_at < NOW() - make_interval(secs => $4))
      RETURNING customer_asked_at`,
    [t.id, user.id, text, AGAIN_AFTER_S]
  );
  if (!claim.rows.length) throw fail(409, "A message was sent from this task just now");

  const item = currentStatus(resolveStatusList(t.service_list, t.sub_list), t.status_key, t.status, t.current_step);
  const { notifyAfterCommit } = await import("../routes/servicetracking.js");
  const sent = await notifyAfterCommit(t.related_service_entry_id, t.status, item?.label || t.current_step, text,
    t.public_token, t.application_number, item?.label);

  if (!sent?.success) {
    await pool.query(
      `UPDATE tasks SET customer_asked_at = $2, customer_asked_text = $3, customer_asked_by = $4 WHERE id = $1`,
      [t.id, t.customer_asked_at, t.customer_asked_text, t.customer_asked_by]
    );
    const setup = /^(no_account_mapped|template_unmapped)$/.test(sent?.error || "");
    throw fail(502, setup ? "WhatsApp isn't set up for this centre, so nothing was sent." : "WhatsApp didn't accept the message, so nothing was sent. Call the customer instead.");
  }

  await logActivity({
    centre_id: t.centre_id, related_type: "service_tracking", related_id: t.tracking_id,
    action: "Customer asked", description: `Asked the customer on WhatsApp from the task "${t.title}"`,
    performed_by: user.id, performed_by_role: user.role,
  }).catch((e) => console.error("[ask customer] activity log failed:", e.message));
  const asked = `📨 Asked about ${t.service_name || "the application"}${t.application_number ? ` (${t.application_number})` : ""}:\n${text}`;
  await noteInChat(t.centre_id, t.phone, asked, io).catch((e) => console.error("[ask customer] chat line failed:", e.message));

  return { ok: true, asked: askedInfo(await loadTask(taskId, user)) };
}

/** A line in the customer's WhatsApp chat, if there is one, so whoever reads the reply knows what was sent. */
export async function noteInChat(centreId, phone, message, io) {
  const { rows } = await pool.query(
    `SELECT id FROM chat_conversations
      WHERE channel = 'whatsapp' AND centre_id = $1 AND status <> 'deleted'
        AND RIGHT(regexp_replace(COALESCE(phone_number, ''), '\\D', '', 'g'), 10) = $2
      ORDER BY last_message_at DESC NULLS LAST LIMIT 1`,
    [centreId, String(phone).replace(/\D/g, "").slice(-10)]
  );
  if (!rows.length) return;
  await sendMessage({
    conversation_id: rows[0].id, sender_id: null, sender_type: "system",
    message,
    message_type: "template", direction: "outgoing", io,
  });
}
