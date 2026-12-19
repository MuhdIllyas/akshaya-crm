// "Check next": one person's applications that are due for a look on a portal only staff can check
// (a CAPTCHA every time), in the order to do them: portal by portal, longest unchecked first.
// Also the summary of what the agents can't finish by themselves: a centre's, or one person's.

import pool from "../db.js";
import { activeStaffSql } from "./staffStatus.js";
import { PORTALS, isChecked, lastState, numberOf, missingFor } from "./portalAgents.js";
import { AGENTS_START_SQL, followedSql, PORTAL_SQL } from "./agentsStart.js";
import { findFollowUps, FOLLOW_UP_SOURCE, PORTAL_TASK_SOURCE } from "./statusFollowUps.js";

const ROUND_DAYS = 3;         // portals without their own recheckDays
const LOOKBACK_DAYS = 180;    // as the reminder tasks: older applications are left alone
const NUMBER_LOOKBACK_DAYS = 60;
const LONG_UNCHECKED_DAYS = 7;
const MAX_ROUND = 60;
const MAX_LISTED = 2000; // the page filters and groups these itself, so in practice everything

// Whose application it is: the assigned person, else whoever made the entry, if still active
const OWNER = `CASE WHEN asg.id IS NOT NULL AND ${activeStaffSql("asg")} THEN asg.id
                    WHEN own.id IS NOT NULL AND ${activeStaffSql("own")} THEN own.id END`;

