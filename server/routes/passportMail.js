// /api/passport-mail: Gmail accounts the passport reader checks, and the passport emails it read.
// Accounts: admins (their centre) and superadmins. Linking emails to applications: everyone who
// works at the centre, in Service Tracking (utils/passportMailLinks.js).

import express from "express";
import jwt from "jsonwebtoken";
import pool from "../db.js";
import { scheduleForEachOrg } from "../tenancy/jobs.js";
import { followedSql, NOT_FOLLOWED } from "../utils/agentsStart.js";
import { seal } from "../utils/secretBox.js";
import {
  passportPeople, passportPerson, otherEmails, suggestionFor, setNotOurs, LIST_DAYS,
} from "../utils/passportMailLinks.js";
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
const staffOnly = (req, res, next) =>
  ["staff", "supervisor", "admin", "superadmin"].includes(role(req))
    ? next()
    : res.status(403).json({ error: "Only staff can do this" });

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
              (ma.last_checked_at AT TIME ZONE current_setting('TimeZone')) AS last_checked_at,
              (ma.last_ok_at AT TIME ZONE current_setting('TimeZone')) AS last_ok_at, ma.last_error, ma.created_at,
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

// ── Emails to link ────────────────────────────────────────────────────────────

/**
 * Whose emails this user sees: their centre's, or all for a superadmin. A Gmail that isn't any
 * centre's holds every centre's customers: its list is for admins and supervisors, while staff
 * only meet those emails on the application they fit.
 */
const emailScope = (req, { list = false } = {}) => {
  if (isSuper(req)) return { sql: "TRUE", params: [] };
  const shared = list && role(req) === "staff" ? "" : " OR ma.centre_id IS NULL";
  return { sql: `(ma.centre_id = $1${shared})`, params: [myCentre(req)] };
};

const fail = (res, err, what) => {
  if (err.status) return res.status(err.status).json({ error: err.message });
  console.error(`passport-mail ${what}:`, err);
  res.status(500).json({ error: "Something went wrong. Try again." });
};

/** For the tab in Service Tracking: is a Gmail read for this user's centre, and how many wait. */
router.get("/summary", staffOnly, async (req, res) => {
  try {
    const scope = emailScope(req, { list: true });
    const { rows } = await pool.query(
      `SELECT EXISTS (SELECT 1 FROM mail_accounts ma WHERE ma.purpose = 'passport' AND ${scope.sql}) AS connected,
              (SELECT COUNT(DISTINCT COALESCE(UPPER(pe.file_number), 'email:' || pe.id))::int
                 FROM passport_emails pe JOIN mail_accounts ma ON ma.id = pe.account_id
                WHERE pe.match_state = 'review' AND NOT pe.for_older AND (pe.file_number IS NOT NULL OR pe.applicant_name IS NOT NULL)
                  AND COALESCE(pe.received_at, pe.created_at) > NOW() - make_interval(days => ${LIST_DAYS})
                  AND ${scope.sql}) AS "toLink"`,
      scope.params
    );
    res.json(rows[0]);
  } catch (err) {
    fail(res, err, "summary");
  }
});

/** One row per passport file. view = link | linked | ignored | older; with q, every view is searched. */
router.get("/people", staffOnly, async (req, res) => {
  try {
    res.json(await passportPeople({
      scope: emailScope(req, { list: true }),
      view: String(req.query.view || "link"),
      q: String(req.query.q || "").trim().slice(0, 80),
    }));
  } catch (err) {
    fail(res, err, "people");
  }
});

/** One passport file: its emails, and the applications it may belong to. */
router.get("/people/:id", staffOnly, async (req, res) => {
  try {
    const email = await emailFor(req);
    if (!email) return res.status(404).json({ error: "Email not found" });
    res.json(await passportPerson(email));
  } catch (err) {
    fail(res, err, "person");
  }
});

/** "Not our customer" for every email of the file, and the way back. */
const setOurs = (notOurs) => async (req, res) => {
  try {
    const email = await emailFor(req);
    if (!email) return res.status(404).json({ error: "Email not found" });
    const n = await setNotOurs(email, notOurs, Number(req.user.id) || null);
    if (!n) return res.status(409).json({ error: "Someone already changed this. Reload the list." });
    await audit(req, notOurs ? "Passport Emails Hidden" : "Passport Emails Restored",
      `${n} passport email${n === 1 ? "" : "s"} (first: no. ${email.id}) ${notOurs ? "marked as not our customer" : "put back in the list to link"}`,
      email.account_centre_id || myCentre(req));
    res.json({ ok: true, emails: n });
  } catch (err) {
    fail(res, err, "not ours");
  }
};
router.post("/people/:id/not-ours", staffOnly, setOurs(true));
router.post("/people/:id/restore", staffOnly, setOurs(false));

