// utils/expiryRules.js — how long what a service issues stays valid.
//
// A rule lives on services.expiry_rule and can be overridden per subcategory
// (subcategories.expiry_rule, NULL = same as the service). Shapes:
//   { type: "none" }                                  no expiry
//   { type: "manual" }                                staff type the date
//   { type: "after", amount: 10, unit: "years" }      N days/months/years after the application
//   { type: "yearly", month: 3, day: 31 }             the next 31 March on/after the application
// A service with no rule yet falls back to its old has_expiry switch (manual / none).
// client/src/utils/expiryRules.js mirrors computeExpiry/describeRule for the entry form;
// the server's result is the one that is saved.

import { daysInMonth, todayIST, addDays } from "./dates.js";

const UNITS = ["days", "months", "years"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

/** Validate a rule from a request. Returns a clean rule, or null for "not set / inherit". Throws on bad input. */
export function normalizeRule(raw) {
  if (raw == null || raw === "" || raw.type === "inherit") return null;
  const type = raw.type;
  if (type === "none") return { type };
  if (type === "manual") {
    // optional suggested period: the entry form fills it in and staff change it when needed
    const s = raw.suggest;
    if (!s || s.amount === "" || s.amount == null) return { type };
    const amount = parseInt(s.amount, 10);
    if (!Number.isInteger(amount) || amount < 1 || amount > 1200) throw new Error("Expiry: the suggested period needs a number");
    if (!UNITS.includes(s.unit)) throw new Error("Expiry: choose days, months or years for the suggestion");
    return { type, suggest: { amount, unit: s.unit } };
  }
  if (type === "after") {
    const amount = parseInt(raw.amount, 10);
    if (!Number.isInteger(amount) || amount < 1 || amount > 1200) throw new Error("Expiry: enter how many days, months or years");
    if (!UNITS.includes(raw.unit)) throw new Error("Expiry: choose days, months or years");
    return { type, amount, unit: raw.unit };
  }
  if (type === "yearly") {
    const month = parseInt(raw.month, 10);
    const day = parseInt(raw.day, 10);
    if (!(month >= 1 && month <= 12)) throw new Error("Expiry: choose a month");
    if (!(day >= 1 && day <= daysInMonth(2024, month))) throw new Error("Expiry: that day is not in the month");
    return { type, month, day };
  }
  throw new Error("Expiry: unknown rule");
}

/** The rule set on a service row ({ expiry_rule, has_expiry }), with the old switch as the fallback. */
export function serviceRule(service) {
  if (service?.expiry_rule?.type) return service.expiry_rule;
  return { type: service?.has_expiry ? "manual" : "none" };
}

/** The rule that applies to an entry: the subcategory's own rule, else the service's. */
export function effectiveRule(service, subRule) {
  return subRule?.type ? subRule : serviceRule(service);
}

export const isAuto = (rule) => rule?.type === "after" || rule?.type === "yearly";
export const hasExpiry = (rule) => !!rule && rule.type !== "none";

/** Expiry date ("YYYY-MM-DD") for an application made on appliedOn ("YYYY-MM-DD"), or null if the rule doesn't compute one. */
export function computeExpiry(rule, appliedOn) {
  if (!rule || !appliedOn) return null;
  const [y, m, d] = appliedOn.split("-").map(Number);
  if (rule.type === "after") {
    if (rule.unit === "days") return addDays(appliedOn, rule.amount);
    const months = rule.unit === "years" ? rule.amount * 12 : rule.amount;
    const total = (m - 1) + months;
    const ty = y + Math.floor(total / 12);
    const tm = (total % 12) + 1;
    const td = Math.min(d, daysInMonth(ty, tm)); // 31 Jan + 1 month = 28/29 Feb
    return `${ty}-${String(tm).padStart(2, "0")}-${String(td).padStart(2, "0")}`;
  }
  if (rule.type === "yearly") {
    for (const ty of [y, y + 1]) {
      const td = Math.min(rule.day, daysInMonth(ty, rule.month));
      const date = `${ty}-${String(rule.month).padStart(2, "0")}-${String(td).padStart(2, "0")}`;
      if (date >= appliedOn) return date;
    }
  }
  return null;
}

const period = ({ amount, unit }) => `${amount} ${amount === 1 ? unit.slice(0, -1) : unit}`;

/** "10 years after the application", "Every 31 March", ... */
export function describeRule(rule) {
  if (!rule) return "Same as the service";
  if (rule.type === "none") return "No expiry";
  if (rule.type === "manual") {
    return rule.suggest ? `Staff enter the date (usually ${period(rule.suggest)})` : "Staff enter the date";
  }
  if (rule.type === "after") return `${period(rule)} after the application`;
  if (rule.type === "yearly") return `Next ${rule.day} ${MONTHS[rule.month - 1]}`;
  return "";
}

/** Load the rule for a service + optional subcategory. */
export async function loadRule(client, categoryId, subcategoryId) {
  if (!categoryId) return { type: "none" };
  const { rows } = await client.query(
    `SELECT s.expiry_rule, s.has_expiry, sub.expiry_rule AS sub_rule
       FROM services s
       LEFT JOIN subcategories sub ON sub.id = $2 AND sub.service_id = s.id
      WHERE s.id = $1`,
    [parseInt(categoryId, 10), subcategoryId ? parseInt(subcategoryId, 10) : null]
  );
  if (!rows.length) return { type: "none" };
  return effectiveRule(rows[0], rows[0].sub_rule);
}

/**
 * The expiry date to save for an entry.
 * Auto rules are computed from the application date (the staff's date is ignored),
 * a manual rule needs the date the staff typed, "none" saves nothing.
 */
export async function resolveEntryExpiry(client, { categoryId, subcategoryId, given, appliedOn = todayIST(), requireManual = true }) {
  const rule = await loadRule(client, categoryId, subcategoryId);
  if (isAuto(rule)) return { rule, date: computeExpiry(rule, appliedOn) };
  if (rule.type === "manual") {
    const ok = typeof given === "string" && /^\d{4}-\d{2}-\d{2}/.test(given) && !isNaN(Date.parse(given));
    if (!ok && requireManual) throw new Error("expiryDate required for this service");
    return { rule, date: ok ? given.slice(0, 10) : null };
  }
  return { rule, date: null };
}

/** Keep services.has_expiry (read by older screens) true when the service or any subcategory expires. */
export async function syncHasExpiry(client, serviceId) {
  await client.query(
    `UPDATE services s
        SET has_expiry = (
              COALESCE(s.expiry_rule->>'type', CASE WHEN s.has_expiry THEN 'manual' ELSE 'none' END) <> 'none'
              OR EXISTS (SELECT 1 FROM subcategories sub
                          WHERE sub.service_id = s.id AND sub.expiry_rule IS NOT NULL
                            AND sub.expiry_rule->>'type' <> 'none'))
      WHERE s.id = $1`,
    [serviceId]
  );
}
