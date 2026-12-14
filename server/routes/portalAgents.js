// /api/portal-agents: which portal a service is checked on, an application's portal status,
// "Check now", and the round of daily checks (cron at the bottom).

import express from "express";
import jwt from "jsonwebtoken";
import pool from "../db.js";
import { scheduleForEachOrg } from "../tenancy/jobs.js";
import { resolveStatusList, currentStatus, statusForStage } from "../utils/statusLists.js";
import { PORTALS, PORTAL_OPTIONS, isChecked, checkApplication, runDuePortalChecks } from "../utils/portalAgents.js";

const router = express.Router();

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
    `SELECT st.id, st.application_number, st.portal_state, st.portal_checked_at, st.portal_ok_at,
            st.portal_changed_at, st.portal_next_check_at, st.portal_error, s.portal, sf.centre_id,
            sub.name AS subcategory_name, st.status, st.status_key,
            s.status_list AS service_list, sub.status_list AS sub_list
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

/** Which portal a service is checked on (admins). */
router.put("/services/:id", async (req, res) => {
  if (!["admin", "superadmin"].includes(role(req))) return res.status(403).json({ error: "Only an admin can change this" });
  const portal = req.body?.portal ? String(req.body.portal) : null;
  if (portal && !PORTALS[portal]) return res.status(400).json({ error: "Unknown portal" });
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

/** An application's portal status and its recent checks. */
router.get("/tracking/:id", async (req, res) => {
  try {
    const row = await applicationFor(req);
    if (!row) return res.status(404).json({ error: "Application not found" });
    if (!row.portal || !PORTALS[row.portal]) return res.json({ portal: null });
    const p = PORTALS[row.portal];
    if (!isChecked(row.portal)) {
      // Link-only portal: where "Open on <portal>" goes, and the quick status buttons staff use
      // once they have seen it there (Processing / Resubmit / Approved → this service's statuses)
      const list = resolveStatusList(row.service_list, row.sub_list);
      const cur = currentStatus(list, row.status_key, row.status);
      const quick = [["in_progress", "Processing"], ["resubmit", "Resubmit"], ["completed", "Approved"]]
        .map(([stage, caption]) => {
          const item = cur?.stage === stage ? cur : statusForStage(list, stage);
          return item?.key ? { stage, caption, key: item.key, label: item.label } : null;
        })
        .filter(Boolean);
      return res.json({
        quick,
        currentKey: cur?.key || null,
        currentStage: cur?.stage || null,
        portal: row.portal,
        portalLabel: p.label,
        kind: "link",
        numberOk: p.numberOk(row.application_number),
        link: p.linkFor(row.application_number, row.subcategory_name),
      });
    }
    const { rows: checks } = await pool.query(
      `SELECT id, ok, outcome, summary, error, changed, status_applied, manual, created_at
         FROM portal_checks WHERE service_tracking_id = $1 ORDER BY created_at DESC LIMIT 10`,
      [row.id]
    );
    res.json({
      portal: row.portal,
      portalLabel: PORTALS[row.portal].label,
      kind: "check",
      numberOk: PORTALS[row.portal].numberOk(row.application_number),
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
    const s = await runDuePortalChecks();
    if (s.checked) console.log(`[portal agent] checked ${s.checked}, ${s.changed} status changes, ${s.failed} failed`);
  } catch (err) {
    console.error("[CRON] portal agents failed:", err.message);
  } finally {
    running = false;
  }
}, { timezone: "Asia/Kolkata" });

export default router;
