// Portal agents: check an application's status on its government portal and update Sahayi.
//
// A service is checked on a portal when services.portal is set (Service Management).
// Each open application of such a service with an application number is checked about once a
// day (cron below, in small batches), or at once with "Check now".
//
// What a result does (agreed with the centre, 2026-12-14):
//   - approved  → the service's "Approved" status (else its first completed one): the customer gets
//                 the usual status message ("Approved") and the review request, as when staff complete it.
//   - returned  → the service's resubmit status + a task for the staff member to contact the customer.
//   - running   → nothing changes, unless the application was in resubmit after a return:
//                 then it moves back to in progress (the portal took the corrections).
//   - closed without approval → a task for the staff member; the status is left to them.
// The status only ever moves this way; a failed check never changes anything but the error line.
// Customers are messaged only for portal changes from the last 3 days, so the first run over old
// applications quietly brings them up to date instead of sending old news.

import pool from "../db.js";
import { logActivity } from "./activityLogger.js";
import { closeFollowUps, PORTAL_TASK_SOURCE } from "./statusFollowUps.js";
import { createTask, SYSTEM_ACTOR } from "../services/taskService.js";
import { activeStaffSql } from "./staffStatus.js";
import {
  resolveStatusList, findStatus, currentStatus, statusForStage, progressFor, normalizeStage, STAGES,
} from "./statusLists.js";
import * as ksmart from "./portals/ksmart.js";
import * as edistrict from "./portals/edistrict.js";
import * as uidai from "./portals/uidai.js";
import * as utiitsl from "./portals/utiitsl.js";

// A portal with check() is checked automatically; one of kind "link" only gives staff a link that
// opens the application on the portal (its site turns away anything but a real browser).
export const PORTALS = { ksmart, edistrict, uidai, utiitsl };
/** An application number as a portal compares it (UIDAI: no spaces or slashes). */
export const portalNumber = (portal, n) => (portal?.cleanNumber ? portal.cleanNumber(n) : String(n || "").trim());
export const PORTAL_OPTIONS = Object.entries(PORTALS).map(([key, p]) => ({ key, label: p.label, kind: p.kind || "check" }));
export const isChecked = (key) => typeof PORTALS[key]?.check === "function";
const CHECKED_PORTALS = Object.keys(PORTALS).filter(isChecked);

