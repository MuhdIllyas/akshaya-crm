// Portal agents: check an application's status on its government portal and update Sahayi.
//
// A service is checked on a portal when services.portal is set (Service Management); a type can have its own.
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
// Passport Seva has many stages, so its results name the Sahayi status they stand for ("targets"):
// the status moves forward along the service's list (as the passport emails do, so the two can't
// undo each other), and the customer is messaged only when the passport is dispatched.
// The status only ever moves this way; a failed check never changes anything but the error line.
// Customers are messaged only for portal changes from the last 3 days, so the first run over old
// applications quietly brings them up to date instead of sending old news.

import pool from "../db.js";
import { logActivity } from "./activityLogger.js";
import { closeFollowUps, PORTAL_TASK_SOURCE, FOLLOW_UP_SOURCE } from "./statusFollowUps.js";
import { createTask, SYSTEM_ACTOR } from "../services/taskService.js";
import { activeStaffSql } from "./staffStatus.js";
import { followedSql, NOT_FOLLOWED, PORTAL_SQL } from "./agentsStart.js";
import { settleTaskCards } from "./autoTaskChat.js";
import {
  resolveStatusList, findStatus, currentStatus, statusForStage, progressFor, normalizeStage, shouldMove, STAGES,
} from "./statusLists.js";
import * as ksmart from "./portals/ksmart.js";
import * as edistrict from "./portals/edistrict.js";
import * as uidai from "./portals/uidai.js";
import * as utiitsl from "./portals/utiitsl.js";
import * as passport from "./portals/passport.js";
import * as civilsupplies from "./portals/civilsupplies.js";
import * as pearl from "./portals/pearl.js";
import * as fssai from "./portals/fssai.js";

// A portal with check() is checked automatically; one of kind "link" only gives staff a link that
// opens the application on the portal (its site turns away anything but a real browser).
export const PORTALS = { ksmart, edistrict, uidai, utiitsl, passport, civilsupplies, pearl, fssai };
/** An application number as a portal compares it (UIDAI: no spaces or slashes). */
export const portalNumber = (portal, n) => (portal?.cleanNumber ? portal.cleanNumber(n) : String(n || "").trim());
/** The number the portal knows an application by: the application number, unless the portal says otherwise. */
export const numberOf = (portal, row) => (portal?.numberFor ? portal.numberFor(row) : String(row.application_number || "").trim());
/** What an application still needs before it can be checked, in words for staff; null when ready. */
export function missingFor(portal, row) {
  if (portal.missingFor) return portal.missingFor(row);
  return portal.numberOk(numberOf(portal, row)) ? null : `Add the ${portal.label} application number to check it.`;
}
/**
 * While staff type an application number: what it should look like, when it doesn't; else null.
 * Only for portals that know an application by its application number (a passport has a file number).
 */
export function numberWarning(portalKey, subcategoryName, number) {
  const p = PORTALS[portalKey];
  const n = String(number || "").trim();
  if (!p || p.numberFor || !p.numberHint || !n) return null;
  if (p.appliesTo && !p.appliesTo(subcategoryName)) return null;
  return (p.numberLooksOk || p.numberOk)(n) ? null : `This number doesn't look right for ${p.label}. Expected: ${p.numberHint}.`;
}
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

/** As isFresh, for a portal that gives only the day: that whole day counts. */
const isFreshDay = (since) => !!since && isFresh(`${since.slice(0, 10)}T23:59:59`);

/**
 * The last reading, unless it was of another number: a rejected application is often made again,
 * and what the portal said about the old number says nothing about the new one.
 */
export function lastState(portal, row) {
  const s = row.portal_state || null;
  if (s?.number && portalNumber(portal, s.number) !== portalNumber(portal, numberOf(portal, row))) return null;
  return s;
}

/**
 * Checked less than a minute ago? The database works out the age: portal_checked_at has no time
 * zone, so a server whose clock isn't on India time would read it as hours in the future.
 */
const justChecked = (row) => row.checked_ms_ago != null && Number(row.checked_ms_ago) < MANUAL_MIN_GAP_MS;

