// /api/portal-agents: which portal a service is checked on, an application's portal status,
// "Check now", and the round of daily checks (cron at the bottom).

import express from "express";
import jwt from "jsonwebtoken";
import pool from "../db.js";
import { scheduleForEachOrg } from "../tenancy/jobs.js";
import { currentTenant } from "../tenancy/context.js";
import { PORTALS, PORTAL_OPTIONS, portalNumber, numberOf, missingFor, isChecked, checkApplication, reportPortalStatus, runDuePortalChecks, runMissingFileNumberTasks, closeFileNumberTasks, runRecheckTasks, runMissingNumberTasks, closeMissingNumberTasks, lastState, numberWarning } from "../utils/portalAgents.js";
import { followedSql, PORTAL_SQL, getAgentsStart, setAgentsStart } from "../utils/agentsStart.js";
import { ENTRY_MANAGERS } from "../utils/roles.js";
import { checkRound, agentSummary, mySummary, sendWeeklySummary } from "../utils/portalRound.js";

const router = express.Router();

// The Sahayi browser extension reports what a link-only portal (eDistrict) showed when staff
// opened an application there. It carries a short-lived report token, made for that one
// application when the card was shown. Signed with its own secret, so it can't be used as a
// login anywhere else.
const reportSecret = () => `${process.env.JWT_SECRET}:portal-report`;
const REPORT_TOKEN_TTL = "12h";

function reportToken(row, req) {
  return jwt.sign(
    { tid: row.id, num: portalNumber(PORTALS[row.portal], row.application_number), sid: Number(req.user.id) || null, org: currentTenant()?.slug || null },
    reportSecret(),
    { expiresIn: REPORT_TOKEN_TTL }
  );
}

router.post("/report", async (req, res) => {
  let claim;
  try {
    claim = jwt.verify(String(req.body?.token || ""), reportSecret());
  } catch {
    return res.status(401).json({ error: "Open the application from Sahayi again: this link has expired." });
  }
  if ((claim.org || null) !== (currentTenant()?.slug || null)) return res.status(403).json({ error: "Wrong organization" });
  const number = String(req.body?.applNo || "").trim().toUpperCase().replace(/[\s/-]/g, "");
  if (number !== String(claim.num || "").toUpperCase().replace(/[\s/-]/g, "")) return res.status(400).json({ error: `This page is for application ${number}, not ${claim.num}` });
  try {
    const extra = { code: req.body?.code ? String(req.body.code) : undefined, date: req.body?.date ? String(req.body.date) : undefined };
    const r = await reportPortalStatus(claim.tid, { number, statusText: req.body?.status, extra, staffId: claim.sid });
    res.status(r.ok ? 200 : 400).json(r.ok ? r : { error: r.error });
  } catch (err) {
    console.error("portal-agents report:", err);
    res.status(500).json({ error: "Could not update Sahayi" });
  }
});

router.use((req, res, next) => {
  const token = req.headers.authorization?.split(" ")[1];
  if (!token) return res.status(401).json({ error: "Access token required" });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(403).json({ error: "Invalid or expired token" });
  }
});

const role = (req) => String(req.user?.role || "").toLowerCase();

/** The application, if this user may see it (their centre; a superadmin any). */
async function applicationFor(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const { rows } = await pool.query(
    `SELECT st.id, st.application_number, st.portal_state,
            (st.portal_checked_at AT TIME ZONE current_setting('TimeZone')) AS portal_checked_at, (st.portal_ok_at AT TIME ZONE current_setting('TimeZone')) AS portal_ok_at,
            (st.portal_changed_at AT TIME ZONE current_setting('TimeZone')) AS portal_changed_at, (st.portal_next_check_at AT TIME ZONE current_setting('TimeZone')) AS portal_next_check_at,
            st.portal_error, st.status_key, st.tracking_values, ${PORTAL_SQL} AS portal, sf.centre_id,
            ${followedSql()} AS followed,
            sub.name AS subcategory_name
       FROM service_tracking st
       JOIN service_entries se ON se.id = st.service_entry_id
       JOIN services s ON s.id = se.category_id
       LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
       LEFT JOIN staff sf ON sf.id = se.staff_id
      WHERE st.id = $1`,
    [id]
  );
  const row = rows[0];
  if (!row) return null;
  if (role(req) !== "superadmin" && Number(row.centre_id) !== Number(req.user.centre_id)) return null;
  return row;
}

