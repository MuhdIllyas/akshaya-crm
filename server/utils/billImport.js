// Bills & Renewals, once per organization: the KSEB, tax and welfare payments entered before the
// feature, whose next date was saved as the entry's expiry date. Run by scripts/import-bills.js.
//
// One bill per consumer number (or per customer, when the number is not known), from its latest
// payment, and only when that payment's date is today or later: what is already past stays history.
// The entries themselves are not changed. Safe to run again: a bill already there is left alone.

import pool from "../db.js";
import { todayIST, addDays } from "./dates.js";
import { EARLY_DAYS, matchKey, phone10 } from "./bills.js";

/** The old application number, when it can be the bill's own number. */
function oldDetails(fields, raw, phone) {
  const own = fields.filter((f) => !f.type);
  const details = {};
  // APP123 and T123 were made up by Sahayi when staff typed no number
  const text = String(raw || "").trim().replace(/\s+/g, " ").replace(/^(APP|T)\d+$/i, "");
  if (own.length === 1 && text) {
    const [f] = own;
    const digits = text.replace(/\D/g, "");
    if (f.key === "consumer_number") {
      if (digits.length === 13 && !/[a-z]/i.test(text)) details[f.key] = digits;
    } else if (digits && text.length <= 40) details[f.key] = text;
  }
  // the customer's own phone until staff correct it
  for (const f of fields) if (f.type === "phone") details[f.key] = phone;
  return details;
}

const usualMonths = (rule, choices) => {
  const n = rule?.type !== "after" ? null : rule.unit === "years" ? rule.amount * 12 : rule.unit === "months" ? rule.amount : null;
  return n || choices[0];
};

