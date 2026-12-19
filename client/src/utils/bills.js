// Bills & Renewals: what the entry forms and pages need to know about a service that is a bill.
// nextPeriod mirrors server/utils/bills.js; the server works the date out again when an entry is saved.

import { computeExpiry, MONTHS } from "./expiryRules";
import { addDays } from "./dates";

export const isBillService = (service) => service?.service_kind === "bill" && !!service.bill_settings;

/**
 * The service as it is for one type (sub-category): the type's own website and bill details, else
 * the service's. billType = the type's id when its bill details are its own: its bills are kept
 * apart from the service's other bills.
 */
export function serviceForType(service, sub) {
  if (!service) return service;
  const own = isBillService(service) && !!sub?.bill_settings;
  return {
    ...service,
    name: own ? sub.name : service.name,
    website: sub?.website || service.website,
    bill_settings: own ? sub.bill_settings : service.bill_settings,
    billType: own ? sub.id : null,
  };
}

/** "Welfare Payments, Motor Welfare": the type only where it has its own bills. */
export const billService = (bill) => [bill.service_name, bill.type_name].filter(Boolean).join(", ");

/** What an entry's date is called: a bill comes back, a document expires. */
export const dateLabel = (service) =>
  !isBillService(service) ? "Expiry date" : service.bill_settings.due.type === "after_bill" ? "Next bill" : "Paid until";

export const digits10 = (v) => String(v || "").replace(/\D/g, "").slice(-10);

/** "Consumer number" in the middle of a sentence. KSEB stays KSEB. */
export const lowerFirst = (s) => String(s || "").replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());

/** ["a", "b", "c"] -> "a, b and c" */
export const inWords = (list, word) =>
  list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} ${word} ${list[list.length - 1]}`;

const plusMonths = (ymd, n) => computeExpiry({ type: "after", amount: n, unit: "months" }, ymd);
const lastDay = (ymd) => {
  const [y, m] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
// 30 Jun + 3 months = 30 Sep, and + 3 again = 31 Dec
const periodEnd = (ymd, n) => {
  const next = plusMonths(ymd, n);
  return Number(ymd.slice(8)) === lastDay(ymd) ? `${next.slice(0, 8)}${lastDay(next)}` : next;
};

/**
 * { date, from } of the next period. from = the old end date, when the customer pays before it.
 * null for a bill that has to be looked up (KSEB): the server works out when to look.
 */
export function nextPeriod(due, { today, months, paidUntil }) {
  if (due.type === "after_bill") return null;
  const from = paidUntil && paidUntil >= today ? paidUntil : null;
  if (due.type === "yearly") {
    return { date: computeExpiry({ type: "yearly", month: due.month, day: due.day }, from ? addDays(from, 1) : today), from };
  }
  const n = Number(months) || due.choices[0];
  return { date: from ? periodEnd(from, n) : plusMonths(today, n), from };
}

export const monthsText = (n) =>
  n % 12 === 0 ? `${n / 12} year${n === 12 ? "" : "s"}` : `${n} month${n === 1 ? "" : "s"}`;

/** "1 Year Payment" already says the period: taken from the type's expiry rule. */
export function typePeriod(sub) {
  const r = sub?.expiry_rule;
  if (r?.type !== "after") return null;
  return r.unit === "years" ? r.amount * 12 : r.unit === "months" ? r.amount : null;
}

const show = (options) => (ymd) =>
  ymd ? new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-IN", { ...options, timeZone: "UTC" }) : "";
export const longDate = show({ day: "numeric", month: "short", year: "numeric" });
export const shortDate = show({ day: "numeric", month: "short" });

/** "2 months after the bill date", "Every 31 March", "3 months, 6 months or 1 year" */
export function describeDue(due) {
  if (!due) return "";
  if (due.type === "after_bill") return `${monthsText(due.months)} after the bill date`;
  if (due.type === "yearly") return `Every ${due.day} ${MONTHS[due.month - 1]}`;
  return inWords(due.choices.map(monthsText), "or");
}

/** The websites an amount can be fetched from inside Sahayi (server/utils/billSites.js). */
export const SITES = {
  kseb: "KSEB",
  knrk: "KNRK",
  motor: "Motor Welfare",
};

/** The details that identify the bill: not a mobile, nor a date of birth. */
export const identifying = (fields) => (fields || []).filter((f) => !f.type);

/** A detail as people write it: a date as 05/11/1980, as the websites ask for it. */
export const detailText = (f, details) => {
  const v = details?.[f.key] || "";
  return f.type === "date" ? v.split("-").reverse().join("/") : v;
};

/** The details that tell two bills apart: "1160000000101", "Ward 4 · 12/3" */
export const billNumber = (fields, details) =>
  identifying(fields).map((f) => details?.[f.key]).filter(Boolean).join(" · ");

/* ---------- the bill part of an entry form ----------
   value: { billType, choice: null | "new" | "skip" | account id, details, own, label, months, nextDue, remindOk }
   own: { key: true } for a registered mobile that is not the customer's phone on the entry */

/** The details to save: a registered mobile is the customer's own phone unless staff typed another. */
export const billDetails = (service, value, phone) => ({
  ...value.details,
  ...Object.fromEntries(service.bill_settings.fields
    .filter((f) => f.type === "phone" && !value.own?.[f.key]).map((f) => [f.key, digits10(phone)])),
});

/** A value filled in for another type's details doesn't count. */
export const sameBillType = (service, value) => (value?.billType ?? null) === (service.billType ?? null);

/** Why the entry can't be saved yet, or "". */
export function billProblem(service, value) {
  if (!isBillService(service)) return "";
  if (!value?.choice || !sameBillType(service, value)) return `Choose which ${service.name} this is`;
  if (value.choice === "skip") return "";
  const bad = service.bill_settings.fields.find((f) =>
    f.type === "phone" && value.own?.[f.key] && value.details?.[f.key]?.trim() && digits10(value.details[f.key]).length !== 10);
  return bad ? `${bad.label}: enter the 10-digit number` : "";
}

/** Is this line saved as a bill, so that the bill gives the next date? */
export const followsBill = (service, value) => isBillService(service) && value?.choice !== "skip";

/** What to send with the entry. null = not saved as a bill. */
export function billPayload(service, value, phone) {
  if (!isBillService(service) || !value?.choice || value.choice === "skip" || !sameBillType(service, value)) return null;
  return {
    accountId: value.choice === "new" ? null : value.choice,
    details: billDetails(service, value, phone),
    label: value.label || "",
    months: value.months ? Number(value.months) : null,
    nextDue: value.nextDue || null,
    remindOk: !!value.remindOk,
  };
}

// The languages a reminder can be sent in; the first is offered first
export const LANGUAGES = [["ml", "Malayalam"], ["en", "English"]];
export const languageName = (lang) => LANGUAGES.find(([k]) => k === lang)?.[1] || "";