router.get("/portals", (req, res) => res.json({ portals: PORTAL_OPTIONS }));

/** "Check next": the signed-in person's applications due for a look on a portal. */
router.get("/round", async (req, res) => {
  try {
    res.json(await checkRound(Number(req.user.id)));
  } catch (err) {
    console.error("portal-agents round:", err);
    res.status(500).json({ error: "Could not load the applications to check" });
  }
});

/** While an application number is typed at service entry. A POST, so the number isn't in an address. */
router.post("/number-check", async (req, res) => {
  try {
    const service = Number(req.body?.serviceId);
    const sub = Number(req.body?.subcategoryId) || null;
    if (!Number.isInteger(service) || service <= 0) return res.json({ warning: null });
    const { rows } = await pool.query(
      `SELECT NULLIF(COALESCE(t.portal, s.portal), 'none') AS portal, t.name AS sub
         FROM services s LEFT JOIN subcategories t ON t.id = $2 AND t.service_id = s.id WHERE s.id = $1`,
      [service, sub]
    );
    res.json({ warning: rows[0]?.portal ? numberWarning(rows[0].portal, rows[0].sub, String(req.body?.number || "").slice(0, 60)) : null });
  } catch (err) {
    console.error("portal-agents number check:", err);
    res.status(500).json({ error: "Could not check the number" });
  }
});

/** The signed-in person's own part of the summary ("My checks"). */
router.get("/my-summary", async (req, res) => {
  try {
    res.json(await mySummary(Number(req.user.id)));
  } catch (err) {
    console.error("portal-agents my summary:", err);
    res.status(500).json({ error: "Could not load your checks" });
  }
});

/** What the agents can't finish by themselves, per centre (an admin or supervisor: their own centre). */
router.get("/summary", async (req, res) => {
  if (!ENTRY_MANAGERS.includes(role(req))) return res.status(403).json({ error: "Only an admin or supervisor can see this" });
  if (role(req) !== "superadmin" && !req.user.centre_id) return res.json({ centres: [] });
  try {
    res.json({ startDate: await getAgentsStart(), canSetStart: role(req) === "superadmin", centres: await agentSummary(role(req) === "superadmin" ? null : Number(req.user.centre_id)) });
  } catch (err) {
    console.error("portal-agents summary:", err);
    res.status(500).json({ error: "Could not load the summary" });
  }
});

/** The agents only work on applications entered from this day on (whole organization). */
router.put("/start-date", async (req, res) => {
  if (role(req) !== "superadmin") return res.status(403).json({ error: "Only the superadmin can change this" });
  const date = String(req.body?.date || "");
  const day = /^20\d{2}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) return res.status(400).json({ error: "Choose a date" });
  try {
    const before = await getAgentsStart();
    if (before !== date) {
      await setAgentsStart(date, Number(req.user.id) || null);
      await pool.query(
        `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())`,
        ["Agents Start Date Updated", req.user.username || String(req.user.id),
         `Agents follow applications entered from ${date} (before: ${before || "not set"})`, req.user.centre_id || null]
      );
    }
    res.json({ startDate: date });
  } catch (err) {
    console.error("portal-agents start date:", err);
    res.status(500).json({ error: "Could not save" });
  }
});