const DAY_MS = 86_400_000;
const FRESH_DAYS = 3;          // portal changes newer than this message the customer
const RETRY_AFTER_ERROR_H = 3; // a failed check is tried again after this many hours
const BATCH = 40;              // applications per cron run
const PAUSE_MS = 2_000;        // between two checks, to be gentle with the portal
const MANUAL_MIN_GAP_MS = 60_000;
const TASK_SOURCE = PORTAL_TASK_SOURCE;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** Portal times ("2026-12-14T09:13:20", India time) → Date. */
const portalTime = (s) => (s ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}+05:30`) : null);
const isFresh = (since) => {
  const d = portalTime(since);
  return !d || Number.isNaN(d.getTime()) ? false : Date.now() - d.getTime() <= FRESH_DAYS * DAY_MS;
};

/**
 * Checked less than a minute ago? The database works out the age: portal_checked_at has no time
 * zone, so a server whose clock isn't on India time would read it as hours in the future.
 */
const justChecked = (row) => row.checked_ms_ago != null && Number(row.checked_ms_ago) < MANUAL_MIN_GAP_MS;

async function loadApplication(db, trackingId, lock = false) {
  const { rows } = await db.query(
    `SELECT st.*, se.category_id, se.subcategory_id, se.customer_name, se.phone, se.staff_id AS entry_staff_id,
            se.customer_service_id, sf.centre_id, s.name AS service_name, s.portal,
            s.status_list AS service_list, sub.status_list AS sub_list,
            EXTRACT(EPOCH FROM (LOCALTIMESTAMP - st.portal_checked_at)) * 1000 AS checked_ms_ago
       FROM service_tracking st
       JOIN service_entries se ON se.id = st.service_entry_id
       JOIN services s ON s.id = se.category_id
       LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
       LEFT JOIN staff sf ON sf.id = se.staff_id
      WHERE st.id = $1 ${lock ? "FOR UPDATE OF st" : ""}`,
    [trackingId]
  );
  return rows[0] || null;
}

/** What Sahayi should do with this result: { item, why } or null. */
function decide(list, row, result) {
  const stage = normalizeStage(row.status);
  if (!STAGES.includes(stage) || stage === "completed") return null; // cancelled, under review, done
  const prevOutcome = row.portal_state?.outcome || null;
  if (result.outcome === "approved") {
    return { item: findStatus(list, "approved") || statusForStage(list, "completed"), why: "approved" };
  }
  if (result.outcome === "returned" && stage !== "resubmit") {
    return { item: statusForStage(list, "resubmit"), why: "returned" };
  }
  if (result.outcome === "running" && stage === "resubmit" && prevOutcome === "returned") {
    return { item: statusForStage(list, "in_progress"), why: "resubmitted" };
  }
  // Portals that say only "Processing" (eDistrict): a pending application has moved on, and one
  // marked rejected isn't (a "Delayed" one is still processing, only late, so it stays)
  if (result.outcome === "running" && result.movesPending) {
    const cur = currentStatus(list, row.status_key, row.status, row.current_step);
    const delayed = /delay/i.test(`${cur?.key || ""} ${cur?.label || ""}`);
    if (stage === "pending" || (stage === "rejected" && !delayed)) {
      return { item: statusForStage(list, "in_progress"), why: "processing" };
    }
  }
  return null;
}

/**
 * Checks one application now and applies the result.
 * @returns {{ ok, outcome?, label?, error?, statusChanged?: {from,to}, skipped?: string }}
 */
export async function checkApplication(trackingId, { manual = false, staffId = null } = {}) {
  const row = await loadApplication(pool, trackingId);
  if (!row) return { ok: false, error: "Application not found" };
  const portal = PORTALS[row.portal];
  if (!portal) return { ok: false, error: "This service isn't checked on a portal" };
  if (!isChecked(row.portal)) return { ok: false, error: `${portal.label} can't be checked automatically` };

  if (manual && justChecked(row)) {
    return { ok: true, skipped: "Checked less than a minute ago", outcome: row.portal_state?.outcome, label: row.portal_state?.label };
  }

  const number = String(row.application_number || "").trim();
  if (!portal.numberOk(number)) {
    await pool.query(
      `UPDATE service_tracking SET portal_checked_at = NOW(), portal_error = $2,
              portal_next_check_at = NOW() + INTERVAL '1 day' WHERE id = $1`,
      [trackingId, `Add the ${portal.label} application number to check it.`]
    );
    return { ok: false, error: `No ${portal.label} application number yet` };
  }

  const result = await portal.check(number);

  if (!result.ok) {
    const retryHours = result.error === "not_found" ? 24 : RETRY_AFTER_ERROR_H;
    await pool.query(
      `UPDATE service_tracking SET portal_checked_at = NOW(), portal_error = $2,
              portal_next_check_at = NOW() + make_interval(hours => $3) WHERE id = $1`,
      [trackingId, result.message, retryHours]
    );
    await pool.query(
      `INSERT INTO portal_checks (service_tracking_id, portal, ok, error, manual, checked_by) VALUES ($1,$2,FALSE,$3,$4,$5)`,
      [trackingId, row.portal, result.message, manual, staffId]
    );
    return { ok: false, error: result.message };
  }

  return applyResult(row, portal, result, { manual, staffId, fresh: isFresh(result.since) });
}

/**
 * A status read off a link-only portal's page by the Sahayi browser extension, when a staff
 * member opened the application there. Applied like an automatic check.
 */
