// /api/bills: the Bills & Renewals page, the saved bills the entry forms offer, and which
// services are bills (Service Management). The rules live in utils/bills.js.

import express from "express";
import pool from "../db.js";
import { io } from "../server.js";
import { authMiddleware } from "./staff.js";
import { scheduleForEachOrg } from "../tenancy/jobs.js";
import { logActivity } from "../utils/activityLogger.js";
import {
  accountsForPhone, canWorkBills, closeUnpaid, findTwin, getBill, listBills, loadBillService, lockOpen,
  normalizeBillSettings, phone10, recordBill, recordContact, recordNotOut, rekeyAccounts, rollBills, stopBill, undoAction, updateAccount,
} from "../utils/bills.js";
import { reminderPreview, sendReminder } from "../utils/billReminders.js";
import { getFetched, refreshFetch, startFetch } from "../utils/billSites.js";

const router = express.Router();

const fail = (res, err) => {
  if (!err.status) console.error("bills.js:", err);
  res.status(err.status || 500).json({ error: err.status ? err.message : "Something went wrong. Please try again.", ...(err.extra || {}) });
};
const route = (fn) => async (req, res, next) => {
  try {
    await fn(req, res, next);
  } catch (err) {
    fail(res, err);
  }
};
const centreOf = (req) => parseInt(req.user.centre_id, 10) || null;
const id = (v) => parseInt(v, 10) || 0;

async function inTransaction(fn) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const out = await fn(db);
    await db.query("COMMIT");
    return out;
  } catch (err) {
    await db.query("ROLLBACK");
    throw err;
  } finally {
    db.release();
  }
}

router.use(authMiddleware(["staff", "supervisor", "admin", "superadmin"]));

/* ---------- the entry forms: anyone who enters services at the centre ----------
   Phone numbers and bill numbers travel in the body, never in the address. */

router.post("/saved", route(async (req, res) => {
  const centreId = centreOf(req);
  const phone = phone10(req.body?.phone);
  if (!centreId || phone.length !== 10) return res.json({ accounts: [] });
  res.json({ accounts: await accountsForPhone({ centreId, serviceId: id(req.body?.serviceId), subcategoryId: id(req.body?.subcategoryId), phone }) });
}));

router.post("/find", route(async (req, res) => {
  const centreId = centreOf(req);
  const service = centreId && (await loadBillService(pool, req.body?.serviceId, req.body?.subcategoryId));
  res.json({ match: service ? await findTwin({ centreId, service, details: req.body?.details, phone: req.body?.phone }) : null });
}));

/* ---------- Service Management ---------- */

router.put("/settings/:serviceId", route(async (req, res) => {
  if (!["admin", "superadmin"].includes(req.user.role)) return res.status(403).json({ error: "Only an admin can change this" });
  // an application keeps the bill settings it had, for when it is switched back
  const settings = req.body?.kind === "bill" ? normalizeBillSettings(req.body?.settings) : null;
  const row = await inTransaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE services SET service_kind = $2, bill_settings = COALESCE($3::jsonb, bill_settings), updated_at = NOW()
        WHERE id = $1 RETURNING id, name, service_kind, bill_settings`,
      [id(req.params.serviceId), settings ? "bill" : "application", settings && JSON.stringify(settings)]);
    if (!rows.length) throw Object.assign(new Error("Service not found"), { status: 404 });
    if (settings) await rekeyAccounts(db, rows[0].id);
    await db.query(
      "INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())",
      ["Service Kind Updated", req.user.username || String(req.user.id),
        `Service "${rows[0].name}": ${settings ? `bill or renewal (${settings.fields.map((f) => f.label).join(", ")})` : "application"}`,
        centreOf(req)]);
    return rows[0];
  });
  res.json(row);
}));

// A type's own details, dates and website to fetch from; settings null = the same as the service
router.put("/settings/:serviceId/types/:typeId", route(async (req, res) => {
  if (!["admin", "superadmin"].includes(req.user.role)) return res.status(403).json({ error: "Only an admin can change this" });
  const settings = req.body?.settings ? normalizeBillSettings(req.body.settings) : null;
  const row = await inTransaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE subcategories t SET bill_settings = $3, updated_at = NOW() FROM services s
        WHERE t.id = $1 AND t.service_id = $2 AND s.id = t.service_id AND s.service_kind = 'bill'
        RETURNING t.id, t.name, t.bill_settings, s.name AS service`,
      [id(req.params.typeId), id(req.params.serviceId), settings && JSON.stringify(settings)]);
    if (!rows.length) throw Object.assign(new Error("Type not found, or its service is not a bill"), { status: 404 });
    await rekeyAccounts(db, id(req.params.serviceId));
    await db.query(
      "INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())",
      ["Service Kind Updated", req.user.username || String(req.user.id),
        `"${rows[0].service}", type "${rows[0].name}": ${settings ? `own bill details (${settings.fields.map((f) => f.label).join(", ")})` : "same bill details as the service"}`,
        centreOf(req)]);
    return rows[0];
  });
  res.json(row);
}));