/** What an import would do: { rows: counts per centre and service, bills: [...] }. Writes nothing. */
export async function planBillImport(db = pool, { centreId = null, today = todayIST() } = {}) {
  const entries = (await db.query(
    `SELECT se.id, se.customer_name, se.phone, se.subcategory_id, se.department_charges AS amount, se.staff_id,
            to_char(se.expiry_date, 'YYYY-MM-DD') AS date, se.is_expiry_dismissed AS dismissed,
            s.id AS service_id, s.name AS service, COALESCE(sub.bill_settings, s.bill_settings) AS bill_settings,
            CASE WHEN sub.bill_settings IS NOT NULL THEN sub.id END AS scope, sub.expiry_rule,
            sf.centre_id, c.name AS centre,
            (SELECT t.application_number FROM service_tracking t WHERE t.service_entry_id = se.id AND t.application_number IS NOT NULL
              ORDER BY t.id DESC LIMIT 1) AS number,
            EXISTS (SELECT 1 FROM bill_cycles x WHERE x.entry_id = se.id) AS followed
       FROM service_entries se
       JOIN services s ON s.id = se.category_id AND s.service_kind = 'bill'
       JOIN staff sf ON sf.id = se.staff_id
       JOIN centres c ON c.id = sf.centre_id
       LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
      WHERE se.status IN ('completed', 'pending') AND COALESCE(sub.bill_settings, s.bill_settings) IS NOT NULL AND ($1::int IS NULL OR sf.centre_id = $1)
      ORDER BY c.id, s.name, se.created_at DESC, se.id DESC`, [centreId])).rows;
  const saved = (await db.query(`SELECT a.centre_id, a.service_id, a.phone, a.match_key, t.id AS scope
       FROM bill_accounts a LEFT JOIN subcategories t ON t.id = a.subcategory_id AND t.bill_settings IS NOT NULL`)).rows;

  const rows = new Map();
  const known = new Map(); // person -> { key: details }
  const taken = new Set(); // bills and customers already dealt with
  const there = new Set(); // numbers of bills that are already saved
  // a type with its own details has its own bills
  const at = (e) => `${e.centre_id}/${e.service_id}/${e.scope || ""}`;
  const line = (e) => `${e.centre_id}/${e.service_id}`; // of the table shown
  for (const a of saved) {
    if (a.match_key) there.add(`${at(a)} key ${a.match_key}`);
    taken.add(`${at(a)} saved ${a.phone}`);
  }

  for (const e of entries) {
    if (!rows.has(line(e))) {
      rows.set(line(e), { centre: e.centre, service: e.service, entries: 0, add: 0, missing: 0, now: 0, past: 0, already: 0, dismissed: 0, unusable: 0 });
    }
    rows.get(line(e)).entries++;
    e.ph = phone10(e.phone);
    e.customer = String(e.customer_name || "").trim();
    e.details = oldDetails(e.bill_settings.fields, e.number, e.ph);
    e.key = matchKey(e.bill_settings.fields, e.details, e.scope);
    e.person = `${at(e)} person ${e.ph} ${e.customer.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "")}`;
    if (e.key) known.set(e.person, { ...known.get(e.person), [e.key]: e.details });
  }
  // a payment entered without the number takes it from the customer's other payments, if there is only one
  for (const e of entries) {
    const numbers = Object.entries(known.get(e.person) || {});
    if (!e.key && numbers.length === 1) [[e.key, e.details]] = numbers;
  }

  const bills = [];
  // entries with a number first, so that one without it doesn't make the same customer's bill twice
  for (const e of [...entries.filter((x) => x.key), ...entries.filter((x) => !x.key)]) {
    const row = rows.get(line(e));
    const same = e.key ? `${at(e)} key ${e.key}` : e.person;
    if (taken.has(same)) continue;                // an older payment of a bill already seen
    taken.add(same);
    if (e.followed || there.has(same)) { row.already++; continue; }
    if (!e.key && (taken.has(`${at(e)} numbered ${e.ph}`) || taken.has(`${at(e)} saved ${e.ph}`))) { row.already++; continue; }
    if (e.ph.length !== 10 || !e.customer || !e.date) { row.unusable++; continue; }
    if (e.key) taken.add(`${at(e)} numbered ${e.ph}`);
    if (e.date < today) { row.past++; continue; }
    if (e.dismissed) { row.dismissed++; continue; } // marked as completed on the calendar
    const { due } = e.bill_settings;
    const lookUp = due.type === "after_bill";
    // two months were counted from the payment, which is some days after the bill
    const expectedOn = lookUp ? addDays(e.date, -EARLY_DAYS) : null;
    const lacks = lookUp && !e.key; // a tax reminder needs only the customer
    row.add++;
    if (lacks) row.missing++;
    else if ((lookUp ? expectedOn : addDays(e.date, -e.bill_settings.remindDays)) <= today) row.now++;
    bills.push({ ...e, expectedOn, dueDate: lookUp ? null : e.date, months: due.type === "period" ? usualMonths(e.expiry_rule, due.choices) : null });
  }
  return { rows: [...rows.values()], bills };
}

/** Save the bills of a plan, all or none. Runs the plan again inside the transaction. */
export async function importBills(options = {}) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("LOCK TABLE bill_accounts IN SHARE ROW EXCLUSIVE MODE"); // nobody saves the same bill meanwhile
    const plan = await planBillImport(db, options);
    for (const b of plan.bills) {
      const account = (await db.query(
        `INSERT INTO bill_accounts (centre_id, service_id, subcategory_id, customer_name, phone, details, match_key, period_months, paid_until)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [b.centre_id, b.service_id, b.subcategory_id, b.customer, b.ph, JSON.stringify(b.details), b.key, b.months, b.dueDate])).rows[0].id;
      // deleting the entry later takes the bill away with it, as for any first payment
      const paid = (await db.query(
        `INSERT INTO bill_cycles (account_id, state, entry_id, amount, closed_at, closed_by, undo)
         SELECT $1, 'paid', se.id, $3, se.created_at AT TIME ZONE 'Asia/Kolkata', $4, $5 FROM service_entries se WHERE se.id = $2 RETURNING id`,
        [account, b.id, b.amount, b.staff_id, JSON.stringify({ createdAccount: true, createdCycle: true, imported: true })])).rows[0].id;
      await db.query("INSERT INTO bill_cycles (account_id, prev_id, expected_on, due_date) VALUES ($1, $2, $3, $4)",
        [account, paid, b.expectedOn, b.dueDate]);
    }
    await db.query("COMMIT");
    return plan;
  } catch (err) {
    await db.query("ROLLBACK");
    throw err;
  } finally {
    db.release();
  }
}