export async function reportPortalStatus(trackingId, { number, statusText, extra = {}, staffId = null }) {
  const row = await loadApplication(pool, trackingId);
  if (!row) return { ok: false, error: "Application not found" };
  const portal = PORTALS[row.portal];
  if (!portal?.parseStatus) return { ok: false, error: "This service isn't on a portal the extension reads" };
  const own = portalNumber(portal, row.application_number);
  if (!own || own !== portalNumber(portal, number)) {
    return { ok: false, error: `That page is for application ${number}, but this application's number is ${own || "not set"}` };
  }
  if (justChecked(row) && row.portal_state?.status === String(statusText || "").trim()) {
    return { ok: true, skipped: "Already updated a moment ago", message: "Already updated a moment ago.", outcome: row.portal_state.outcome, label: row.portal_state.label };
  }
  const result = portal.parseStatus(statusText, extra);
  if (!result.ok) return { ok: false, error: result.message };
  // Staff are looking at it now, so the customer gets the message as if staff changed it
  return applyResult(row, portal, result, { manual: true, staffId, fresh: true });
}

/** Saves a portal result and, when it calls for it, changes the Sahayi status. */
async function applyResult(row, portal, result, { manual, staffId, fresh }) {
  const trackingId = row.id;
  const number = String(row.application_number || "").trim();
  const prev = row.portal_state || null;
  const portalChanged = !prev || prev.status !== result.status || prev.stage !== result.stage;
  const state = {
    outcome: result.outcome, status: result.status, stage: result.stage, label: result.label,
    closed: result.closed, holder: result.holder, ref: result.ref, since: result.since, steps: result.steps,
  };

  // Apply: save the result and, when it calls for it, the Sahayi status — one transaction
  const db = await pool.connect();
  let applied = null;
  let keptLabel = null; // the Sahayi status when it stays as it is
  let keptWhy = null; // and why, when that may look odd
  let updated = null;
  try {
    await db.query("BEGIN");
    const cur = await loadApplication(db, trackingId, true);
    const list = resolveStatusList(cur.service_list, cur.sub_list);
    const decision = decide(list, cur, result);
    const fromItem = currentStatus(list, cur.status_key, cur.status, cur.current_step);
    keptLabel = fromItem.label;
    // A late application the portal still shows as processing: staff marked it Delayed on purpose
    if (!decision && result.outcome === "running" && /delay/i.test(`${fromItem.key || ""} ${fromItem.label || ""}`)) {
      keptWhy = `${portal.label} is still processing it`;
    }
    // Completed here, but the portal says otherwise: never moved back by itself, but say so
    if (normalizeStage(cur.status) === "completed" && ["running", "returned"].includes(result.outcome)) {
      keptWhy = "the two don't match, so check which one is right";
    }

    await db.query(
      `UPDATE service_tracking
          SET portal_state = $2::jsonb, portal_checked_at = NOW(), portal_ok_at = NOW(), portal_error = NULL,
              portal_changed_at = CASE WHEN $3 THEN NOW() ELSE portal_changed_at END,
              portal_next_check_at = CASE WHEN $4 THEN NULL ELSE NOW() + INTERVAL '1 day' END
        WHERE id = $1`,
      [trackingId, JSON.stringify(state), portalChanged, result.closed]
    );

    if (decision?.item && decision.item.key !== fromItem.key) {
      const toItem = decision.item;
      const note = `${portal.label}: ${result.label}${result.since ? ` (since ${result.since.slice(0, 10)})` : ""}`;
      const up = await db.query(
        `UPDATE service_tracking
            SET status = $2::text, status_key = $3, current_step = $4, progress = $5,
                status_changed_at = NOW(), updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 RETURNING *`,
        [trackingId, toItem.stage, toItem.key, toItem.label.slice(0, 100), progressFor(list, toItem.key, cur.progress || 0)]
      );
      updated = up.rows[0];
      await db.query(
        `INSERT INTO service_tracking_status_history
           (service_tracking_id, from_key, from_label, to_key, to_label, stage, source, note, changed_by)
         VALUES ($1, $2, $3, $4, $5, $6, 'agent', $7, $8)`,
        [trackingId, cur.status_key ? fromItem.key : null, cur.current_step || fromItem.label,
         toItem.key, toItem.label, toItem.stage, note, staffId]
      );
      await closeFollowUps(db, trackingId);
      if (cur.customer_service_id) {
        const { syncWithCustomerServices } = await import("../routes/servicetracking.js");
        await syncWithCustomerServices(db, updated, cur.customer_service_id);
      }
      applied = { from: cur.current_step || fromItem.label, to: toItem.label, item: toItem, why: decision.why };
    }

    await db.query(
      `INSERT INTO portal_checks
         (service_tracking_id, portal, ok, outcome, portal_status, portal_stage, summary, changed, status_applied, manual, checked_by)
       VALUES ($1,$2,TRUE,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [trackingId, row.portal, result.outcome, result.status, result.stage,
       [result.label, result.holder ? `with ${result.holder}` : null].filter(Boolean).join(", "),
       portalChanged, applied?.to || null, manual, staffId]
    );
    await db.query("COMMIT");
  } catch (err) {
    await db.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    db.release();
  }

  // "eDistrict returned application 118…": the service is named only when it adds something
  const service = String(row.service_name || "").trim();
  const application = service && !service.toLowerCase().includes(portal.label.toLowerCase())
    ? `${service} application ${number}` : `application ${number}`;

  // After the save: activity, customer message, review request, staff task
  if (portalChanged || applied) {
    await logActivity({
      centre_id: row.centre_id,
      related_type: "service_tracking",
      related_id: trackingId,
      action: `${portal.label} check`,
      description: `${portal.label}: ${result.label}${result.holder ? ` (with ${result.holder})` : ""}`
        + (applied ? `. Status ${applied.from} → ${applied.to}` : ""),
      performed_by: staffId,
      performed_by_role: staffId ? "staff" : "system",
    });
  }

  if (applied && fresh && applied.item.notify !== false) {
    try {
      const { notifyAfterCommit } = await import("../routes/servicetracking.js");
      await notifyAfterCommit(updated.service_entry_id, updated.status, applied.item.label, updated.notes,
        updated.public_token, updated.application_number, applied.item.label);
    } catch (err) {
      console.error("[portal agent] status message failed:", err.message);
    }
  }
  if (applied?.why === "approved" && fresh && !row.customer_service_id) {
    await requestReview(row).catch((err) => console.error("[portal agent] review request failed:", err.message));
  }
  if (result.outcome === "returned" && (applied || portalChanged)) {
    await staffTask(row, `returned:${result.since || todayIST()}`, {
      title: `Returned on ${portal.label}: ${row.customer_name || "customer"}`,
      description: `${portal.label} returned ${application}. `
        + "Contact the customer for missing documents or corrections, then resubmit the application.",
      priority: "high",
    });
  }
  if (result.outcome === "closed" && portalChanged) {
    await staffTask(row, `closed:${result.stage}:${result.since || todayIST()}`, {
      title: `${result.taskTitle || `Closed on ${portal.label} without approval`}: ${row.customer_name || "customer"}`,
      description: (result.taskTitle ? `${application.charAt(0).toUpperCase()}${application.slice(1)} on ${portal.label}. ` : `${portal.label} closed ${application} (${result.label}). `)
        + (result.taskNote || "Check it on the portal and update the application in Sahayi."),
      priority: "high",
    });
  }

  return {
    ok: true, outcome: result.outcome, label: result.label, holder: result.holder,
    // What happened, in words (the browser extension shows this on the portal page)
    message: applied
      ? `${portal.label} shows "${result.label}". Sahayi status changed to "${applied.to}".`
      : keptWhy
        ? `${portal.label} shows "${result.label}". Sahayi keeps "${keptLabel}": ${keptWhy}.`
        : `${portal.label} shows "${result.label}". Sahayi status stays "${keptLabel}".`,
    statusChanged: applied ? { from: applied.from, to: applied.to } : null,
  };
}

async function requestReview(row) {
  const done = await pool.query(`SELECT 1 FROM service_reviews WHERE tracking_id = $1 AND is_submitted = true LIMIT 1`, [row.id]);
  if (done.rows.length) return;
  const centre = (await pool.query(`SELECT name FROM centres WHERE id = $1`, [row.centre_id])).rows[0];
  const { createReviewRequest } = await import("../routes/reviews.js");
  // A moment after the status message, as when staff complete an application
  setTimeout(() => {
    createReviewRequest({
      centreId: row.centre_id, trackingId: row.id, serviceId: row.category_id, staffId: row.entry_staff_id,
      customerName: row.customer_name, customerPhone: row.phone, centreName: centre?.name || "Akshaya Sahayi",
    }).catch((err) => console.error("[portal agent] review request failed:", err.message));
  }, 2000);
}

/** One task per event (tasks.follow_up_ref is unique), for the assignee, else whoever made the entry. */
async function staffTask(row, refKey, { title, description, priority }) {
  const ref = `portal:${row.id}:${refKey}`;
  const have = await pool.query(`SELECT 1 FROM tasks WHERE follow_up_ref = $1`, [ref]);
  if (have.rows.length) return;
  const who = (await pool.query(
    `SELECT id FROM staff WHERE id = ANY($1::int[]) AND ${activeStaffSql()} ORDER BY array_position($1::int[], id) LIMIT 1`,
    [[row.assigned_to, row.entry_staff_id].filter(Boolean).map(Number)]
  )).rows[0];
  if (!who) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { task, runSideEffects } = await createTask({
      actor: SYSTEM_ACTOR, title: title.slice(0, 200), description, assigned_to: who.id, due_date: todayIST(),
      priority, related_service_id: row.category_id, related_service_entry_id: row.service_entry_id,
      source: TASK_SOURCE, customer_name: row.customer_name, customer_phone: row.phone,
    }, client);
    await client.query(`UPDATE tasks SET related_tracking_id = $1, follow_up_ref = $2 WHERE id = $3`, [row.id, ref, task.id]);
    await client.query("COMMIT");
    await runSideEffects?.();
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if (err.code !== "23505") console.error("[portal agent] task failed:", err.message);
  } finally {
    client.release();
  }
}

/**
 * The daily round: open applications of services checked on a portal, due for a check, in a
 * small batch (the cron runs often, so all of them get checked through the day).
 */
export async function runDuePortalChecks({ limit = BATCH } = {}) {
  const portals = CHECKED_PORTALS;
  const { rows } = await pool.query(
    `SELECT st.id
       FROM service_tracking st
       JOIN service_entries se ON se.id = st.service_entry_id
       JOIN services s ON s.id = se.category_id
      WHERE s.portal = ANY($1::text[])
        AND st.status IN ('pending', 'in_progress', 'resubmit', 'rejected')
        AND COALESCE(st.application_number, '') NOT IN ('', 'N/A', 'NA', 'n/a')
        AND COALESCE((st.portal_state->>'closed')::boolean, FALSE) = FALSE
        AND (st.portal_next_check_at IS NULL OR st.portal_next_check_at <= NOW())
        AND se.created_at > NOW() - INTERVAL '365 days'
      ORDER BY st.portal_next_check_at NULLS FIRST, st.id
      LIMIT $2`,
    [portals, limit]
  );
  const summary = { checked: 0, failed: 0, changed: 0 };
  for (const { id } of rows) {
    try {
      const r = await checkApplication(id);
      summary.checked++;
      if (!r.ok) summary.failed++;
      if (r.statusChanged) summary.changed++;
    } catch (err) {
      summary.failed++;
      console.error(`[portal agent] TR-${id}:`, err.message);
    }
    await sleep(PAUSE_MS);
  }
  return summary;
}
