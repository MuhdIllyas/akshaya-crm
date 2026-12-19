// Bills & Renewals: services that come back every period (KSEB, taxes, welfare payments).
//
// services.service_kind = 'bill' with services.bill_settings:
//   { fields: [{ key, label, type? }],          details kept for each bill (type "phone" or "date")
//     due: { type: "after_bill", months: 2 }    a new bill is out N months after the bill date (KSEB)
//        | { type: "yearly", month: 3, day: 31 } paid until the same date every year (land, building tax)
//        | { type: "period", choices: [3,6,12] } paid until the end of the period paid for (months)
//     remindDays: 10, maxReminders: 2,
//     nameMl: "ഭൂനികുതി" | null          its name in Malayalam messages, else the usual one (billReminders.js)
//     site: "kseb" | "knrk" | "motor" | null } website the amount can be fetched from (billSites.js)
// A type (sub-category) can have its own bill_settings, such as one welfare fund of several. Its
// bills are then kept apart from the service's other bills: the type is their `scope`.
//
// bill_accounts = one bill of a customer. bill_cycles = one period of it; at most one is open.
// A service entry pays the open period and opens the next one. Every function that takes `db`
// runs inside the caller's transaction. client/src/utils/bills.js mirrors nextPeriod for the forms;
// the server's result is the one that is saved.

import pool from "../db.js";
import { todayIST, isYMD, addDays, daysInMonth } from "./dates.js";
import { computeExpiry } from "./expiryRules.js";
import { SITES, siteUrl } from "./billSites.js";

const LAPSE_DAYS = 90; // a period that ended this long ago is no longer chased
const MAX_UNPAID = 3;  // this many periods in a row without the customer: stop following
export const EARLY_DAYS = 10; // people pay some days after the bill: look for the next one this much sooner
const RETRY_DAYS = 3;  // a bill that should be out and isn't
const CONTACTS = ["called", "whatsapp", "in_person", "no_answer"];
const DUE_TYPES = ["after_bill", "yearly", "period"];
const httpErr = (status, message) => Object.assign(new Error(message), { status });
const isDate = (v) => isYMD(v) && !Number.isNaN(Date.parse(v)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

const slug = (t) =>
  String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "detail";
export const phone10 = (v) => String(v || "").replace(/\D/g, "").slice(-10);

/* ---------- settings ---------- */

function whole(v, min, max, message) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw httpErr(400, message);
  return n;
}

/** Check the settings from the editor. Throws with a message for the admin. */
export function normalizeBillSettings(raw) {
  const list = Array.isArray(raw?.fields) ? raw.fields : [];
  if (!list.length) throw httpErr(400, "Add at least one detail to save for each customer");
  if (list.length > 8) throw httpErr(400, "At most 8 details");
  const keys = new Set();
  const labels = new Set();
  const fields = list.map((f) => {
    const label = String(f?.label || "").trim().replace(/\s+/g, " ").slice(0, 60);
    if (!label) throw httpErr(400, "Every detail needs a name");
    if (labels.has(label.toLowerCase())) throw httpErr(400, `"${label}" is in the list twice`);
    labels.add(label.toLowerCase());
    const base = slug(f.key || label);
    let key = base;
    for (let n = 2; keys.has(key); n++) key = `${base}_${n}`;
    keys.add(key);
    if (/mobile|phone/i.test(label)) return { key, label, type: "phone" };
    return /date of birth|\bdob\b/i.test(label) ? { key, label, type: "date" } : { key, label };
  });
  if (!identifying(fields).length) {
    throw httpErr(400, "Add a detail that identifies the bill, such as a consumer number");
  }
  const site = raw?.site || null;
  if (site && !Object.hasOwn(SITES, site)) throw httpErr(400, "Choose the website from the list");
  if (site === "kseb" && !fields.some((f) => f.type === "phone")) throw httpErr(400, 'KSEB asks for the registered mobile: add a detail such as "Mobile registered with KSEB"');
  if (site === "knrk" && !fields.some((f) => f.type === "date")) throw httpErr(400, 'KNRK asks for the date of birth: add the detail "Date of birth"');

  const d = raw?.due || {};
  if (!DUE_TYPES.includes(d.type)) throw httpErr(400, "Choose how the next due date is worked out");
  let due;
  if (d.type === "after_bill") {
    due = { type: d.type, months: whole(d.months, 1, 12, "Choose how many months after the bill date") };
  } else if (d.type === "yearly") {
    const month = whole(d.month, 1, 12, "Choose a date");
    due = { type: d.type, month, day: whole(d.day, 1, daysInMonth(2023, month), "That day is not in the month") };
  } else {
    const choices = [...new Set((Array.isArray(d.choices) ? d.choices : []).map((c) => whole(c, 1, 120, "Periods are in months")))]
      .sort((a, b) => a - b);
    if (!choices.length) throw httpErr(400, "Choose at least one period");
    due = { type: d.type, choices };
  }
  return {
    fields,
    due,
    remindDays: whole(raw.remindDays ?? 10, 1, 60, "Reminders can start 1 to 60 days before"),
    maxReminders: whole(raw.maxReminders ?? 2, 1, 5, "Choose 1 to 5 reminders"),
    nameMl: String(raw.nameMl || "").trim().replace(/\s+/g, " ").slice(0, 60) || null,
    site,
  };
}

/* ---------- details ---------- */

/** The details that tell two bills apart: not a mobile, nor a date of birth. */
export const identifying = (fields) => fields.filter((f) => !f.type);

