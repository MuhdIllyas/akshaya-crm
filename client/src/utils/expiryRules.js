// Mirror of server/utils/expiryRules.js for showing dates in forms.
// The server works the date out again when an entry is saved; that one is kept.
import { addDays } from "./dates";

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The rule on a service ({ expiry_rule, has_expiry }), falling back to the old yes/no switch. */
export function serviceRule(service) {
  if (service?.expiry_rule?.type) return service.expiry_rule;
  return { type: service?.has_expiry ? "manual" : "none" };
}

/** Subcategory rule if it has its own, else the service's. */
export function effectiveRule(service, subcategory) {
  return subcategory?.expiry_rule?.type ? subcategory.expiry_rule : serviceRule(service);
}

export const isAuto = (rule) => rule?.type === "after" || rule?.type === "yearly";
export const ruleHasExpiry = (rule) => !!rule && rule.type !== "none";

export function computeExpiry(rule, appliedOn) {
  if (!rule || !appliedOn) return null;
  const [y, m, d] = appliedOn.split("-").map(Number);
  if (rule.type === "after") {
    if (rule.unit === "days") return addDays(appliedOn, rule.amount);
    const months = rule.unit === "years" ? rule.amount * 12 : rule.amount;
    const total = (m - 1) + months;
    const ty = y + Math.floor(total / 12);
    const tm = (total % 12) + 1;
    const td = Math.min(d, daysInMonth(ty, tm));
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

/** The date a "staff enter the date" rule suggests, if it has a suggested period. */
export const suggestedExpiry = (rule, appliedOn) =>
  rule?.type === "manual" && rule.suggest ? computeExpiry({ type: "after", ...rule.suggest }, appliedOn) : null;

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