async function openApplications({ staffId = null, centreId = null } = {}) {
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT st.id, st.application_number, st.portal_state, st.tracking_values, st.portal_error,
              to_char(GREATEST(se.created_at, st.portal_checked_at), 'YYYY-MM-DD') AS seen_on,
              (st.portal_checked_at IS NOT NULL) AS ever_checked,
              FLOOR(EXTRACT(EPOCH FROM (LOCALTIMESTAMP - GREATEST(se.created_at, st.portal_checked_at))) / 86400)::int AS days,
              FLOOR(EXTRACT(EPOCH FROM (LOCALTIMESTAMP - GREATEST(se.created_at, st.portal_ok_at))) / 86400)::int AS ok_days,
              FLOOR(EXTRACT(EPOCH FROM (LOCALTIMESTAMP - se.created_at)) / 86400)::int AS age,
              se.id AS service_entry_id, se.customer_name, s.name AS service_name, sub.name AS subcategory_name, ${PORTAL_SQL} AS portal,
              own.centre_id, c.name AS centre_name, ${OWNER} AS owner_id,
              COALESCE(CASE WHEN ${OWNER} = asg.id THEN asg.name END, own.name) AS owner_name,
              EXISTS (SELECT 1 FROM tasks t WHERE t.related_tracking_id = st.id AND t.source = '${PORTAL_TASK_SOURCE}'
                        AND t.status IN ('pending', 'in_progress') AND t.follow_up_ref LIKE 'portal:%:recheck:%') AS asked
         FROM service_tracking st
         JOIN service_entries se ON se.id = st.service_entry_id
         JOIN services s ON s.id = se.category_id
         LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
         LEFT JOIN staff own ON own.id = se.staff_id
         LEFT JOIN staff asg ON asg.id = st.assigned_to
         LEFT JOIN centres c ON c.id = own.centre_id
        WHERE ${PORTAL_SQL} = ANY($1::text[])
          AND st.status IN ('pending', 'in_progress', 'resubmit', 'rejected')
          AND se.created_at > LOCALTIMESTAMP - make_interval(days => $2)
          AND ${followedSql()}
     ) a
     WHERE ($3::int IS NULL OR owner_id = $3) AND ($4::int IS NULL OR centre_id = $4)
     ORDER BY days DESC, id`,
    [Object.keys(PORTALS), LOOKBACK_DAYS, staffId, centreId]
  );
  return rows.filter((r) => {
    const p = PORTALS[r.portal];
    return (!p.appliesTo || p.appliesTo(r.subcategory_name)) && !lastState(p, r)?.closed;
  });
}

const serviceOf = (r) => [r.service_name, r.subcategory_name].filter(Boolean).join(" · ");
/** Portals the extension reads when staff open them. */
const staffReads = (p, r) => typeof p.parseStatus === "function" && (p.readable?.(r.subcategory_name) ?? true);

/** One person's round. `waiting`: due, but something is missing first (a date of birth, a number). */
export async function checkRound(staffId) {
  const items = [];
  const waiting = [];
  for (const r of await openApplications({ staffId })) {
    const p = PORTALS[r.portal];
    if (isChecked(r.portal) || !staffReads(p, r)) continue;
    const base = { trackingId: r.id, customer: r.customer_name, service: serviceOf(r), portal: r.portal, portalLabel: p.label, number: r.application_number || null };
    if (!p.numberOk(r.application_number)) {
      if (r.age >= 1 && r.age <= NUMBER_LOOKBACK_DAYS) waiting.push({ ...base, why: r.application_number ? "The application number doesn't look right" : "No application number yet" });
      continue;
    }
    if (!r.asked && r.days < (p.recheckDays || ROUND_DAYS)) continue;
    const link = p.linkFor(r.application_number, r.subcategory_name, r.tracking_values || {});
    if (!link.direct) {
      waiting.push({ ...base, why: link.missing === "date_of_birth" ? "Needs the customer's date of birth" : "Its certificate type isn't known" });
      continue;
    }
    items.push({ ...base, days: r.days, everChecked: r.ever_checked, last: lastState(p, r)?.label || null });
  }
  // Portal by portal, so staff stay on one site; the portal waiting longest first
  const first = new Map();
  items.forEach((i, n) => { if (!first.has(i.portal)) first.set(i.portal, n); });
  items.sort((a, b) => first.get(a.portal) - first.get(b.portal) || b.days - a.days);
  return { items: items.slice(0, MAX_ROUND), total: items.length, waiting: waiting.slice(0, 20) };
}

/**
 * Per centre: what has been left unchecked, is stuck, has no usable number, or is overdue.
 * With a staffId: only that person's, as one list whichever centre the entries belong to.
 */
export async function agentSummary(centreId = null, staffId = null) {
  const centres = new Map();
  const at = (id, name) => {
    if (!centres.has(id)) centres.set(id, { id, name: name || "Centre", checksThisWeek: 0, checksByStaff: {}, unchecked: [], stuck: [], numbers: [], tasks: [] });
    return centres.get(id);
  };
  const { rows: cs } = await pool.query(`SELECT id, name FROM centres WHERE $1::int IS NULL OR id = $1 ORDER BY name`, [centreId]);
  if (staffId) at("mine", "Mine");
  else cs.forEach((c) => at(c.id, c.name));
  const listFor = (id) => centres.get(staffId ? "mine" : id);

  for (const r of await openApplications({ centreId, staffId })) {
    const p = PORTALS[r.portal];
    const c = listFor(r.centre_id);
    if (!c) continue;
    const row = {
      trackingId: r.id, customer: r.customer_name, service: serviceOf(r), number: numberOf(p, r) || null,
      portal: r.portal, portalLabel: p.label, staff: r.owner_name || "Nobody", staffId: r.owner_id,
    };
    const missing = missingFor(p, r);
    if (missing) {
      // A passport's file number only comes after the visit, and has its own task
      if (r.portal !== "passport" && r.age >= 1 && r.age <= NUMBER_LOOKBACK_DAYS) {
        const n = String(numberOf(p, r) || "").trim();
        c.numbers.push({ ...row, detail: n && !/^n\/?a$/i.test(n) ? `"${n}" doesn't look right for ${p.label}` : `No ${p.label} number`, days: r.age });
      }
      continue;
    }
    const days = isChecked(r.portal) ? r.ok_days : r.days;
    if (days >= LONG_UNCHECKED_DAYS && (isChecked(r.portal) || staffReads(p, r))) {
      c.unchecked.push({ ...row, days, detail: isChecked(r.portal) ? `${p.label} could not be read for ${days} days${r.portal_error ? `: ${r.portal_error}` : ""}` : `${p.label}: ${r.ever_checked ? "last checked" : "never checked, entered"} ${r.days} days ago` });
    }
  }

  const stuck = await findFollowUps(pool, { includeAsked: true });
  const owners = new Map((await pool.query(`SELECT id, name, centre_id FROM staff`)).rows.map((s) => [s.id, s]));
  for (const a of stuck) {
    const who = owners.get(a.staff_id);
    if (staffId && who?.id !== staffId) continue;
    const c = listFor(who?.centre_id);
    if (!c || !who || a.age_days < 1) continue; // since today: nobody is late yet
    c.stuck.push({
      trackingId: a.id, customer: a.customer_name, service: serviceOf(a), number: a.application_number || null,
      portal: a.portal || null, portalLabel: PORTALS[a.portal]?.label || null, staff: who.name, staffId: who.id, days: a.age_days,
      detail: a.reason === "late" ? `At "${a.item.label}" for ${a.age_days} days, usually ${a.item.days}` : `"${a.item.label}" for ${a.age_days} days`,
    });
  }

  const { rows: tasks } = await pool.query(
    `SELECT t.id, t.title, t.related_tracking_id, t.conversation_id, st.application_number,
            sv.name AS service_name, sub.name AS subcategory_name, sv.portal, s.id AS staff_id, s.name AS staff_name, s.centre_id,
            ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - t.due_date::date)::int AS days
       FROM tasks t JOIN staff s ON s.id = t.assigned_to
       LEFT JOIN service_tracking st ON st.id = t.related_tracking_id
       LEFT JOIN service_entries se ON se.id = st.service_entry_id
       LEFT JOIN services sv ON sv.id = se.category_id
       LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
      WHERE t.source = ANY($1::text[]) AND t.status IN ('pending', 'in_progress')
        AND t.created_at >= ${AGENTS_START_SQL}
        AND t.due_date::date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date
        AND ($2::int IS NULL OR s.centre_id = $2) AND ($3::int IS NULL OR s.id = $3)
      ORDER BY t.due_date, t.id`,
    [[FOLLOW_UP_SOURCE, PORTAL_TASK_SOURCE, "scheduled"], centreId, staffId]
  );
  for (const t of tasks) {
    listFor(t.centre_id)?.tasks.push({
      taskId: t.id, conversationId: t.conversation_id, trackingId: t.related_tracking_id, customer: t.title, service: serviceOf(t),
      number: t.application_number || null, portal: t.portal || null, portalLabel: PORTALS[t.portal]?.label || null, staff: t.staff_name, staffId: t.staff_id, days: t.days,
      detail: `Due ${t.days} day${t.days === 1 ? "" : "s"} ago`,
    });
  }

  const { rows: checks } = await pool.query(
    `SELECT sf.centre_id, COUNT(*)::int AS n
       FROM portal_checks pc JOIN service_tracking st ON st.id = pc.service_tracking_id
       JOIN service_entries se ON se.id = st.service_entry_id JOIN staff sf ON sf.id = se.staff_id
      WHERE pc.ok AND pc.created_at > NOW() - INTERVAL '7 days' AND ($1::int IS NULL OR sf.centre_id = $1)
      GROUP BY 1`,
    [centreId]
  );
  checks.forEach((k) => { const c = centres.get(k.centre_id); if (c) c.checksThisWeek = k.n; });

  // The ones a person did themselves (opened on the portal, or "Check now")
  const { rows: own } = await pool.query(
    `SELECT s.id, s.centre_id, COUNT(*)::int AS n
       FROM portal_checks pc JOIN staff s ON s.id = pc.checked_by
      WHERE pc.ok AND pc.created_at > NOW() - INTERVAL '7 days' AND ($1::int IS NULL OR s.centre_id = $1) AND ($2::int IS NULL OR s.id = $2)
      GROUP BY 1, 2`,
    [centreId, staffId]
  );
  own.forEach((k) => { const c = listFor(k.centre_id); if (c) c.checksByStaff[k.id] = k.n; });

  return [...centres.values()].map((c) => {
    const counts = {};
    const lists = {};
    for (const k of ["unchecked", "stuck", "numbers", "tasks"]) {
      counts[k] = c[k].length;
      lists[k] = c[k].sort((a, b) => b.days - a.days).slice(0, MAX_LISTED);
    }
    return { id: c.id, name: c.name, checksThisWeek: c.checksThisWeek, checksByStaff: c.checksByStaff, counts, lists };
  });
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const inWords = (k) => [
  k.unchecked && `${k.unchecked} not checked for a week`,
  k.stuck && `${k.stuck} stuck`,
  k.numbers && `${plural(k.numbers, "missing number")}`,
  k.tasks && `${plural(k.tasks, "overdue task")}`,
].filter(Boolean).join(", ");