/** Emails with neither a name nor a file number, grouped by subject. */
router.get("/other", staffOnly, async (req, res) => {
  try {
    res.json({ subjects: await otherEmails(emailScope(req, { list: true })) });
  } catch (err) {
    fail(res, err, "other");
  }
});

/** May this user open this application? Returns its row (passport services only). */
async function applicationFor(req, trackingId) {
  const { rows } = await pool.query(
    `SELECT st.id, st.status, st.status_key, st.current_step, st.tracking_values,
            se.customer_name, se.created_at::date::text AS entered_on, sf.centre_id, ${followedSql()} AS followed,
            s.status_list AS service_list, sub.status_list AS sub_list, sub.name AS sub_name
       FROM service_tracking st
       JOIN service_entries se ON se.id = st.service_entry_id
       JOIN services s ON s.id = se.category_id
       LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
       LEFT JOIN staff sf ON sf.id = se.staff_id
      WHERE st.id = $1 AND s.name ILIKE '%passport%'`,
    [trackingId]
  );
  const row = rows[0];
  if (!row || (!isSuper(req) && Number(row.centre_id) !== myCentre(req))) return null;
  return row;
}

/** "Passport email for this customer?" on an application without a file number. */
router.get("/suggestion/:trackingId", staffOnly, async (req, res) => {
  try {
    const app = await applicationFor(req, Number(req.params.trackingId) || 0);
    res.json({ suggestion: app?.followed ? await suggestionFor(app) : null });
  } catch (err) {
    fail(res, err, "suggestion");
  }
});

/** "No": not for this application. It stays in the list for others. */
router.post("/suggestion/:trackingId/no", staffOnly, async (req, res) => {
  try {
    const app = await applicationFor(req, Number(req.params.trackingId) || 0);
    const email = await emailFor(req, Number(req.body?.emailId) || 0);
    if (!app || !email) return res.status(404).json({ error: "Not found" });
    await pool.query(
      `INSERT INTO passport_email_dismissals (tracking_id, email_key, staff_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [app.id, email.file_number?.toUpperCase() || `email:${email.id}`, Number(req.user.id) || null]
    );
    res.json({ suggestion: await suggestionFor(app) });
  } catch (err) {
    fail(res, err, "dismiss");
  }
});

/** The email, if this user may see it. */
async function emailFor(req, id = Number(req.params.id)) {
  const scope = emailScope(req);
  const { rows } = await pool.query(
    `SELECT pe.*, ma.centre_id AS account_centre_id
       FROM passport_emails pe JOIN mail_accounts ma ON ma.id = pe.account_id
      WHERE pe.id = $${scope.params.length + 1} AND ${scope.sql}`,
    [...scope.params, Number.isInteger(id) ? id : 0]
  );
  return rows[0] || null;
}

/** Find an application to match by hand: passport applications of the centre, by name, phone or number. */
router.get("/emails/:id/search", staffOnly, async (req, res) => {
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
          AND ${followedSql()}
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

router.post("/emails/:id/match", staffOnly, async (req, res) => {
  const trackingId = Number(req.body?.trackingId);
  if (!Number.isInteger(trackingId) || trackingId <= 0) return res.status(400).json({ error: "Choose an application" });
  try {
    const email = await emailFor(req);
    if (!email) return res.status(404).json({ error: "Email not found" });
    if (email.match_state !== "review") return res.status(409).json({ error: "Someone already dealt with this email. Reload the page." });
    const app = await applicationFor(req, trackingId);
    if (!app) return res.status(403).json({ error: "That is not a passport application of your centre" });
    if (!app.followed) return res.status(400).json({ error: `${NOT_FOLLOWED}.` });
    const r = await applyEmail(email.id, trackingId, { matchBy: "staff", staffId: Number(req.user.id) || null });
    res.json({ ok: true, changed: r.changed, reminders: r.reminders });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error("passport-mail match:", err);
    res.status(500).json({ error: "Could not match the email" });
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
