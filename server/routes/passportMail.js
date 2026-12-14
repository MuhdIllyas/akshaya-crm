// /api/passport-mail: Gmail accounts the passport reader checks, and the passport emails it read.
// Accounts: admins (their centre) and superadmins. Emails to match: admins, supervisors, superadmins.

import express from "express";
import jwt from "jsonwebtoken";
import pool from "../db.js";
import { scheduleForEachOrg } from "../tenancy/jobs.js";
import { seal } from "../utils/secretBox.js";
import { KIND_LABELS } from "../utils/passportEmailParse.js";
import {
  checkPassportMail, testMailLogin, friendlyMailError, applyEmail,
} from "../utils/passportMail.js";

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
const isSuper = (req) => role(req) === "superadmin";
const myCentre = (req) => (req.user?.centre_id ? Number(req.user.centre_id) : null);

const onlyAdmins = (req, res, next) =>
  ["admin", "superadmin"].includes(role(req)) ? next() : res.status(403).json({ error: "Only an admin can do this" });
const reviewers = (req, res, next) =>
  ["admin", "supervisor", "superadmin"].includes(role(req))
    ? next()
    : res.status(403).json({ error: "Only an admin or supervisor can do this" });

const audit = (req, action, details, centreId) =>
  pool.query(
    `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())`,
    [action, req.user.username || String(req.user.id), details, centreId]
  );

/** Accounts this user may see: their centre's (and organization-wide ones), or all for a superadmin. */
const accountScope = (req, alias = "ma") =>
  isSuper(req) ? { sql: "TRUE", params: [] } : { sql: `(${alias}.centre_id = $1 OR ${alias}.centre_id IS NULL)`, params: [myCentre(req)] };

// ── Accounts ──────────────────────────────────────────────────────────────────

router.get("/accounts", onlyAdmins, async (req, res) => {
  try {
    const scope = accountScope(req);
    const { rows } = await pool.query(
      `SELECT ma.id, ma.email, ma.centre_id, c.name AS centre_name, ma.is_active,
              ma.last_checked_at, ma.last_ok_at, ma.last_error, ma.created_at,
              (SELECT COUNT(*)::int FROM passport_emails pe WHERE pe.account_id = ma.id) AS emails_read
         FROM mail_accounts ma
         LEFT JOIN centres c ON c.id = ma.centre_id
        WHERE ma.purpose = 'passport' AND ${scope.sql}
        ORDER BY ma.created_at`,
      scope.params
    );
    res.json({ accounts: rows });
  } catch (err) {
    console.error("passport-mail accounts:", err);
    res.status(500).json({ error: "Could not load the accounts" });
  }
});

