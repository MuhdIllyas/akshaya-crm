// Follow-up tasks for applications that are stuck.
//
// An application gets ONE task for the staff member handling it when either:
//   - it has been in its status longer than that status's "usual days"
//     (Service Management → Statuses), or
//   - its status is in the Follow-up stage (e.g. "Delayed", "On hold") and has
//     no usual days, which means "follow it up now".
//
// The task closes by itself when the application's status changes. One stay in a
// status never makes two tasks (tasks.follow_up_ref is unique); if the application
// later comes back into the same status, that new stay can get a new task.
//
// To keep the first run from burying staff in old work, only statuses changed in
// the last LOOKBACK_DAYS count, and one person gets at most MAX_PER_STAFF new
// tasks per run (oldest first; the rest come on the next run).

import pool from "../db.js";
import { createTask, SYSTEM_ACTOR } from "../services/taskService.js";
import { resolveStatusList, currentStatus } from "./statusLists.js";
import { activeStaffSql } from "./staffStatus.js";
import { followedSql, PORTAL_SQL } from "./agentsStart.js";
import { settleTaskCards } from "./autoTaskChat.js";

export const FOLLOW_UP_SOURCE = "status_overdue";
// Tasks the portal agents make (returned / closed on K-SMART…). Like follow-ups, they belong to
// the status that made them, so they close when the application moves on.
export const PORTAL_TASK_SOURCE = "portal_agent";
const AUTO_SOURCES = [FOLLOW_UP_SOURCE, PORTAL_TASK_SOURCE];
const LOOKBACK_DAYS = 60;
const MAX_PER_STAFF = 10;

const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Applications that need a follow-up task now, oldest stay first. includeAsked: also those a portal task already asks about. */
export async function findFollowUps(db = pool, { trackingIds = null, includeAsked = false } = {}) {
  const { rows } = await db.query(
    `SELECT st.id, st.status, st.status_key, st.current_step, st.application_number,
            EXTRACT(EPOCH FROM st.status_changed_at)::bigint AS since_epoch,
            FLOOR(EXTRACT(EPOCH FROM (LOCALTIMESTAMP - st.status_changed_at)) / 86400)::int AS age_days,
            se.id AS entry_id, se.customer_name, se.phone, se.category_id, se.subcategory_id,
            s.name AS service_name, sub.name AS subcategory_name, ${PORTAL_SQL} AS portal,
            s.status_list AS service_status_list, sub.status_list AS sub_status_list,
            CASE WHEN asg.id IS NOT NULL AND ${activeStaffSql("asg")} THEN asg.id
                 WHEN own.id IS NOT NULL AND ${activeStaffSql("own")} THEN own.id END AS staff_id
       FROM service_tracking st
       JOIN service_entries se ON se.id = st.service_entry_id
       LEFT JOIN services s ON s.id = se.category_id
       LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
       LEFT JOIN staff asg ON asg.id = st.assigned_to
       LEFT JOIN staff own ON own.id = se.staff_id
      WHERE st.status IN ('pending', 'in_progress', 'resubmit', 'rejected')
        AND st.status_key IS NOT NULL
        AND st.status_changed_at IS NOT NULL
        AND ${followedSql()}
        AND st.status_changed_at >= LOCALTIMESTAMP - make_interval(days => $1)
        AND ($2::int[] IS NULL OR st.id = ANY($2::int[]))
        -- a portal task ("On hold", "Returned…") already asks staff to follow this status up
        AND ($3::boolean OR NOT EXISTS (SELECT 1 FROM tasks pt WHERE pt.related_tracking_id = st.id AND pt.source = '${PORTAL_TASK_SOURCE}'
                          AND pt.status IN ('pending', 'in_progress') AND pt.follow_up_ref NOT LIKE 'portal:%:file_number:%'
                          AND pt.follow_up_ref NOT LIKE 'portal:%:app_number'))
      ORDER BY st.status_changed_at ASC`,
    [LOOKBACK_DAYS, trackingIds, includeAsked]
  );

  const due = [];
  for (const row of rows) {
    if (!row.staff_id) continue; // nobody active to give it to
    const list = resolveStatusList(row.service_status_list, row.sub_status_list);
    const item = currentStatus(list, row.status_key, row.status, row.current_step);
    if (!item?.key || item.key !== row.status_key || item.stage === "completed") continue;
    const late = item.days && row.age_days >= item.days;
    const followUpStage = item.stage === "rejected" && !item.days;
    if (!late && !followUpStage) continue;
    due.push({ ...row, item, reason: late ? "late" : "follow_up" });
  }
  return due;
}