async function loadApplication(db, trackingId, lock = false) {
  const { rows } = await db.query(
    `SELECT st.*, se.category_id, se.subcategory_id, se.customer_name, se.phone, se.staff_id AS entry_staff_id,
            se.customer_service_id, sf.centre_id, s.name AS service_name, ${PORTAL_SQL} AS portal,
            ${followedSql()} AS followed,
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
function decide(list, row, result, portalChanged) {
  const stage = normalizeStage(row.status);
  if (!STAGES.includes(stage) || stage === "completed") return null; // cancelled, under review, done
  const target = (result.targets || []).map((key) => findStatus(list, key)).find(Boolean);
  if (target) {
    const from = currentStatus(list, row.status_key, row.status, row.current_step);
    if (!shouldMove(list, from, target)) return null;
    // Into or out of a side status ("On hold", "Documents to resubmit") only when the portal has
    // news: staff may have set it, or cleared it, on purpose since the last check
    const side = (item) => ["resubmit", "rejected"].includes(item.stage);
    const news = portalChanged && (!!row.portal_state || result.outcome !== "running");
    if ((side(from) || side(target)) && !news) return null;
    return { item: target, why: target.stage === "completed" ? "approved" : "moved" };
  }
  if (result.unknown) return null; // wording we don't know: shown to staff, nothing changes
  if (result.targets && result.outcome === "approved") { // dispatched, in a list without such a status
    return stage === "pending" ? { item: statusForStage(list, "in_progress"), why: "moved" } : null;
  }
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
  if (!row.followed) return { ok: false, error: NOT_FOLLOWED };
  if (!isChecked(row.portal)) return { ok: false, error: `${portal.label} can't be checked automatically` };

  if (manual && justChecked(row)) {
    return { ok: true, skipped: "Checked less than a minute ago", outcome: row.portal_state?.outcome, label: row.portal_state?.label };
  }

  const number = numberOf(portal, row);
  const missing = missingFor(portal, row);
  if (missing) {
    await pool.query(
      `UPDATE service_tracking SET portal_checked_at = NOW(), portal_error = $2,
              portal_next_check_at = CASE WHEN $3 THEN NULL ELSE NOW() + INTERVAL '1 day' END WHERE id = $1`,
      [trackingId, missing, manual] // asked for by staff: check it soon after they add what is missing
    );
    return { ok: false, error: missing };
  }

  const result = await portal.check(number, row);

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
  if (!row.followed) return { ok: false, error: NOT_FOLLOWED };
  const own = portalNumber(portal, row.application_number);
  if (!own || own !== portalNumber(portal, number)) {
    return { ok: false, error: `That page is for application ${number}, but this application's number is ${own || "not set"}` };
  }
  if (justChecked(row) && lastState(portal, row)?.status === String(statusText || "").trim()) {
    return { ok: true, skipped: "Already updated a moment ago", message: "Already updated a moment ago.", outcome: row.portal_state.outcome, label: row.portal_state.label };
  }
  const result = portal.parseStatus(statusText, extra);
  if (!result.ok) return { ok: false, error: result.message };
  // Staff are looking at it now, so the customer gets the message as if staff changed it. Where
  // the page gives the approval's date, an old approval is brought up to date without one.
  const fresh = !(portal.quietWhenOld && result.outcome === "approved") || isFreshDay(result.since);
  return applyResult(row, portal, result, { manual: true, staffId, fresh });
}

/** Saves a portal result and, when it calls for it, changes the Sahayi status. */
async function applyResult(row, portal, result, { manual, staffId, fresh }) {
  const trackingId = row.id;
  const number = numberOf(portal, row);
  const prev = lastState(portal, row);
  const portalChanged = !prev || prev.status !== result.status || prev.stage !== result.stage;
  const state = {
    number, outcome: result.outcome, status: result.status, stage: result.stage, label: result.label,
    closed: result.closed, holder: result.holder, ref: result.ref, since: result.since, steps: result.steps,
    ...(result.refLabel ? { refLabel: result.refLabel } : {}),
  };

  // Apply: save the result and, when it calls for it, the Sahayi status — one transaction
  const db = await pool.connect();
  let applied = null;
  let keptLabel = null; // the Sahayi status when it stays as it is
  let keptWhy = null; // and why, when that may look odd
  let updated = null;
  let emailGotThere = null; // the status, when an email moved it to this status first, without messaging the customer
  try {
    await db.query("BEGIN");
    const cur = await loadApplication(db, trackingId, true);
    const list = resolveStatusList(cur.service_list, cur.sub_list);
    const decision = decide(list, cur, result, portalChanged);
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
      const note = `${portal.label}: ${result.label}${result.since ? ` (since ${result.since.slice(0, 10)})` : ""}${result.refLabel && result.ref ? `, ${result.refLabel} ${result.ref}` : ""}`;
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

    await closeRecheckTasks(db, trackingId); // it has been looked at now

    if (!applied && result.notify && portalChanged && result.targets?.includes(fromItem.key)) {
      const last = (await db.query(
        `SELECT source FROM service_tracking_status_history WHERE service_tracking_id = $1 ORDER BY changed_at DESC, id DESC LIMIT 1`,
        [trackingId]
      )).rows[0];
      if (last?.source === "email") {
        emailGotThere = fromItem;
        updated = cur;
      }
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

  const shown = applied?.item || emailGotThere;
  let messaged = null; // what staff are told about the customer's WhatsApp message; null: none was due
  if (shown && fresh && shown.notify !== false && result.notify !== false) {
    try {
      const { notifyAfterCommit } = await import("../routes/servicetracking.js");
      const sent = await notifyAfterCommit(updated.service_entry_id, updated.status, shown.label, result.customerNote || updated.notes,
        updated.public_token, updated.application_number || number, shown.label);
      messaged = sent?.success ? "WhatsApp message sent to the customer."
        : /^(no_account_mapped|template_unmapped)$/.test(sent?.error || "") ? "The customer was not messaged: WhatsApp isn't set up for this centre."
          : "The WhatsApp message to the customer failed, so tell them yourself.";
    } catch (err) {
      console.error("[portal agent] status message failed:", err.message);
      messaged = "The WhatsApp message to the customer failed, so tell them yourself.";
    }
    await logActivity({
      centre_id: row.centre_id, related_type: "service_tracking", related_id: trackingId,
      action: "Customer message", description: messaged,
      performed_by: staffId, performed_by_role: staffId ? "staff" : "system",
    });
  }
  if (applied?.why === "approved" && fresh && !row.customer_service_id) {
    await requestReview(row).catch((err) => console.error("[portal agent] review request failed:", err.message));
  }
  if (result.outcome === "returned" && (applied || portalChanged)) {
    await staffTask(row, `${result.rejected ? "rejected" : "returned"}:${result.since || todayIST()}`, {
      title: `${result.taskTitle || `Returned on ${portal.label}`}: ${row.customer_name || "customer"}`,
      description: (result.taskTitle ? `${portal.label} says about ${application}: "${result.label}". ` : `${portal.label} returned ${application}. `)
        + (result.taskNote || "Contact the customer for missing documents or corrections, then resubmit the application."),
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

  if (result.inform && portalChanged) { // nothing went wrong, but the customer has to know
    await staffTask(row, `${result.inform.key}:${result.since || todayIST()}`, {
      title: `${result.inform.title}: ${row.customer_name || "customer"}`,
      description: `${portal.label} says about ${application}: "${result.label}". ${result.inform.note}`,
      priority: "high",
    });
  }

  return {
    ok: true, outcome: result.outcome, label: result.label, holder: result.holder,
    // What happened, in words (the browser extension shows this on the portal page)
    message: applied
      ? `${portal.label} shows "${result.label}". Sahayi status changed to "${applied.to}".`
        + (applied.why === "approved" && !fresh
          ? ` ${result.since ? `It was approved on ${result.since.slice(0, 10).split("-").reverse().join("-")}` : "The approval has no date"}, so the customer was not messaged.` : "")
        + (messaged ? ` ${messaged}` : "")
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

/** Who gets an application's tasks: the assignee, else whoever made the entry, if still active. */
async function taskOwner(row) {
  const { rows } = await pool.query(
    `SELECT id FROM staff WHERE id = ANY($1::int[]) AND ${activeStaffSql()} ORDER BY array_position($1::int[], id) LIMIT 1`,
    [[row.assigned_to, row.entry_staff_id].filter(Boolean).map(Number)]
  );
  return rows[0] ? Number(rows[0].id) : null;
}

/** One task per event (tasks.follow_up_ref is unique), for the assignee, else whoever made the entry. */
async function staffTask(row, refKey, { title, description, priority }) {
  const ref = `portal:${row.id}:${refKey}`;
  const have = await pool.query(`SELECT 1 FROM tasks WHERE follow_up_ref = $1`, [ref]);
  if (have.rows.length) return false;
  const who = await taskOwner(row);
  if (!who) return false;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { task, runSideEffects } = await createTask({
      actor: SYSTEM_ACTOR, title: title.slice(0, 200), description, assigned_to: who, due_date: todayIST(),
      priority, related_service_id: row.category_id, related_service_entry_id: row.service_entry_id,
      source: TASK_SOURCE, customer_name: row.customer_name, customer_phone: row.phone,
    }, client);
    await client.query(`UPDATE tasks SET related_tracking_id = $1, follow_up_ref = $2 WHERE id = $3`, [row.id, ref, task.id]);
    await client.query("COMMIT");
    await runSideEffects?.();
    return true;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if (err.code !== "23505") console.error("[portal agent] task failed:", err.message);
    return false;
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
      WHERE ${PORTAL_SQL} = ANY($1::text[])
        AND st.status IN ('pending', 'in_progress', 'resubmit', 'rejected')
        AND CASE WHEN ${PORTAL_SQL} = 'passport' THEN ${passport.READY_SQL}
                 ELSE COALESCE(st.application_number, '') NOT IN ('', 'N/A', 'NA', 'n/a') END
        AND COALESCE((st.portal_state->>'closed')::boolean, FALSE) = FALSE
        AND (st.portal_next_check_at IS NULL OR st.portal_next_check_at <= NOW())
        AND se.created_at > NOW() - INTERVAL '365 days'
        AND ${followedSql()}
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

const RECHECK_LOOKBACK_DAYS = 180; // older applications are left alone
const MAX_RECHECK_OPEN = 10;       // open reminders per staff member; the rest come as these are done

/**
 * Portals only staff can check (a CAPTCHA every time): an open application nobody has looked at
 * there for the portal's recheckDays gets a reminder task, and again after as many days if still
 * nobody has. Not while it has another automatic task, which already asks staff to look at it.
 * `trackingIds` limits the run to those applications (tests).
 */
export async function runRecheckTasks({ trackingIds = null } = {}) {
  let made = 0;
  for (const [key, portal] of Object.entries(PORTALS).filter(([, p]) => p.recheckDays)) {
    const { rows } = await pool.query(
      `SELECT st.id, st.application_number, st.portal_state, st.assigned_to, se.staff_id AS entry_staff_id, se.category_id,
              se.id AS service_entry_id, se.customer_name, se.phone, s.name AS service_name, sub.name AS subcategory_name,
              to_char(st.portal_checked_at, 'DD Mon YYYY') AS checked_text
         FROM service_tracking st
         JOIN service_entries se ON se.id = st.service_entry_id
         JOIN services s ON s.id = se.category_id
         LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
        WHERE ${PORTAL_SQL} = $1
          AND st.status IN ('pending', 'in_progress', 'resubmit', 'rejected')
          AND ($4::int[] IS NULL OR st.id = ANY($4::int[]))
          AND se.created_at > LOCALTIMESTAMP - make_interval(days => $3)
          AND ${followedSql()}
          AND GREATEST(se.created_at, st.portal_checked_at) < LOCALTIMESTAMP - make_interval(days => $2)
          AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.related_tracking_id = st.id
                             AND t.source = ANY($5::text[]) AND t.status IN ('pending', 'in_progress'))
          AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.related_tracking_id = st.id
                             AND t.follow_up_ref LIKE 'portal:%:recheck:%'
                             AND t.created_at > LOCALTIMESTAMP - make_interval(days => $2))
        ORDER BY GREATEST(se.created_at, st.portal_checked_at), st.id`,
      [key, portal.recheckDays, RECHECK_LOOKBACK_DAYS, trackingIds, [TASK_SOURCE, FOLLOW_UP_SOURCE]]
    );
    const { rows: open } = await pool.query(
      `SELECT assigned_to, COUNT(*)::int AS n FROM tasks
        WHERE source = $1 AND status IN ('pending', 'in_progress') AND follow_up_ref LIKE 'portal:%:recheck:%'
        GROUP BY assigned_to`,
      [TASK_SOURCE]
    );
    const perStaff = new Map(open.map((r) => [Number(r.assigned_to), r.n]));
    for (const row of rows) {
      if (portal.appliesTo && !portal.appliesTo(row.subcategory_name)) continue; // no card, so nothing to open
      if (!portal.numberOk(row.application_number)) continue; // nothing to look up yet
      if (lastState(portal, row)?.closed) continue; // approved or rejected there: no more news to come
      const who = await taskOwner(row);
      if (!who || (perStaff.get(who) || 0) >= MAX_RECHECK_OPEN) continue;
      const byHand = portal.readable && !portal.readable(row.subcategory_name);
      const ok = await staffTask(row, `recheck:${todayIST()}`, {
        title: `Check on ${portal.label}: ${row.customer_name || "customer"}`,
        description: `${[row.service_name, row.subcategory_name].filter(Boolean).join(" · ")}, application no. ${row.application_number}\n`
          + (row.checked_text ? `Last looked at on ${portal.label} on ${row.checked_text}.\n` : `Not looked at on ${portal.label} from Sahayi yet.\n`)
          + `Open the application (TR-${row.id}) in Service Tracking, click "Open on ${portal.label}" and type the CAPTCHA.\n`
          + (byHand
            ? "Then change the status in Sahayi to match and complete this task."
            : "This task closes by itself once the Sahayi Portal Helper has read the result. Without it, change the status by hand and complete this task."),
        priority: "medium",
      });
      if (!ok) continue;
      perStaff.set(who, (perStaff.get(who) || 0) + 1);
      made++;
    }
  }
  return made;
}

/** Closes an application's open "Check on …" reminders. */
async function closeRecheckTasks(db, trackingId) {
  const { rows } = await db.query(
    `UPDATE tasks SET status = 'completed', completed_at = NOW(), updated_at = NOW()
      WHERE related_tracking_id = $1 AND source = $2 AND status IN ('pending', 'in_progress')
        AND follow_up_ref LIKE 'portal:%:recheck:%'
      RETURNING id`,
    [trackingId, TASK_SOURCE]
  );
  if (!rows.length) return;
  await db.query(`DELETE FROM calendar_events WHERE related_task_id = ANY($1::int[])`, [rows.map((r) => r.id)]);
  await settleTaskCards(db, rows.map((r) => r.id));
}

const MISSING_NUMBER_LOOKBACK_DAYS = 60;
const MAX_NUMBER_TASKS = 10; // open ones per staff member; the rest come as these are done

/**
 * Portals with missingNumberDays: an open application still without a usable number that many days
 * after the entry can't be looked up, so the assignee gets a task (once per application).
 * `trackingIds` limits the run to those applications (tests).
 */
export async function runMissingNumberTasks({ trackingIds = null } = {}) {
  const closed = await closeMissingNumberTasks();
  let made = 0;
  for (const [key, portal] of Object.entries(PORTALS).filter(([, p]) => p.missingNumberDays)) {
    const { rows } = await pool.query(
      `SELECT st.id, st.application_number, st.assigned_to, se.staff_id AS entry_staff_id, se.category_id,
              se.id AS service_entry_id, se.customer_name, se.phone, s.name AS service_name, sub.name AS subcategory_name,
              to_char(se.created_at, 'DD Mon YYYY') AS entry_text
         FROM service_tracking st
         JOIN service_entries se ON se.id = st.service_entry_id
         JOIN services s ON s.id = se.category_id
         LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
        WHERE ${PORTAL_SQL} = $1
          AND st.status IN ('pending', 'in_progress', 'resubmit', 'rejected')
          AND ($4::int[] IS NULL OR st.id = ANY($4::int[]))
          AND se.created_at BETWEEN LOCALTIMESTAMP - make_interval(days => $3) AND LOCALTIMESTAMP - make_interval(days => $2)
          AND ${followedSql()}
          AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.follow_up_ref = 'portal:' || st.id || ':app_number')
        ORDER BY se.created_at DESC, st.id DESC`,
      [key, portal.missingNumberDays, MISSING_NUMBER_LOOKBACK_DAYS, trackingIds]
    );
    const { rows: open } = await pool.query(
      `SELECT assigned_to, COUNT(*)::int AS n FROM tasks
        WHERE source = $1 AND status IN ('pending', 'in_progress') AND follow_up_ref LIKE 'portal:%:app_number'
        GROUP BY assigned_to`,
      [TASK_SOURCE]
    );
    const perStaff = new Map(open.map((r) => [Number(r.assigned_to), r.n]));
    for (const row of rows) {
      if (portal.appliesTo && !portal.appliesTo(row.subcategory_name)) continue;
      if (portal.numberOk(row.application_number)) continue;
      const who = await taskOwner(row);
      if (!who || (perStaff.get(who) || 0) >= MAX_NUMBER_TASKS) continue;
      const typed = String(row.application_number || "").trim();
      const wrong = typed && !/^n\/?a$/i.test(typed);
      const ok = await staffTask(row, "app_number", {
        title: `${wrong ? "Correct" : "Add"} the application number: ${row.customer_name || "customer"}`,
        description: `${[row.service_name, row.subcategory_name].filter(Boolean).join(" · ")}, entered on ${row.entry_text}, `
          + (wrong ? `has the number "${typed}", which doesn't look like a ${portal.numberHint}. ` : `has no ${portal.numberHint} yet. `)
          + `Without it nobody can check it on ${portal.label}.\n`
          + `Open the application (TR-${row.id}) in Service Tracking and fill in the application number.\n`
          + "This task closes by itself soon after the number is saved.",
        priority: "medium",
      });
      if (!ok) continue;
      perStaff.set(who, (perStaff.get(who) || 0) + 1);
      made++;
    }
  }
  return { made, closed };
}

/** Closes "Add the application number" tasks once the number is there. */
export async function closeMissingNumberTasks() {
  const { rows } = await pool.query(
    `SELECT t.id, st.application_number, ${PORTAL_SQL} AS portal
       FROM tasks t
       JOIN service_tracking st ON st.id = t.related_tracking_id
       JOIN service_entries se ON se.id = st.service_entry_id
       JOIN services s ON s.id = se.category_id
      WHERE t.source = $1 AND t.status IN ('pending', 'in_progress') AND t.follow_up_ref LIKE 'portal:%:app_number'`,
    [TASK_SOURCE]
  );
  // No portal any more (an admin turned it off): the number isn't needed for it either
  const ids = rows.filter((r) => !PORTALS[r.portal]?.missingNumberDays || PORTALS[r.portal].numberOk(r.application_number)).map((r) => r.id);
  if (!ids.length) return 0;
  await pool.query(`UPDATE tasks SET status = 'completed', completed_at = NOW(), updated_at = NOW() WHERE id = ANY($1::int[])`, [ids]);
  await pool.query(`DELETE FROM calendar_events WHERE related_task_id = ANY($1::int[])`, [ids]);
  await settleTaskCards(pool, ids);
  return ids.length;
}

const VISIT_GRACE_DAYS = 2;      // the acknowledgement email usually comes the same day
const VISIT_LOOKBACK_DAYS = 60;
const MAX_FILE_NO_TASKS = 10;    // new tasks per staff member per run

/**
 * Passport applications whose PSK visit was over 2 days ago and that still have no file number:
 * without it the portal can't be asked, so the assignee gets a task. The visit date comes from the
 * appointment reminder staff scheduled (there is no other record of it), the latest one if several.
 */
export async function runMissingFileNumberTasks() {
  const closed = await closeFileNumberTasks();
  const { rows: have } = await pool.query(
    `SELECT to_regclass('public.scheduled_actions') IS NOT NULL AND to_regclass('public.service_automation_presets') IS NOT NULL AS ok`
  );
  if (!have[0]?.ok) return { made: 0, closed };

  const { rows } = await pool.query(
    `SELECT x.*, to_char(x.visit, 'YYYY-MM-DD') AS visit_day, to_char(x.visit, 'DD Mon YYYY') AS visit_text
       FROM (
         SELECT st.id, st.assigned_to, se.staff_id AS entry_staff_id, se.category_id, se.id AS service_entry_id,
                se.customer_name, se.phone,
                MAX(CASE WHEN sa.payload->'fields'->>(p.default_trigger->>'anchor') ~ '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])'
                         THEN to_date(LEFT(sa.payload->'fields'->>(p.default_trigger->>'anchor'), 10), 'YYYY-MM-DD') END) AS visit
           FROM service_tracking st
           JOIN service_entries se ON se.id = st.service_entry_id
           JOIN services s ON s.id = se.category_id
           JOIN scheduled_actions sa ON sa.service_entry_id = se.id AND sa.status <> 'cancelled'
           JOIN service_automation_presets p ON p.id = sa.preset_id AND COALESCE(p.default_trigger->>'anchor', '') <> ''
          WHERE ${PORTAL_SQL} = 'passport'
            AND ${followedSql()}
            AND st.status IN ('pending', 'in_progress', 'resubmit', 'rejected')
            AND COALESCE(st.tracking_values->>'file_number', '') = ''
          GROUP BY st.id, se.id
       ) x
      WHERE x.visit BETWEEN $1::date - $2::int AND $1::date - $3::int
      ORDER BY x.visit, x.id`,
    [todayIST(), VISIT_LOOKBACK_DAYS, VISIT_GRACE_DAYS]
  );
  const perStaff = new Map();
  let made = 0;
  for (const row of rows) {
    const who = row.assigned_to || row.entry_staff_id;
    if ((perStaff.get(who) || 0) >= MAX_FILE_NO_TASKS) continue;
    const ok = await staffTask(row, `file_number:${row.visit_day}`, {
      title: `Get the passport file number: ${row.customer_name || "customer"}`,
      description: `The PSK visit was on ${row.visit_text}, but this application has no file number yet, so Sahayi can't check it on Passport Seva.\n`
        + "Ask the customer for the acknowledgement slip and add the file number under Tracking details. "
        + "If the slip came to the centre's email, an admin may find it waiting under Passport emails.\n"
        + `Tracking no.: TR-${row.id}\nThis task closes by itself once the file number is added.`,
      priority: "medium",
    });
    if (!ok) continue;
    perStaff.set(who, (perStaff.get(who) || 0) + 1);
    made++;
  }
  return { made, closed };
}

/** Closes "Get the passport file number" tasks once the file number is there. */
export async function closeFileNumberTasks() {
  const { rows: done } = await pool.query(
    `UPDATE tasks t SET status = 'completed', completed_at = NOW(), updated_at = NOW()
       FROM service_tracking st
      WHERE st.id = t.related_tracking_id AND t.source = $1 AND t.status IN ('pending', 'in_progress')
        AND t.follow_up_ref LIKE 'portal:%:file_number:%'
        AND COALESCE(st.tracking_values->>'file_number', '') <> ''
      RETURNING t.id`,
    [TASK_SOURCE]
  );
  if (done.length) {
    await pool.query(`DELETE FROM calendar_events WHERE related_task_id = ANY($1::int[])`, [done.map((r) => r.id)]);
    await settleTaskCards(pool, done.map((r) => r.id));
  }
  return done.length;
}