/** Clean submitted details to the service's fields. Unknown keys are dropped. */
export function cleanDetails(fields, values) {
  const out = {};
  for (const f of fields) {
    let v = String(values?.[f.key] ?? "").trim().replace(/\s+/g, " ");
    if (!v) continue;
    if (v.length > 100) throw httpErr(400, `${f.label}: too long`);
    if (f.type === "phone") {
      v = phone10(v);
      if (v.length !== 10) throw httpErr(400, `${f.label}: enter the 10-digit number`);
    }
    if (f.type === "date" && (!isDate(v) || v < "1900-01-01" || v > todayIST())) throw httpErr(400, `${f.label}: check the date`);
    out[f.key] = v;
  }
  return out;
}

/** What makes two bills the same one: every detail except mobiles and dates. "KL-55 A 1" = "kl 55 a 1", but "12/3" is not "123". */
export function matchKey(fields, details, scope = null) {
  const parts = scope ? [`type=${scope}`] : [];
  for (const f of identifying(fields)) {
    const v = String(details?.[f.key] ?? "").toLowerCase().replace(/\s+/g, "").replace(/(?<=[a-z])-|-(?=[a-z])/g, "");
    if (!v) return null;
    parts.push(`${f.key}=${v}`);
  }
  return identifying(fields).length ? parts.join("|") : null;
}

/* ---------- dates ---------- */

const plusMonths = (ymd, n) => computeExpiry({ type: "after", amount: n, unit: "months" }, ymd);

/** The end of the next period: 30 Jun + 3 months = 30 Sep, and + 3 again = 31 Dec, not 30 Dec. */
function periodEnd(ymd, n) {
  const next = plusMonths(ymd, n);
  const [y, m, d] = ymd.split("-").map(Number);
  if (d !== daysInMonth(y, m)) return next;
  const [ny, nm] = next.split("-").map(Number);
  return `${next.slice(0, 8)}${daysInMonth(ny, nm)}`;
}

/**
 * The period after this payment: { expectedOn } for a bill that has to be looked up,
 * { dueDate } for one that is paid until a date.
 * expected: when the bill being paid was expected. The entry form doesn't ask for the bill date:
 * it is known once staff have fetched the bill, and estimated until then.
 */
export function nextPeriod(due, { today, billDate = null, months = null, paidUntil = null, expected = null }) {
  if (due.type === "after_bill") {
    const n = due.months;
    if (billDate) return { expectedOn: plusMonths(billDate, n) };
    if (expected && expected > addDays(today, 15 * n)) return { expectedOn: expected }; // paying the last bill once more
    if (expected && expected <= today && plusMonths(expected, n) > today) return { expectedOn: plusMonths(expected, n) };
    return { expectedOn: addDays(plusMonths(today, n), -EARLY_DAYS) };
  }
  const early = paidUntil && paidUntil >= today; // paying before it ends loses no days
  if (due.type === "yearly") {
    return { dueDate: computeExpiry({ type: "yearly", month: due.month, day: due.day }, early ? addDays(paidUntil, 1) : today) };
  }
  const n = months || due.choices[0];
  return { dueDate: early ? periodEnd(paidUntil, n) : plusMonths(today, n) };
}

/* ---------- reading and writing rows ---------- */

const D = (c) => `to_char(${c}, 'YYYY-MM-DD')`;
const ACCOUNT = `a.id, a.centre_id, a.service_id, a.subcategory_id, a.customer_name, a.phone, a.label, a.details,
  a.match_key, a.remind_ok, a.period_months, ${D("a.paid_until")} AS paid_until, a.active`;
const CYCLE = `c.id, c.account_id, c.prev_id, c.state, ${D("c.expected_on")} AS expected_on, ${D("c.bill_date")} AS bill_date,
  ${D("c.due_date")} AS due_date, c.amount, c.entry_id, c.reminded_at, c.reminded_by, c.reminded_how, c.reminder_count, c.undo`;

/** The service with the settings of this type: its own, or the service's. scope = the type when they are its own. */
export async function loadBillService(db, serviceId, subcategoryId = null) {
  const { rows } = await db.query(
    `SELECT s.id, s.name, s.service_kind, COALESCE(t.bill_settings, s.bill_settings) AS bill_settings,
            CASE WHEN t.bill_settings IS NOT NULL THEN t.id END AS scope, CASE WHEN t.bill_settings IS NOT NULL THEN t.name END AS type_name, t.name AS chosen_type
       FROM services s LEFT JOIN subcategories t ON t.id = $2 AND t.service_id = s.id WHERE s.id = $1`,
    [parseInt(serviceId, 10) || 0, parseInt(subcategoryId, 10) || null]);
  const s = rows[0];
  return s?.service_kind === "bill" && s.bill_settings ? s : null;
}

const lockAccount = async (db, id) =>
  (await db.query(`SELECT ${ACCOUNT} FROM bill_accounts a WHERE a.id = $1 FOR UPDATE`, [id])).rows[0];
const openCycle = async (db, accountId) =>
  (await db.query(`SELECT ${CYCLE} FROM bill_cycles c WHERE c.account_id = $1 AND c.state = 'open' FOR UPDATE`, [accountId])).rows[0];

const ACCOUNT_COLS = ["customer_name", "phone", "label", "details", "match_key", "remind_ok", "period_months", "paid_until", "subcategory_id", "active"];
const CYCLE_COLS = ["state", "expected_on", "bill_date", "due_date", "amount", "entry_id", "reminded_at", "reminded_by", "reminded_how", "reminder_count"];
const pick = (row, cols) => Object.fromEntries(cols.map((c) => [c, row[c] ?? null]));

// What an action may change, kept on the period so that it can be taken back
const snapshot = (account, cycle) => ({
  account: pick(account, ACCOUNT_COLS),
  ...(cycle ? { cycle: pick(cycle, CYCLE_COLS) } : {}),
});