function taskText(a) {
  const service = [a.service_name, a.subcategory_name].filter(Boolean).join(" · ") || "Application";
  const who = a.customer_name || "Customer";
  const stay = a.age_days >= 1 ? plural(a.age_days, "day") : "today";
  const title =
    a.reason === "late"
      ? `Follow up: ${who} – ${service} at "${a.item.label}" for ${stay}`
      : `Follow up: ${who} – ${service} is "${a.item.label}"`;
  const lines = [
    a.reason === "late"
      ? `This application has been at "${a.item.label}" for ${stay}; it usually takes ${plural(a.item.days, "day")}.`
      : `This application's status is "${a.item.label}". Find out what is holding it up.`,
    a.application_number ? `Application no.: ${a.application_number}` : null,
    `Tracking no.: TR-${a.id}`,
    "Check the portal or call the office, then update the status. This task closes by itself when the status changes.",
  ];
  return { title: title.slice(0, 250), description: lines.filter(Boolean).join("\n") };
}

/** Make the follow-up tasks that are due. Returns how many were created.
 *  `trackingIds` limits the run to those applications (tests). */
export async function runStatusFollowUps({ trackingIds = null } = {}) {
  const due = await findFollowUps(pool, { trackingIds });
  if (!due.length) return 0;

  // Which stays already have a task (open or done)
  const refs = due.map((a) => `${a.id}:${a.status_key}:${a.since_epoch}`);
  const have = new Set(
    (await pool.query(`SELECT follow_up_ref FROM tasks WHERE follow_up_ref = ANY($1::text[])`, [refs])).rows.map(
      (r) => r.follow_up_ref
    )
  );

  const perStaff = new Map();
  let made = 0;
  for (const a of due) {
    const ref = `${a.id}:${a.status_key}:${a.since_epoch}`;
    if (have.has(ref)) continue;
    const count = perStaff.get(a.staff_id) || 0;
    if (count >= MAX_PER_STAFF) continue;

    const { title, description } = taskText(a);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { task, runSideEffects } = await createTask(
        {
          actor: SYSTEM_ACTOR,
          title,
          description,
          assigned_to: a.staff_id,
          due_date: todayIST(),
          priority: a.reason === "follow_up" || a.age_days >= a.item.days * 2 ? "high" : "medium",
          related_service_id: a.category_id,
          related_service_entry_id: a.entry_id,
          source: FOLLOW_UP_SOURCE,
          customer_name: a.customer_name,
          customer_phone: a.phone,
        },
        client
      );
      await client.query(`UPDATE tasks SET related_tracking_id = $1, follow_up_ref = $2 WHERE id = $3`, [
        a.id,
        ref,
        task.id,
      ]);
      await client.query("COMMIT");
      await runSideEffects?.();
      perStaff.set(a.staff_id, count + 1);
      made += 1;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      // 23505 = another run made it first
      if (err.code !== "23505") console.error(`[FollowUps] TR-${a.id} failed:`, err.message);
    } finally {
      client.release();
    }
  }
  return made;
}

/**
 * Close the open automatic tasks of an application (follow-ups and portal tasks; never tasks
 * people made). Call it whenever its status changes (inside the caller's transaction when it
 * has one). "Get the passport file number" stays open while that number is still missing, and
 * "Add the application number" while the application is open (the portal round closes it once
 * the number is there).
 */
export async function closeFollowUps(db, trackingId) {
  const { rows } = await db.query(
    `UPDATE tasks
        SET status = 'completed', completed_at = NOW(), updated_at = NOW()
      WHERE related_tracking_id = $1
        AND source = ANY($2::text[])
        AND status IN ('pending', 'in_progress')
        AND NOT (COALESCE(follow_up_ref, '') LIKE 'portal:%:file_number:%' AND EXISTS (
              SELECT 1 FROM service_tracking st WHERE st.id = $1
                 AND st.status IN ('pending', 'in_progress', 'resubmit', 'rejected')
                 AND COALESCE(st.tracking_values->>'file_number', '') = ''))
        AND NOT (COALESCE(follow_up_ref, '') LIKE 'portal:%:app_number' AND EXISTS (
              SELECT 1 FROM service_tracking st WHERE st.id = $1
                 AND st.status IN ('pending', 'in_progress', 'resubmit', 'rejected')))
      RETURNING id`,
    [trackingId, AUTO_SOURCES]
  );
  if (rows.length) {
    await db.query(`DELETE FROM calendar_events WHERE related_task_id = ANY($1::int[])`, [rows.map((r) => r.id)]);
    await settleTaskCards(db, rows.map((r) => r.id));
  }
  return rows.length;
}