/** One person's own: nothing about anyone else, not even the centre's totals. */
export async function mySummary(staffId) {
  const [{ counts, lists, checksByStaff }] = await agentSummary(null, staffId);
  return { counts, lists, checksThisWeek: checksByStaff[staffId] || 0 };
}

/** Monday morning: each admin hears about their centre, superadmins about all. Nothing to say, nothing sent. */
export async function sendWeeklySummary() {
  const { default: notificationService } = await import("./notificationService.js");
  const { notificationTemplates } = await import("./notificationTemplates.js");
  const centres = await agentSummary();
  const total = { unchecked: 0, stuck: 0, numbers: 0, tasks: 0 };
  centres.forEach((c) => Object.keys(total).forEach((k) => { total[k] += c.counts[k]; }));
  const { rows: admins } = await pool.query(
    `SELECT id, LOWER(role) AS role, centre_id FROM staff WHERE LOWER(role) IN ('admin', 'superadmin') AND ${activeStaffSql()}`
  );
  let sent = 0;
  for (const a of admins) {
    const own = a.role === "superadmin" ? { counts: total, name: null } : centres.find((c) => c.id === a.centre_id);
    const words = own && inWords(own.counts);
    if (!words) continue;
    await notificationService.createNotification({
      recipientStaffId: a.id, centreId: a.centre_id || null, relatedEntityType: "agent_summary",
      ...notificationTemplates.agentSummary({ words, centreName: own.name, counts: own.counts }),
    }).then(() => { sent++; }, (e) => console.error("[portal agent] weekly summary failed:", e.message));
  }
  return sent;
}