async function setColumns(db, table, id, values) {
  const cols = Object.keys(values);
  if (!cols.length) return;
  const value = (v) => (v && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v);
  await db.query(
    `UPDATE ${table} SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(", ")}${table === "bill_accounts" ? ", updated_at = NOW()" : ""} WHERE id = $1`,
    [id, ...cols.map((c) => value(values[c]))]
  );
}

const insertOpen = (db, accountId, prevId, { expectedOn = null, dueDate = null }) =>
  db.query("INSERT INTO bill_cycles (account_id, prev_id, expected_on, due_date) VALUES ($1, $2, $3, $4)",
    [accountId, prevId, expectedOn, dueDate]);

// The calendar shows an entry's expiry date. Once a later period is settled, that reminder is spent.
const quietCalendar = (db, accountId, exceptEntryId = 0) =>
  db.query(
    `UPDATE service_entries SET is_expiry_dismissed = TRUE
      WHERE is_expiry_dismissed IS NOT TRUE AND id <> $2
        AND id IN (SELECT entry_id FROM bill_cycles WHERE account_id = $1 AND entry_id IS NOT NULL)`,
    [accountId, exceptEntryId]);
const wakeCalendar = (db, accountId) =>
  db.query(
    `UPDATE service_entries SET is_expiry_dismissed = FALSE
      WHERE id = (SELECT entry_id FROM bill_cycles WHERE account_id = $1 AND entry_id IS NOT NULL ORDER BY id DESC LIMIT 1)`,
    [accountId]);

/* ---------- service entries ---------- */

/**
 * Check the bill part of a new entry, before the entry is inserted.
 * input: { accountId?, details, label, billDate?, months, nextDue, remindOk }.
 * Returns null when the service is not a bill or staff chose not to save it (the entry is then
 * saved as before), else a plan for saveEntryBill with `expiryDate`, the date to put on the entry.
 */
export async function planEntryBill(db, { input, centreId, serviceId, subcategoryId, name, phone, today = todayIST() }) {
  if (!input || typeof input !== "object" || !centreId) return null;
  const service = await loadBillService(db, serviceId, subcategoryId);
  if (!service) return null;
  const { fields, due } = service.bill_settings;
  const bad = (message) => httpErr(400, `${service.name}: ${message}`);

  const ph = phone10(phone);
  if (ph.length !== 10) throw bad("a 10-digit phone number is needed to save the bill");
  if (!String(name || "").trim()) throw bad("the customer's name is needed to save the bill");

  const details = cleanDetails(fields, input.details);
  const key = matchKey(fields, details, service.scope);

  // two people saving the same bill at once end up on one account
  await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`bill:${centreId}:${service.id}:${key || ph}`]);
  let account = null;
  if (input.accountId) {
    account = await lockAccount(db, parseInt(input.accountId, 10) || 0);
    const its = account && (await loadBillService(db, account.service_id, account.subcategory_id));
    if (!account || account.centre_id !== Number(centreId) || account.service_id !== service.id || its?.scope !== service.scope) {
      throw bad("that saved bill was not found. Choose it again.");
    }
  }
  if (key) {
    const twin = (await db.query(
      `SELECT id FROM bill_accounts WHERE centre_id = $1 AND service_id = $2 AND match_key = $3 AND id <> $4
        ORDER BY active DESC, id DESC LIMIT 1`,
      [centreId, service.id, key, account?.id || 0])).rows[0];
    if (twin && account) throw bad("another saved bill already has these details. Choose that one.");
    if (twin) account = await lockAccount(db, twin.id);
  }

  let billDate = null;
  let months = null;
  if (due.type === "after_bill" && input.billDate) {
    if (!isDate(input.billDate)) throw bad("enter the bill date");
    if (input.billDate > today) throw bad("the bill date can't be after today");
    if (input.billDate < addDays(today, -365)) throw bad("the bill date is more than a year ago");
    billDate = input.billDate;
  }
  const open = account ? await openCycle(db, account.id) : null;
  if (due.type === "after_bill") billDate ||= open?.bill_date || null; // staff fetched this bill
  if (due.type === "period" && input.months) months = whole(input.months, 1, 120, `${service.name}: choose the period paid for`);

  const next = nextPeriod(due, { today, billDate, months, paidUntil: account?.paid_until || null, expected: open?.expected_on || null });
  // staff may correct "paid until" (arrears, several years at once)
  if (next.dueDate && input.nextDue) {
    if (!isDate(input.nextDue) || input.nextDue < today || input.nextDue > addDays(today, 3660)) {
      throw bad('"Paid until" has to be a date from today onwards');
    }
    next.dueDate = input.nextDue;
  }
  return {
    service, account, details, key, billDate, months, next,
    centreId: Number(centreId),
    subcategoryId: parseInt(subcategoryId, 10) || null,
    name: String(name).trim(),
    phone: ph,
    label: String(input.label || "").trim().slice(0, 40) || null,
    remindOk: input.remindOk === true,
    expiryDate: next.dueDate || next.expectedOn,
  };
}