/* ---------- the page ---------- */

router.get("/access", route(async (req, res) => res.json({ allowed: await canWorkBills(req.user) })));

router.use(route(async (req, res, next) => {
  if (await canWorkBills(req.user)) return next();
  res.status(403).json({ error: "Bills & Renewals is for Customer Relations staff, supervisors and admins" });
}));

// "Fetch bill" from the biller's website: staff type its CAPTCHA, shown to them in Sahayi
const ownerOf = (req) => `${req.user.org || ""}:${req.user.id}`;
router.post("/fetch/start", route(async (req, res) => res.json(await startFetch(ownerOf(req), req.body?.site))));
router.post("/fetch/captcha", route(async (req, res) => res.json(await refreshFetch(ownerOf(req), req.body?.session))));
router.post("/fetch/get", route(async (req, res) => res.json(await getFetched(ownerOf(req), req.body || {}))));

router.post("/list", route(async (req, res) => {
  const { view, q, serviceId, offset } = req.body || {};
  const centreId = centreOf(req);
  const [list, types] = await Promise.all([
    listBills({ centreId, view, q, serviceId: id(serviceId) || null, offset }),
    pool.query(
      `SELECT s.id, s.name FROM services s
        WHERE s.service_kind = 'bill' AND EXISTS (SELECT 1 FROM bill_accounts a WHERE a.service_id = s.id AND a.centre_id = $1 AND a.active)
        ORDER BY s.name`, [centreId]),
  ]);
  res.json({ ...list, types: types.rows });
}));

router.put("/accounts/:accountId", route(async (req, res) => {
  await inTransaction((db) => updateAccount(db, id(req.params.accountId), centreOf(req), req.body || {}));
  res.json({ ok: true });
}));

router.get("/:id", route(async (req, res) => {
  const bill = await getBill(id(req.params.id), centreOf(req));
  if (!bill) return res.status(404).json({ error: "That bill is no longer open" });
  res.json({ ...bill, reminder: await reminderPreview(bill) });
}));

// One action on an open period. The activity log names the service and customer, never the bill's details.
const action = (path, label, fn) =>
  router.post(`/:id/${path}`, route(async (req, res) => {
    const cycleId = id(req.params.id);
    const { locked, out } = await inTransaction(async (db) => {
      const l = await lockOpen(db, cycleId, centreOf(req));
      return { locked: l, out: await fn(db, l, req) };
    });
    await Promise.resolve(logActivity({
      centre_id: centreOf(req), related_type: "bill", related_id: cycleId, action: label,
      description: `${locked.service.name} of ${locked.account.customer_name}`, performed_by: req.user.id, performed_by_role: req.user.role,
    })).catch((err) => console.error("bills.js: activity log failed:", err.message));
    res.json({ ok: true, ...(out || {}) });
  }));

action("bill", "Bill Amount Saved", (db, locked, req) => recordBill(db, locked, req.body || {}));
action("notout", "Bill Not Out Yet", (db, locked, req) => recordNotOut(db, locked, req.body || {}));
action("contact", "Customer Contacted About Bill", (db, locked, req) => recordContact(db, locked, { how: req.body?.how }, req.user.id));
action("remind", "Bill Reminder Sent on WhatsApp", (db, locked, req) => sendReminder(db, locked, req.body || {}, req.user.id, io));
action("elsewhere", "Bill Paid Elsewhere", (db, locked, req) => closeUnpaid(db, locked, "elsewhere", req.user.id, { billDate: req.body?.billDate }));
action("skip", "Bill Reminder Skipped", (db, locked, req) => closeUnpaid(db, locked, "skipped", req.user.id));
action("stop", "Bill No Longer Followed", (db, locked) => stopBill(db, locked));

router.post("/:id/undo", route(async (req, res) => {
  await inTransaction((db) => undoAction(db, id(req.params.id), centreOf(req)));
  res.json({ ok: true });
}));

// Early each morning: periods nobody paid here make way for the next one
scheduleForEachOrg("20 5 * * *", async () => {
  const n = await rollBills();
  if (n) console.log(`Bills: ${n} moved on to the next period`);
});

export default router;
