/* The sums behind closing a day (pages/accounts/CloseDay.jsx, the phone screen).
   They are the same sums the desktop close makes in
   pages/reports/components/AccountingSection.jsx (NightlyAccountingChecklist and
   handleCompleteNightlyAccounting). If one changes, change the other.
   Kept free of React so they can be checked on their own. */

const r2 = (n) => Math.round(Number(n) * 100) / 100;
const n0 = (v) => Number(v) || 0;

// The six ticks the close asks for. Keys are what the server stores.
export const CHECKLIST = [
  { key: "incomeEntryVerified", label: "Income entries checked", hint: "Service charges and fees are right" },
  { key: "expenseEntryVerified", label: "Expenses checked", hint: "All of today's expenses are approved" },
  { key: "bankEntryReconciled", label: "Bank matched", hint: "Bank credits match the entries" },
  { key: "dailySummaryCompleted", label: "Daily summary seen", hint: "The day's totals look right" },
  { key: "cashReconciled", label: "Cash counted", hint: "The cash in hand has been counted" },
  { key: "walletBalancesVerified", label: "Wallets checked", hint: "Digital wallet balances are right" },
];
export const emptyChecklist = () => Object.fromEntries(CHECKLIST.map((c) => [c.key, false]));

/** Cash the system expects at close: cash opening + cash in + transfers in − cash out − transfers out.
    `derived` is from GET /api/accounting/daily-summary. null when it isn't loaded. */
export function expectedCash(derived) {
  if (!derived) return null;
  return r2(n0(derived.cashOpening) + n0(derived.cashInflow) + n0(derived.cashTransferIn)
    - n0(derived.cashOutflow) - n0(derived.cashTransferOut));
}

/** calculated − counted: POSITIVE = cash is short, negative = cash is over (as the server stores it). */
export const cashVariance = (expected, counted) => r2(Number(expected) - Number(counted));

export const NOTES = [500, 200, 100, 50, 20, 10];
/** Total of a count by notes: { 500: "3", 100: "12", ... } plus coins / anything else in rupees. */
export function countTotal(pieces = {}, other = "") {
  const notes = NOTES.reduce((s, d) => s + d * Math.max(0, Math.floor(n0(pieces[d]))), 0);
  return r2(notes + Math.max(0, n0(other)));
}

export const validCount = (v) => v !== "" && v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) >= 0;

/** What still stops the close, as plain sentences; empty when it can be saved. */
export function closeProblems({ expected, counted, checklist, booksMismatch, booksReason, negativeWallets, negativeReason }) {
  const problems = [];
  if (expected === null || expected === undefined || !Number.isFinite(Number(expected))) problems.push("The calculated cash hasn't loaded. Go back and refresh.");
  if (!validCount(counted)) problems.push("Enter the cash you counted.");
  if (!CHECKLIST.every((c) => checklist?.[c.key])) problems.push("Tick every item in the checklist.");
  if (booksMismatch && String(booksReason || "").trim().length < 10) problems.push("A wallet balance doesn't match its transactions. Write why you are closing anyway (at least 10 letters).");
  if (negativeWallets?.length && String(negativeReason || "").trim().length < 10) problems.push("A wallet is below zero. Write why (at least 10 letters).");
  return problems;
}

/** The body for POST /api/accounting/nightly-close. opening_balance is the CASH opening. */
export function closePayload({ date, derived, expected, counted, checklist, notes, booksMismatch, booksReason, negativeWallets, negativeReason }) {
  return {
    date,
    opening_balance: n0(derived?.cashOpening),
    closing_balance: r2(expected),
    actual_cash: r2(counted),
    cash_variance: cashVariance(expected, counted),
    checklist: Object.fromEntries(CHECKLIST.map((c) => [c.key, !!checklist[c.key]])),
    notes: String(notes || ""),
    ...(booksMismatch ? { books_override_reason: String(booksReason).trim() } : {}),
    ...(negativeWallets?.length ? { negative_wallets_reason: String(negativeReason).trim() } : {}),
  };
}

/** ₹1,240 · ₹5,799.30 · −₹1,019.70 */
export const inr2 = (v) => {
  const n = r2(v || 0);
  const frac = Number.isInteger(n) ? 0 : 2;
  return `${n < 0 ? "−" : ""}₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: frac, maximumFractionDigits: frac })}`;
};