/** Save the bill of an entry that was just inserted: pay the open period, open the next. */
export async function saveEntryBill(db, plan, { entryId, amount, staffId }) {
  const { account: old, next } = plan;
  const open = old ? await openCycle(db, old.id) : null;
  const periodMonths = plan.months ?? old?.period_months ?? null;
  const by = parseInt(staffId, 10) || null;
  let accountId = old?.id;
  if (old) {
    await setColumns(db, "bill_accounts", old.id, {
      customer_name: plan.name, phone: plan.phone, label: plan.label, details: plan.details, match_key: plan.key,
      subcategory_id: plan.subcategoryId, remind_ok: plan.remindOk, period_months: periodMonths,
      paid_until: next.dueDate || null, active: true,
    });
  } else {
    accountId = (await db.query(
      `INSERT INTO bill_accounts (centre_id, service_id, subcategory_id, customer_name, phone, label, details, match_key,
                                  remind_ok, period_months, paid_until, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [plan.centreId, plan.service.id, plan.subcategoryId, plan.name, plan.phone, plan.label, JSON.stringify(plan.details), plan.key,
        plan.remindOk, periodMonths, next.dueDate || null, by])).rows[0].id;
  }
  if (plan.remindOk !== !!old?.remind_ok) {
    await db.query("UPDATE bill_accounts SET remind_ok_at = CASE WHEN remind_ok THEN NOW() END WHERE id = $1", [accountId]);
  }

  const undo = JSON.stringify({ ...(old ? snapshot(old, open) : {}), createdAccount: !old, createdCycle: !open });
  let cycleId = open?.id;
  if (open) {
    await db.query(
      `UPDATE bill_cycles SET state = 'paid', entry_id = $2, amount = $3, bill_date = COALESCE($4, bill_date),
              closed_at = NOW(), closed_by = $5, undo = $6 WHERE id = $1`,
      [open.id, entryId, amount, plan.billDate, by, undo]);
  } else {
    cycleId = (await db.query(
      `INSERT INTO bill_cycles (account_id, state, entry_id, amount, bill_date, closed_at, closed_by, undo)
       VALUES ($1, 'paid', $2, $3, $4, NOW(), $5, $6) RETURNING id`,
      [accountId, entryId, amount, plan.billDate, by, undo])).rows[0].id;
  }
  await insertOpen(db, accountId, cycleId, next);
  await quietCalendar(db, accountId, entryId);
  return accountId;
}

/** The period an entry paid, if it paid one. */
export const entryBill = async (db, entryId) =>
  (await db.query(
    `SELECT ${CYCLE}, a.service_id, a.subcategory_id FROM bill_cycles c JOIN bill_accounts a ON a.id = c.account_id WHERE c.entry_id = $1 LIMIT 1`,
    [parseInt(entryId, 10) || 0])).rows[0] || null;

async function restore(db, cycle, nextId) {
  const { undo } = cycle;
  if (nextId) await db.query("DELETE FROM bill_cycles WHERE id = $1", [nextId]);
  if (undo.createdCycle) await db.query("DELETE FROM bill_cycles WHERE id = $1", [cycle.id]);
  else if (undo.cycle) await setColumns(db, "bill_cycles", cycle.id, { ...undo.cycle, undo: null, closed_at: null, closed_by: null });
  if (undo.account) await setColumns(db, "bill_accounts", cycle.account_id, undo.account);
  if (undo.contactId) await db.query("DELETE FROM bill_contacts WHERE id = $1", [undo.contactId]);
  if (undo.before) await setColumns(db, "bill_cycles", undo.before.id, { bill_date: undo.before.bill_date });
  await wakeCalendar(db, cycle.account_id);
}

/**
 * The entry was deleted or turned into another service: put the bill back as it was before it.
 * When the next period was already dealt with, only the link to this entry goes.
 */
export async function removeEntryBill(db, entryId) {
  const cycle = await entryBill(db, entryId);
  if (!cycle) return;
  await lockAccount(db, cycle.account_id);
  const next = (await db.query("SELECT id, state FROM bill_cycles WHERE prev_id = $1 FOR UPDATE", [cycle.id])).rows[0];
  if (!cycle.undo || (next && next.state !== "open")) {
    await db.query("UPDATE bill_cycles SET entry_id = NULL, undo = NULL WHERE id = $1", [cycle.id]);
  } else if (cycle.undo.createdAccount) {
    await db.query("DELETE FROM bill_accounts WHERE id = $1", [cycle.account_id]);
  } else {
    await restore(db, cycle, next?.id);
  }
}

/** An entry that paid a bill was edited: carry the amount, name and phone over. */
export async function syncEntryBill(db, entryId, { amount, name, phone }) {
  const cycle = await entryBill(db, entryId);
  if (!cycle) return;
  await db.query("UPDATE bill_cycles SET amount = $2 WHERE id = $1", [cycle.id, amount]);
  const latest = (await db.query(
    "SELECT id FROM bill_cycles WHERE account_id = $1 AND entry_id IS NOT NULL ORDER BY id DESC LIMIT 1", [cycle.account_id])).rows[0];
  const ph = phone10(phone);
  if (latest?.id === cycle.id && ph.length === 10 && String(name || "").trim()) {
    await setColumns(db, "bill_accounts", cycle.account_id, { customer_name: String(name).trim(), phone: ph });
  }
}

/* ---------- actions on the page ---------- */

/** Lock an open period and its bill for an action. Throws when it was already dealt with. */
export async function lockOpen(db, cycleId, centreId) {
  const ref = (await db.query("SELECT account_id FROM bill_cycles WHERE id = $1", [cycleId])).rows[0];
  const account = ref && (await lockAccount(db, ref.account_id));
  if (!account || (centreId && account.centre_id !== Number(centreId))) throw httpErr(404, "That bill was not found");
  const cycle = await openCycle(db, account.id);
  if (!cycle || cycle.id !== Number(cycleId) || !account.active) {
    throw httpErr(409, "Someone already dealt with this bill. The list is up to date now.");
  }
  const service = await loadBillService(db, account.service_id, account.subcategory_id);
  if (!service) throw httpErr(409, "This service is no longer set up as a bill");
  return { account, cycle, service };
}

const remember = (db, { account, cycle }, more = {}) =>
  db.query("UPDATE bill_cycles SET undo = $2 WHERE id = $1", [cycle.id, JSON.stringify({ ...snapshot(account, cycle), ...more })]);

const checkBillDate = (v, today) => {
  if (!isDate(v) || v > today || v < addDays(today, -365)) throw httpErr(400, "Check the bill date");
  return v;
};

/**
 * Staff looked the bill up. Any bill can have an amount, and none needs one. One that comes N months
 * after the last (KSEB) also has its last date to pay and bill date; the others keep "paid until".
 */
export async function recordBill(db, locked, { amount, dueDate, billDate }, today = todayIST()) {
  const n = amount === "" || amount == null ? null : Number(amount);
  if (n !== null && !(n > 0 && n < 1e7)) throw httpErr(400, "Check the amount");
  const patch = { amount: n };
  if (locked.service.bill_settings.due.type === "after_bill") {
    if (n === null && !dueDate) throw httpErr(400, "Type the amount or the last date to pay. If you know neither, tell the customer without them.");
    if (dueDate && !isDate(dueDate)) throw httpErr(400, "Check the last date to pay");
    if (dueDate && (dueDate < addDays(today, -60) || dueDate > addDays(today, 120))) throw httpErr(400, "Check the last date to pay: it is too far from today");
    if (billDate && checkBillDate(billDate, today) > (dueDate || today)) throw httpErr(400, "Check the bill date");
    Object.assign(patch, { due_date: dueDate || null, bill_date: billDate || null });
  }
  await remember(db, locked);
  await setColumns(db, "bill_cycles", locked.cycle.id, patch);
}

/**
 * The new bill isn't out yet: back to Later. billDate = the date of the bill the website still
 * shows, which is the last one; the next is counted from it.
 */
export async function recordNotOut(db, locked, { billDate } = {}, today = todayIST()) {
  const { cycle, service } = locked;
  const { due } = service.bill_settings;
  if (due.type !== "after_bill" || cycle.due_date || cycle.amount) throw httpErr(400, "This bill is already saved");
  const soon = addDays(today, RETRY_DAYS);
  let expectedOn = soon;
  let before = null;
  if (billDate) {
    const counted = plusMonths(checkBillDate(billDate, today), due.months);
    if (counted > soon) expectedOn = counted;
    before = cycle.prev_id && (await db.query(
      `SELECT c.id, ${D("c.bill_date")} AS bill_date FROM bill_cycles c WHERE c.id = $1 AND (c.bill_date IS NULL OR c.bill_date < $2::date)`,
      [cycle.prev_id, billDate])).rows[0];
  }
  await remember(db, locked, before ? { before } : {});
  // a reminder sent without an amount was for a bill that isn't there yet
  await setColumns(db, "bill_cycles", cycle.id, { expected_on: expectedOn, reminded_at: null, reminded_by: null, reminded_how: null, reminder_count: 0 });
  if (before) await setColumns(db, "bill_cycles", before.id, { bill_date: billDate });
  return { expectedOn };
}

/** Staff contacted the customer. Without an answer the bill stays where it is, to try again. */
export async function recordContact(db, locked, { how, lang = null } = {}, staffId) {
  if (!CONTACTS.includes(how)) throw httpErr(400, "Choose how the customer was contacted");
  const { rows } = await db.query(
    "INSERT INTO bill_contacts (cycle_id, how, staff_id, lang) VALUES ($1, $2, $3, $4) RETURNING id", [locked.cycle.id, how, staffId, lang]);
  await remember(db, locked, { contactId: rows[0].id });
  if (how === "no_answer") return;
  await db.query(
    `UPDATE bill_cycles SET reminded_at = NOW(), reminded_by = $2, reminded_how = $3, reminder_count = reminder_count + 1 WHERE id = $1`,
    [locked.cycle.id, staffId, how]);
}

// The period after one that was not paid here
function following({ account, cycle, service }, today) {
  const { due } = service.bill_settings;
  if (due.type === "after_bill") {
    let date = plusMonths(cycle.bill_date || cycle.expected_on || today, due.months);
    while (date < today) date = plusMonths(date, due.months);
    return { expectedOn: date };
  }
  const step = due.type === "yearly" ? 12 : account.period_months || due.choices[0];
  let date = cycle.due_date || today;
  do date = periodEnd(date, step); while (date < today);
  return { dueDate: date };
}

/**
 * 'elsewhere' = paid somewhere else, 'skipped' = no reminder for this one. The next period opens.
 * billDate: the website showed this bill as paid, so its date is known.
 */
export async function closeUnpaid(db, locked, state, staffId, { today = todayIST(), billDate = null } = {}) {
  const { account, service } = locked;
  const known = service.bill_settings.due.type === "after_bill" && billDate ? checkBillDate(billDate, today) : null;
  const cycle = { ...locked.cycle, bill_date: known || locked.cycle.bill_date };
  const next = following({ ...locked, cycle }, today);
  await remember(db, locked);
  await db.query("UPDATE bill_cycles SET state = $2, closed_at = NOW(), closed_by = $3, bill_date = $4 WHERE id = $1",
    [cycle.id, state, staffId || null, cycle.bill_date]);
  await insertOpen(db, account.id, cycle.id, next);
  if (state === "elsewhere" && next.dueDate) await setColumns(db, "bill_accounts", account.id, { paid_until: next.dueDate });
  await quietCalendar(db, account.id);
  return next;
}

/** Stop following a bill (sold, moved). Entering it again starts it again. */
export async function stopBill(db, locked) {
  await remember(db, locked);
  await setColumns(db, "bill_accounts", locked.account.id, { active: false });
  await quietCalendar(db, locked.account.id);
}

/** Take back the last action on a period, if nothing happened after it. */
export async function undoAction(db, cycleId, centreId) {
  const ref = (await db.query("SELECT account_id FROM bill_cycles WHERE id = $1", [cycleId])).rows[0];
  const account = ref && (await lockAccount(db, ref.account_id));
  if (!account || (centreId && account.centre_id !== Number(centreId))) throw httpErr(404, "That bill was not found");
  const cycle = (await db.query(`SELECT ${CYCLE} FROM bill_cycles c WHERE c.id = $1 FOR UPDATE`, [cycleId])).rows[0];
  const next = (await db.query(`SELECT ${CYCLE} FROM bill_cycles c WHERE c.prev_id = $1 FOR UPDATE`, [cycleId])).rows[0];
  if (!cycle.undo || cycle.entry_id || (next && (next.state !== "open" || next.undo))) {
    throw httpErr(409, "This can't be taken back any more");
  }
  await restore(db, cycle, next?.id);
}

/** Correct the saved details, the name of the bill or the customer's permission. */
export async function updateAccount(db, accountId, centreId, { details, label, remindOk }) {
  const account = await lockAccount(db, accountId);
  if (!account || account.centre_id !== Number(centreId)) throw httpErr(404, "That bill was not found");
  const service = await loadBillService(db, account.service_id, account.subcategory_id);
  if (!service) throw httpErr(409, "This service is no longer set up as a bill");
  const patch = {};
  if (details && typeof details === "object") {
    const { fields } = service.bill_settings;
    patch.details = cleanDetails(fields, { ...account.details, ...details });
    patch.match_key = matchKey(fields, patch.details, service.scope);
    if (patch.match_key && patch.match_key !== account.match_key) {
      const twin = await db.query(
        "SELECT customer_name FROM bill_accounts WHERE centre_id = $1 AND service_id = $2 AND match_key = $3 AND id <> $4 LIMIT 1",
        [centreId, account.service_id, patch.match_key, accountId]);
      if (twin.rows.length) throw httpErr(400, `These details are already saved for ${twin.rows[0].customer_name}`);
    }
  }
  if (label !== undefined) patch.label = String(label || "").trim().slice(0, 40) || null;
  if (typeof remindOk === "boolean") patch.remind_ok = remindOk;
  if (!Object.keys(patch).length) return;
  await setColumns(db, "bill_accounts", accountId, {
    ...patch, ...(typeof remindOk === "boolean" && remindOk !== account.remind_ok ? { remind_ok_at: remindOk ? new Date() : null } : {}),
  });
  // taking an earlier action back must not bring the old details or permission back
  await db.query(
    "UPDATE bill_cycles SET undo = jsonb_set(undo, '{account}', (undo->'account') || $2::jsonb) WHERE account_id = $1 AND undo ? 'account'",
    [accountId, JSON.stringify(patch)]);
}

/** The list of details of a service or type changed: work the "same bill" keys out again. */
export async function rekeyAccounts(db, serviceId) {
  const { rows } = await db.query("SELECT id, subcategory_id, details, match_key FROM bill_accounts WHERE service_id = $1 FOR UPDATE", [serviceId]);
  const types = new Map();
  for (const a of rows) {
    if (!types.has(a.subcategory_id)) types.set(a.subcategory_id, await loadBillService(db, serviceId, a.subcategory_id));
    const service = types.get(a.subcategory_id);
    if (!service) continue;
    const key = matchKey(service.bill_settings.fields, a.details, service.scope);
    if (key !== a.match_key) await db.query("UPDATE bill_accounts SET match_key = $2 WHERE id = $1", [a.id, key]);
  }
}

/**
 * Once a day: a KSEB bill nobody paid here makes way for the next one, and a renewal that ended
 * long ago is dropped. After MAX_UNPAID periods in a row without the customer, the bill rests
 * until they come in again.
 */
export async function rollBills(today = todayIST()) {
  const { rows } = await pool.query(
    `SELECT c.id, ${D("c.expected_on")} AS expected_on, ${D("c.bill_date")} AS bill_date, ${D("c.due_date")} AS due_date,
            COALESCE(t.bill_settings, s.bill_settings)->'due' AS due,
            (SELECT COUNT(*)::int FROM bill_cycles x WHERE x.account_id = a.id AND x.state <> 'open'
                AND x.id > COALESCE((SELECT MAX(p.id) FROM bill_cycles p WHERE p.account_id = a.id AND p.state = 'paid'), 0)) AS unpaid
       FROM bill_cycles c
       JOIN bill_accounts a ON a.id = c.account_id AND a.active
       JOIN services s ON s.id = a.service_id AND s.service_kind = 'bill'
       LEFT JOIN subcategories t ON t.id = a.subcategory_id
      WHERE c.state = 'open' AND LEAST(c.expected_on, c.due_date) < $1::date`, [today]);
  let moved = 0;
  for (const r of rows) {
    const ended = r.due.type === "after_bill"
      ? plusMonths(r.bill_date || r.expected_on || r.due_date, r.due.months) <= today && (!r.due_date || r.due_date < today)
      : !!r.due_date && addDays(r.due_date, LAPSE_DAYS) < today;
    if (!ended) continue;
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const locked = await lockOpen(db, r.id);
      if (r.due.type === "period" || r.unpaid + 1 >= MAX_UNPAID) {
        await db.query("UPDATE bill_cycles SET state = 'lapsed', closed_at = NOW(), undo = NULL WHERE id = $1", [r.id]);
        await setColumns(db, "bill_accounts", locked.account.id, { active: false });
        await quietCalendar(db, locked.account.id);
      } else {
        await closeUnpaid(db, locked, "lapsed", null, { today });
      }
      await db.query("COMMIT");
      moved++;
    } catch (err) {
      await db.query("ROLLBACK");
      if (!err.status) console.error("Bills: could not move on from a period:", err.message);
    } finally {
      db.release();
    }
  }
  return moved;
}

/* ---------- who does this work ---------- */

/** Customer Relations staff, and always the centre's supervisors and admins. */
export async function canWorkBills(user) {
  if (!user?.centre_id) return false;
  if (["admin", "supervisor"].includes(user.role)) return true;
  if (user.role !== "staff") return false;
  const { rows } = await pool.query(
    "SELECT LOWER(TRIM(department)) = 'customer relations' AS yes FROM staff WHERE id = $1 AND centre_id = $2", [user.id, user.centre_id]);
  return rows[0]?.yes === true;
}

/* ---------- the lists ---------- */

export const VIEWS = ["fetch", "ready", "sent", "missing", "later"];

// Without its details a KSEB bill can't be looked up; a tax reminder needs only the customer.
// Staff can also tell the customer without looking anything up: then it counts as reminded.
const LOOK_UP = "c.due_date IS NULL AND c.amount IS NULL AND c.reminded_at IS NULL";
const VIEW_SQL = `CASE
  WHEN c.reminded_at IS NULL AND cfg.bill_settings->'due'->>'type' = 'after_bill' AND EXISTS (SELECT 1 FROM jsonb_array_elements(cfg.bill_settings->'fields') f WHERE COALESCE(a.details->>(f->>'key'), '') = '') THEN 'missing'
  WHEN cfg.bill_settings->'due'->>'type' = 'after_bill' AND ${LOOK_UP} THEN
    CASE WHEN c.expected_on <= $2::date THEN 'fetch' ELSE 'later' END
  WHEN c.reminded_at IS NOT NULL THEN 'sent'
  WHEN cfg.bill_settings->'due'->>'type' = 'after_bill' THEN 'ready'
  WHEN COALESCE(c.due_date, c.expected_on) - (cfg.bill_settings->>'remindDays')::int <= $2::date THEN 'ready'
  ELSE 'later' END`;

const billsSql = (centre) => `
  SELECT c.id, a.id AS account_id, a.centre_id, ${VIEW_SQL} AS view, a.customer_name, a.phone, a.label, a.details, a.remind_ok, a.message_lang, a.period_months,
         s.id AS service_id, s.name AS service_name, CASE WHEN t.bill_settings IS NOT NULL THEN t.name END AS type_name, a.subcategory_id, cfg.bill_settings->'fields' AS fields, cfg.bill_settings->'due' AS due, cfg.bill_settings->>'nameMl' AS name_ml,
         cfg.bill_settings->>'site' AS site,
         ${D("c.expected_on")} AS expected_on, ${D("c.bill_date")} AS bill_date, ${D("c.due_date")} AS due_date, c.amount,
         ${D("(c.reminded_at AT TIME ZONE 'Asia/Kolkata')")} AS reminded_on, st.name AS reminded_by, c.reminded_how, c.reminder_count,
         (SELECT ${D("(MAX(x.created_at) AT TIME ZONE 'Asia/Kolkata')")} FROM bill_contacts x
           WHERE x.cycle_id = c.id AND x.how = 'no_answer' AND (c.reminded_at IS NULL OR x.created_at > c.reminded_at)) AS no_answer_on,
         (SELECT ${D("MAX(p.bill_date)")} FROM bill_cycles p WHERE p.account_id = a.id AND p.state <> 'open') AS last_bill_date,
         COALESCE(c.due_date, c.expected_on) AS sort_date
    FROM bill_cycles c
    JOIN bill_accounts a ON a.id = c.account_id AND a.active
    JOIN services s ON s.id = a.service_id AND s.service_kind = 'bill'
    LEFT JOIN subcategories t ON t.id = a.subcategory_id
    JOIN LATERAL (SELECT COALESCE(t.bill_settings, s.bill_settings) AS bill_settings) cfg ON cfg.bill_settings IS NOT NULL
    LEFT JOIN staff st ON st.id = c.reminded_by
   WHERE c.state = 'open' AND ${centre}`;
const BASE_SQL = billsSql("a.centre_id = $1");

/**
 * For the calendar: per centre and day, how many bills to look up and how many have their last day.
 * What should have been looked up earlier counts for today. centreIds null = every centre.
 */
export async function billDays(centreIds = null, today = todayIST()) {
  const { rows } = await pool.query(
    `SELECT b.centre_id, ce.name AS centre_name, to_char(b.day, 'YYYY-MM-DD') AS date,
            COUNT(*) FILTER (WHERE b.look_up)::int AS look_up, COUNT(*) FILTER (WHERE NOT b.look_up)::int AS due
       FROM (SELECT x.*, CASE WHEN look_up THEN GREATEST(expected_on::date, $2::date) ELSE due_date::date END AS day
               FROM (SELECT r.*, (r.due->>'type' = 'after_bill' AND r.due_date IS NULL) AS look_up
                       FROM (${billsSql("($1::int[] IS NULL OR a.centre_id = ANY($1::int[]))")}) r) x
              WHERE NOT look_up OR view IN ('fetch', 'later')) b
       JOIN centres ce ON ce.id = b.centre_id
      WHERE b.day >= $2::date GROUP BY 1, 2, 3 ORDER BY 3, 2`, [centreIds, today]);
  return rows;
}

/** SQL for the name of an entry's date: a bill comes back, a document expires. s = the services alias, se = the entry's. */
export const dateLabelSql = (s) => `CASE WHEN ${s}.service_kind IS DISTINCT FROM 'bill' THEN 'Expiry'
  WHEN COALESCE((SELECT t.bill_settings FROM subcategories t WHERE t.id = se.subcategory_id), ${s}.bill_settings)->'due'->>'type' = 'after_bill' THEN 'Next bill' ELSE 'Paid until' END`;

/** One list with the counts of all of them. q looks at names, phones and the saved details. */
export async function listBills({ centreId, view, q = "", serviceId = null, offset = 0, limit = 50, today = todayIST() }) {
  const params = [centreId, today];
  let where = "TRUE";
  if (serviceId) {
    params.push(serviceId);
    where += ` AND service_id = $${params.length}`;
  }
  const text = String(q || "").toLowerCase().replace(/[\s-]+/g, "").slice(0, 60);
  if (text) {
    params.push(`%${text.replace(/[\\%_]/g, "\\$&")}%`);
    const squeeze = (c) => `regexp_replace(lower(${c}), '[\\s-]+', '', 'g') LIKE $${params.length}`;
    where += ` AND (${squeeze("customer_name || ' ' || phone || ' ' || COALESCE(label, '')")}
      OR EXISTS (SELECT 1 FROM jsonb_each_text(details) d WHERE ${squeeze("d.value")}))`;
  }
  const v = VIEWS.includes(view) ? view : "fetch";
  params.push(v, limit, Math.max(parseInt(offset, 10) || 0, 0));
  const n = params.length;
  const { rows } = await pool.query(
    `WITH b AS (${BASE_SQL}), f AS (SELECT * FROM b WHERE ${where})
     SELECT (SELECT jsonb_object_agg(view, n) FROM (SELECT view, COUNT(*) AS n FROM f GROUP BY view) x) AS counts,
            (SELECT COALESCE(jsonb_agg(r ORDER BY r.sort_date, r.id), '[]')
               FROM (SELECT * FROM f WHERE view = $${n - 2} ORDER BY sort_date, id LIMIT $${n - 1} OFFSET $${n}) r) AS items`, params);
  return { view: v, counts: Object.fromEntries(VIEWS.map((k) => [k, Number(rows[0].counts?.[k] || 0)])), items: rows[0].items };
}

/** One open bill with the periods before it. */
export async function getBill(cycleId, centreId, today = todayIST()) {
  const { rows } = await pool.query(
    `SELECT b.*, COALESCE(t.website, s.website) AS website
       FROM (${BASE_SQL}) b JOIN services s ON s.id = b.service_id LEFT JOIN subcategories t ON t.id = b.subcategory_id WHERE b.id = $3`, [centreId, today, cycleId]);
  if (!rows.length) return null;
  const past = await pool.query(
    `SELECT c.id, c.state, c.amount, ${D("COALESCE(se.created_at, c.closed_at AT TIME ZONE 'Asia/Kolkata')")} AS date
       FROM bill_cycles c LEFT JOIN service_entries se ON se.id = c.entry_id
      WHERE c.account_id = $1 AND c.state <> 'open' ORDER BY c.id DESC LIMIT 12`, [rows[0].account_id]);
  const contacts = await pool.query(
    `SELECT x.id, x.how, x.lang, ${D("(x.created_at AT TIME ZONE 'Asia/Kolkata')")} AS date, st.name AS by
       FROM bill_contacts x LEFT JOIN staff st ON st.id = x.staff_id
      WHERE x.cycle_id = $1 ORDER BY x.id DESC LIMIT 10`, [cycleId]);
  // the page where the amount can be looked up by hand
  const website = siteUrl(rows[0].site) || (/^https?:\/\//i.test(rows[0].website || "") ? rows[0].website : null);
  return { ...rows[0], website, past: past.rows, contacts: contacts.rows };
}

/** The bills saved for a phone number, for the entry form: those with the same kind of details. */
export async function accountsForPhone({ centreId, serviceId, subcategoryId, phone }) {
  const service = await loadBillService(pool, serviceId, subcategoryId);
  if (!service) return [];
  const { rows } = await pool.query(
    `SELECT a.id, a.label, a.details, a.remind_ok, a.period_months, ${D("a.paid_until")} AS paid_until, a.subcategory_id,
            c.amount, ${D("c.bill_date")} AS bill_date, ${D("c.due_date")} AS due_date
       FROM bill_accounts a LEFT JOIN bill_cycles c ON c.account_id = a.id AND c.state = 'open'
       LEFT JOIN subcategories t ON t.id = a.subcategory_id AND t.bill_settings IS NOT NULL
      WHERE a.centre_id = $1 AND a.service_id = $2 AND a.phone = $3 AND t.id IS NOT DISTINCT FROM $4::int
      ORDER BY a.active DESC, a.updated_at DESC LIMIT 20`, [centreId, service.id, phone10(phone), service.scope]);
  return rows;
}

/** Is a bill with these details already saved under another phone number? */
export async function findTwin({ centreId, service, details, phone }) {
  const fields = identifying(service.bill_settings.fields);
  const key = matchKey(fields, cleanDetails(fields, details), service.scope);
  if (!key) return null;
  const { rows } = await pool.query(
    `SELECT id, customer_name, phone, ${D("paid_until")} AS paid_until FROM bill_accounts
      WHERE centre_id = $1 AND service_id = $2 AND match_key = $3 ORDER BY active DESC, id DESC LIMIT 1`,
    [centreId, service.id, key]);
  if (!rows.length) return null;
  const r = rows[0];
  return { id: r.id, name: r.customer_name, phoneEnd: r.phone.slice(-4), samePhone: r.phone === phone10(phone), paid_until: r.paid_until };
}
