/* Shared by the admin and superadmin phone homes: the period chips, a one-line
   reading of a day's closing row (from /api/accounting/closing-status or
   /nightly-close/all) and small formatters. */

import { useEffect, useState } from "react";

export const PERIODS = [["today", "Today"], ["week", "This week"], ["month", "This month"]];

/** { start, end } as India dates "YYYY-MM-DD". Week starts on Monday, as on the desktop dashboards. */
export function periodRange(period, now = new Date()) {
  const today = now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [y, m, d] = today.split("-").map(Number);
  const ymd = (dt) => dt.toISOString().split("T")[0]; // built with Date.UTC, so no timezone drift
  let start = new Date(Date.UTC(y, m - 1, d));
  if (period === "week") {
    const dow = start.getUTCDay();
    start = new Date(Date.UTC(y, m - 1, d - (dow === 0 ? 6 : dow - 1)));
  } else if (period === "month") {
    start = new Date(Date.UTC(y, m - 1, 1));
  }
  return { start: ymd(start), end: today };
}

/** A date from the server as an India day "YYYY-MM-DD": the API may send midnight in India as 18:30 UTC the day before. */
export const indiaDay = (v) => {
  if (!v) return "";
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : new Date(v).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};

export const rupees = (n) => {
  const v = Math.round(Number(n) || 0);
  return `${v < 0 ? "−" : ""}₹${Math.abs(v).toLocaleString("en-IN")}`; // a loss reads −₹6,600, not ₹-6,600
};
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const shortDate = (ymd) =>
  new Date(`${String(ymd).slice(0, 10)}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

const num = (v) => Number(v) || 0;

/** A closing row in one line. tone: "bad" needs action, "warn" worth a look, "ok" fine.
    cash_variance is calculated − counted, so a POSITIVE value means cash was short. */
export function closingSummary(row) {
  if (!row || row.status === "not_closed") return { kind: "not_closed", tone: "bad", label: "Not closed", detail: "No closing was submitted" };
  if (row.status === "incomplete") return { kind: "incomplete", tone: "warn", label: "Half done", detail: `Cash counted (${rupees(row.actual_cash)}), closing not completed` };
  const cash = num(row.cash_variance);
  if (cash !== 0) {
    return { kind: "variance", tone: "bad", label: cash > 0 ? `Short ${rupees(cash)}` : `Over ${rupees(-cash)}`, detail: `Counted ${rupees(row.actual_cash)} against ${rupees(row.closing_balance)}, not booked` };
  }
  const openShort = num(row.open_short), openExcess = num(row.open_excess);
  if (openShort > 0 || openExcess > 0) {
    const open = [openShort ? `${rupees(openShort)} short` : null, openExcess ? `${rupees(openExcess)} excess` : null].filter(Boolean).join(", ");
    return { kind: "unsettled", tone: "warn", label: "Difference open", detail: `Wallet count: ${open}, not booked` };
  }
  const booked = num(row.short_booked) + num(row.excess_booked);
  if (booked > 0) return { kind: "adjusted", tone: "warn", label: "Closed, adjusted", detail: `Matched after booking ${rupees(booked)}` };
  return { kind: "clean", tone: "ok", label: "Closed", detail: "Cash matched" };
}

export const getJson = async (path) => {
  const res = await fetch(`${import.meta.env.VITE_API_URL}${path}`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
};

const PHONE = "(max-width: 767px)";
/** True below 768 px (the phone layouts). */
export function useIsPhone() {
  const [isPhone, setIsPhone] = useState(() => !!window.matchMedia && window.matchMedia(PHONE).matches);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia(PHONE);
    const onChange = (e) => setIsPhone(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isPhone;
}