/** Which portal a service is checked on (admins). */
router.put("/services/:id", async (req, res) => {
  if (!["admin", "superadmin"].includes(role(req))) return res.status(403).json({ error: "Only an admin can change this" });
  const portal = req.body?.portal ? String(req.body.portal) : null;
  if (portal && !Object.hasOwn(PORTALS, portal)) return res.status(400).json({ error: "Unknown portal" });
  try {
    const { rows } = await pool.query(`UPDATE services SET portal = $2 WHERE id = $1 RETURNING id, name, portal`, [Number(req.params.id), portal]);
    if (!rows.length) return res.status(404).json({ error: "Service not found" });
    await pool.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())`,
      ["Portal Check Updated", req.user.username || String(req.user.id),
       `Service "${rows[0].name}": ${portal ? `checked on ${PORTALS[portal].label}` : "not checked on a portal"}`,
       req.user.centre_id || null]
    );
    res.json(rows[0]);
  } catch (err) {
    console.error("portal-agents service:", err);
    res.status(500).json({ error: "Could not save" });
  }
});

/** The same for one type: a portal of its own, "none" = not checked, null = as the service. */
router.put("/services/:id/types/:typeId", async (req, res) => {
  if (!["admin", "superadmin"].includes(role(req))) return res.status(403).json({ error: "Only an admin can change this" });
  const portal = req.body?.portal ? String(req.body.portal) : null;
  if (portal && portal !== "none" && !Object.hasOwn(PORTALS, portal)) return res.status(400).json({ error: "Unknown portal" });
  try {
    const { rows } = await pool.query(
      `UPDATE subcategories t SET portal = $3 FROM services s
        WHERE t.id = $2 AND t.service_id = $1 AND s.id = t.service_id RETURNING t.id, t.name, t.portal, s.name AS service`,
      [Number(req.params.id) || 0, Number(req.params.typeId) || 0, portal]);
    if (!rows.length) return res.status(404).json({ error: "Type not found" });
    await pool.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())`,
      ["Portal Check Updated", req.user.username || String(req.user.id),
       `"${rows[0].service}", type "${rows[0].name}": ${!portal ? "same as the service" : portal === "none" ? "not checked on a portal" : `checked on ${PORTALS[portal].label}`}`,
       req.user.centre_id || null]
    );
    res.json(rows[0]);
  } catch (err) {
    console.error("portal-agents type:", err);
    res.status(500).json({ error: "Could not save" });
  }
});

/** An application's portal status and its recent checks. */
router.get("/tracking/:id", async (req, res) => {
  try {
    const row = await applicationFor(req);
    if (!row) return res.status(404).json({ error: "Application not found" });
    if (!row.followed || !row.portal || !PORTALS[row.portal]) return res.json({ portal: null });
    const p = PORTALS[row.portal];
    // Some sub-categories aren't on the service's portal (an Instant PAN isn't on UTIITSL)
    if (p.appliesTo && !p.appliesTo(row.subcategory_name)) return res.json({ portal: null });
    if (!isChecked(row.portal)) {
      // Link-only portal: where "Open on <portal>" goes, what the extension last read there,
      // and the token it reports with
      return res.json({
        statusKey: row.status_key, // so an open page can tell it is behind
        state: lastState(p, row),
        checkedAt: row.portal_checked_at,
        reportToken: p.parseStatus && p.numberOk(row.application_number) && (p.readable?.(row.subcategory_name) ?? true) ? reportToken(row, req) : null,
        portal: row.portal,
        portalLabel: p.label,
        kind: "link",
        numberOk: p.numberOk(row.application_number),
        link: p.linkFor(row.application_number, row.subcategory_name, row.tracking_values || {}),
      });
    }
    const { rows: checks } = await pool.query(
      `SELECT id, ok, outcome, summary, error, changed, status_applied, manual, (created_at AT TIME ZONE current_setting('TimeZone')) AS created_at
         FROM portal_checks WHERE service_tracking_id = $1 ORDER BY created_at DESC LIMIT 10`,
      [row.id]
    );
    res.json({
      portal: row.portal,
      portalLabel: PORTALS[row.portal].label,
      kind: "check",
      statusKey: row.status_key,
      numberOk: PORTALS[row.portal].numberOk(numberOf(PORTALS[row.portal], row)) && !missingFor(PORTALS[row.portal], row),
      missing: missingFor(PORTALS[row.portal], row),
      state: row.portal_state,
      checkedAt: row.portal_checked_at,
      okAt: row.portal_ok_at,
      changedAt: row.portal_changed_at,
      nextCheckAt: row.portal_next_check_at,
      error: row.portal_error,
      checks,
    });
  } catch (err) {
    console.error("portal-agents tracking:", err);
    res.status(500).json({ error: "Could not load the portal status" });
  }
});