router.post("/accounts", onlyAdmins, async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const appPassword = String(req.body?.appPassword || "").replace(/\s+/g, ""); // Google shows it in groups of 4
  let centreId = isSuper(req) ? (req.body?.centreId ? Number(req.body.centreId) : null) : myCentre(req);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter the Gmail address" });
  if (appPassword.length < 16) {
    return res.status(400).json({ error: "Paste the 16-letter app password from your Google account (not the Gmail password)" });
  }
  if (!isSuper(req) && !centreId) return res.status(400).json({ error: "Your login has no centre" });

  try {
    await testMailLogin(email, appPassword);
  } catch (err) {
    return res.status(400).json({ error: friendlyMailError(err) });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO mail_accounts (centre_id, email, app_password_enc, purpose, created_by)
       VALUES ($1, $2, $3, 'passport', $4)
       ON CONFLICT (email, purpose) DO UPDATE
         SET app_password_enc = EXCLUDED.app_password_enc, is_active = TRUE, last_error = NULL,
             centre_id = EXCLUDED.centre_id
       RETURNING id, email, centre_id`,
      [centreId, email, seal(appPassword), Number(req.user.id) || null]
    );
    await audit(req, "Passport Mail Connected", `Gmail ${email} connected for reading passport emails`, centreId);
    res.json({ account: rows[0] });
    // First look right away, in the background
    checkPassportMail({ accountId: rows[0].id }).catch((e) => console.error("[passport mail] first check:", e.message));
  } catch (err) {
    console.error("passport-mail add account:", err);
    res.status(500).json({ error: "Could not save the account" });
  }
});

router.delete("/accounts/:id", onlyAdmins, async (req, res) => {
  try {
    const scope = accountScope(req);
    const id = Number(req.params.id);
    const { rows } = await pool.query(
      `DELETE FROM mail_accounts ma WHERE ma.id = $${scope.params.length + 1} AND ${scope.sql} RETURNING email, centre_id`,
      [...scope.params, id]
    );
    if (!rows.length) return res.status(404).json({ error: "Account not found" });
    await audit(req, "Passport Mail Removed", `Gmail ${rows[0].email} removed; its app password was deleted`, rows[0].centre_id);
    res.json({ ok: true });
  } catch (err) {
    console.error("passport-mail remove account:", err);
    res.status(500).json({ error: "Could not remove the account" });
  }
});

/** Check now: this user's accounts, waiting for the result. */
router.post("/check", onlyAdmins, async (req, res) => {
  try {
    const scope = accountScope(req);
    const { rows } = await pool.query(
      `SELECT id FROM mail_accounts ma WHERE ma.purpose = 'passport' AND ma.is_active AND ${scope.sql}`,
      scope.params
    );
    const total = { accounts: 0, newEmails: 0, matched: 0, review: 0, errors: [] };
    for (const { id } of rows) {
      const r = await checkPassportMail({ accountId: id });
      total.accounts += r.accounts;
      total.newEmails += r.newEmails;
      total.matched += r.matched;
      total.review += r.review;
      total.errors.push(...r.errors);
    }
    res.json(total);
  } catch (err) {
    console.error("passport-mail check:", err);
    res.status(500).json({ error: "Could not check the emails" });
  }
});

// ── Emails read ───────────────────────────────────────────────────────────────

/** Emails of accounts this user may see. */
const emailScope = (req) =>
  isSuper(req)
    ? { sql: "TRUE", params: [] }
    : { sql: "(ma.centre_id = $1 OR ma.centre_id IS NULL)", params: [myCentre(req)] };

router.get("/emails", reviewers, async (req, res) => {
  const state = ["review", "matched", "ignored"].includes(req.query.state) ? req.query.state : "review";
  const limit = Math.min(Number(req.query.limit) || 100, 300);
  try {
    const scope = emailScope(req);
    const { rows } = await pool.query(
      `SELECT pe.id, pe.kind, pe.received_at, pe.file_number, pe.applicant_name, pe.service_type, pe.psk,
              pe.visit_date::text AS visit_date, pe.passport_number, pe.speed_post_number, pe.police_station,
              pe.resubmit, pe.hold_remarks, to_char(pe.next_appointment, 'YYYY-MM-DD HH24:MI') AS next_appointment,
              pe.match_state, pe.match_by, pe.candidates, pe.status_applied, pe.note,
              pe.tracking_id, se.customer_name AS matched_name, ma.email AS account_email
         FROM passport_emails pe
         JOIN mail_accounts ma ON ma.id = pe.account_id
         LEFT JOIN service_tracking st ON st.id = pe.tracking_id
         LEFT JOIN service_entries se ON se.id = st.service_entry_id
        WHERE pe.match_state = $${scope.params.length + 1} AND ${scope.sql}
        ORDER BY pe.received_at DESC NULLS LAST, pe.id DESC
        LIMIT ${limit}`,
      [...scope.params, state]
    );
    const counts = (await pool.query(
      `SELECT pe.match_state, COUNT(*)::int AS n
         FROM passport_emails pe JOIN mail_accounts ma ON ma.id = pe.account_id
        WHERE ${scope.sql} GROUP BY pe.match_state`,
      scope.params
    )).rows.reduce((o, r) => ({ ...o, [r.match_state]: r.n }), {});
    res.json({ emails: rows.map((r) => ({ ...r, kind_label: KIND_LABELS[r.kind] || r.kind })), counts });
  } catch (err) {
    console.error("passport-mail emails:", err);
    res.status(500).json({ error: "Could not load the passport emails" });
  }
});

/** The email, if this user may see it. */
async function emailFor(req) {
  const scope = emailScope(req);
  const { rows } = await pool.query(
    `SELECT pe.*, ma.centre_id AS account_centre_id
       FROM passport_emails pe JOIN mail_accounts ma ON ma.id = pe.account_id
      WHERE pe.id = $${scope.params.length + 1} AND ${scope.sql}`,
    [...scope.params, Number(req.params.id)]
  );
  return rows[0] || null;
}

/** Find an application to match by hand: passport applications of the centre, by name, phone or number. */
router.get("/emails/:id/search", reviewers, async (req, res) => {
  const q = String(req.query.q || "").trim();
  if (q.length < 2) return res.json({ results: [] });
  try {
    const email = await emailFor(req);
    if (!email) return res.status(404).json({ error: "Email not found" });
    const centreId = isSuper(req) ? email.account_centre_id : myCentre(req);
    const { rows } = await pool.query(
      `SELECT st.id AS "trackingId", se.customer_name AS name, se.phone,
              CONCAT_WS(' · ', s.name, sub.name) AS service, se.created_at::date::text AS "enteredOn",
              COALESCE(st.current_step, st.status) AS status, st.tracking_values->>'file_number' AS file_number
         FROM service_tracking st
         JOIN service_entries se ON se.id = st.service_entry_id
         JOIN services s ON s.id = se.category_id
         LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
         LEFT JOIN staff sf ON sf.id = se.staff_id
        WHERE s.name ILIKE '%passport%'
          AND ($1::int IS NULL OR sf.centre_id = $1)
          AND (se.customer_name ILIKE $2 OR se.phone ILIKE $2 OR st.application_number ILIKE $2)
        ORDER BY se.created_at DESC
        LIMIT 10`,
      [centreId, `%${q.replace(/[%_]/g, "")}%`]
    );
    res.json({ results: rows });
  } catch (err) {
    console.error("passport-mail search:", err);
    res.status(500).json({ error: "Search failed" });
  }
});

router.post("/emails/:id/match", reviewers, async (req, res) => {
  const trackingId = Number(req.body?.trackingId);
  if (!Number.isInteger(trackingId) || trackingId <= 0) return res.status(400).json({ error: "Choose an application" });
  try {
    const email = await emailFor(req);
    if (!email) return res.status(404).json({ error: "Email not found" });
    if (!isSuper(req)) {
      const { rows } = await pool.query(
        `SELECT sf.centre_id FROM service_tracking st JOIN service_entries se ON se.id = st.service_entry_id
           LEFT JOIN staff sf ON sf.id = se.staff_id WHERE st.id = $1`,
        [trackingId]
      );
      if (!rows[0] || Number(rows[0].centre_id) !== myCentre(req)) {
        return res.status(403).json({ error: "That application is not in your centre" });
      }
    }
    const r = await applyEmail(email.id, trackingId, { matchBy: "staff", staffId: Number(req.user.id) || null });
    res.json({ ok: true, changed: r.changed, reminders: r.reminders });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error("passport-mail match:", err);
    res.status(500).json({ error: "Could not match the email" });
  }
});

router.post("/emails/:id/ignore", reviewers, async (req, res) => {
  try {
    const email = await emailFor(req);
    if (!email) return res.status(404).json({ error: "Email not found" });
    await pool.query(
      `UPDATE passport_emails SET match_state = 'ignored', resolved_by = $2, note = 'Ignored by staff' WHERE id = $1`,
      [email.id, Number(req.user.id) || null]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error("passport-mail ignore:", err);
    res.status(500).json({ error: "Could not ignore the email" });
  }
});

// Every 15 minutes, 7 am to 10 pm IST
scheduleForEachOrg("*/15 7-22 * * *", async () => {
  try {
    const { rows } = await pool.query(`SELECT to_regclass('public.mail_accounts') IS NOT NULL AS ok`);
    if (!rows[0]?.ok) return; // migration not run yet
    await checkPassportMail();
  } catch (err) {
    console.error("[CRON] passport mail failed:", err.message);
  }
}, { timezone: "Asia/Kolkata" });

export default router;