/** Check now. */
router.post("/tracking/:id/check", async (req, res) => {
  try {
    const row = await applicationFor(req);
    if (!row) return res.status(404).json({ error: "Application not found" });
    const r = await checkApplication(row.id, { manual: true, staffId: Number(req.user.id) || null });
    res.status(r.ok ? 200 : 400).json(r.ok ? r : { error: r.error });
  } catch (err) {
    console.error("portal-agents check:", err);
    res.status(500).json({ error: "The check failed" });
  }
});

// Every 20 minutes from 7 am to 8:40 pm IST, a small batch of applications due for a check
let running = false;
scheduleForEachOrg("*/20 7-20 * * *", async () => {
  if (running) return;
  running = true;
  try {
    const { rows } = await pool.query(`SELECT to_regclass('public.portal_checks') IS NOT NULL AS ok`);
    if (!rows[0]?.ok) return; // migration not run yet
    await closeFileNumberTasks();
    await closeMissingNumberTasks();
    const s = await runDuePortalChecks();
    if (s.checked) console.log(`[portal agent] checked ${s.checked}, ${s.changed} status changes, ${s.failed} failed`);
  } catch (err) {
    console.error("[CRON] portal agents failed:", err.message);
  } finally {
    running = false;
  }
}, { timezone: "Asia/Kolkata" });

// Passport applications without a file number days after the PSK visit: a task, each working morning
scheduleForEachOrg("40 9 * * 1-6", async () => {
  try {
    const { rows } = await pool.query(`SELECT to_regclass('public.portal_checks') IS NOT NULL AS ok`);
    if (!rows[0]?.ok) return;
    const r = await runMissingFileNumberTasks();
    if (r.made || r.closed) console.log(`[portal agent] file number tasks: ${r.made} made, ${r.closed} closed`);
  } catch (err) {
    console.error("[CRON] missing file numbers failed:", err.message);
  }
}, { timezone: "Asia/Kolkata" });

// Applications nobody has looked at on a CAPTCHA portal for a while (ration cards 7 days, PEARL 3),
// and those still without the number it needs: a task, each working morning
// (after the 9:30 follow-ups, so an application never gets both)
scheduleForEachOrg("50 9 * * 1-6", async () => {
  try {
    const { rows } = await pool.query(`SELECT to_regclass('public.portal_checks') IS NOT NULL AS ok`);
    if (!rows[0]?.ok) return;
    const made = await runRecheckTasks();
    if (made) console.log(`[portal agent] ${made} reminders to check a portal`);
    const n = await runMissingNumberTasks();
    if (n.made || n.closed) console.log(`[portal agent] application number tasks: ${n.made} made, ${n.closed} closed`);
  } catch (err) {
    console.error("[CRON] portal reminders failed:", err.message);
  }
}, { timezone: "Asia/Kolkata" });

// Monday 10:00, after the morning's tasks are made: admins hear what needs attention
scheduleForEachOrg("0 10 * * 1", async () => {
  try {
    const { rows } = await pool.query(`SELECT to_regclass('public.portal_checks') IS NOT NULL AS ok`);
    if (!rows[0]?.ok) return;
    const n = await sendWeeklySummary();
    if (n) console.log(`[portal agent] weekly summary sent to ${n}`);
  } catch (err) {
    console.error("[CRON] weekly agent summary failed:", err.message);
  }
}, { timezone: "Asia/Kolkata" });

export default router;
