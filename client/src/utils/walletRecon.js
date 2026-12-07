/* The sums behind counting the wallets on a phone (pages/accounts/WalletCount.jsx).
   They are the same sums the computer page makes in
   pages/reports/components/WalletReconciliation.jsx. If one changes, change the other.
   Kept free of React so they can be checked on their own.

   Signs: a difference is actual − system. NEGATIVE = short, positive = over. */

export const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;

export const RECON_TOLERANCE = 10; // within ±₹10 counts as matched
export const MIN_ADJUST = 1; // a difference of ₹1 or more can be booked
export const SHORTAGE_CATEGORY = { id: 16, name: "Shortage" }; // as in AdminExpenseEntry

/** A typed balance that can be saved: a number, not empty. */
export const validBalance = (v) => v !== "" && v !== null && v !== undefined && Number.isFinite(Number(v));

/** Saved counts from GET /api/accounting/wallet-reconciliations, keyed by wallet id. */
export function savedByWallet(rows) {
  const out = {};
  (Array.isArray(rows) ? rows : []).forEach((r) => {
    out[String(r.wallet_id)] = {
      recId: r.id ?? null,
      actual: Number(r.actual_balance),
      book: r.book_balance !== undefined && r.book_balance !== null ? Number(r.book_balance) : null,
      settled: Number(r.settled_amount || 0), // booked against this count so far (signed)
    };
  });
  return out;
}

/** One line per wallet.
    wallets: [{ id, name, wallet_type, book_balance }] (the system balances for the day)
    saved:   from savedByWallet
    typed:   { walletId: "1234" } what is in the boxes now */
export function processWallets(wallets, saved = {}, typed = {}) {
  return (wallets || []).map((w) => {
    const id = String(w.id);
    const s = saved[id];
    const entry = typed[id];
    const actual = validBalance(entry) ? Number(entry) : null;
    const liveBook = r2(w.book_balance);
    const dirty = actual !== null && (!s || r2(s.actual) !== r2(actual));
    const savedBook = s && s.book !== null ? r2(s.book) : null;
    // What the count is compared with: the balance when it was saved; when a saved wallet is
    // counted again, that balance plus what was already booked for it, so the same
    // difference isn't asked for twice.
    const book = savedBook === null ? liveBook : dirty ? r2(savedBook + (s.settled || 0)) : savedBook;
    const variance = actual === null ? null : r2(actual - book);
    // Still to book = the saved difference − what was booked for this count
    const remaining = s && !dirty && savedBook !== null ? r2(s.actual - savedBook - (s.settled || 0)) : null;
    const settled = remaining !== null && Math.abs(remaining) < MIN_ADJUST;
    const status = actual === null ? "uncounted" : Math.abs(variance) <= RECON_TOLERANCE ? "matched" : "off";
    return {
      id, name: w.name, type: w.wallet_type || w.type || "unknown",
      actual, liveBook, book, variance, saved: !!s, recId: s?.recId ?? null, dirty, remaining, settled, status,
    };
  });
}

/** Wallets with a saved difference that still has to be booked. */
export const toSettle = (lines) => lines.filter((w) => w.remaining !== null && !w.settled);

/** Short in one wallet and over in another usually means an entry went to the wrong wallet.
    The fix in the system is to move the amount FROM the short wallet TO the one that is over. */
export function suggestTransfers(lines) {
  const open = toSettle(lines);
  const shorts = open.filter((w) => w.remaining < 0).map((w) => ({ w, left: -w.remaining })).sort((a, b) => b.left - a.left);
  const overs = open.filter((w) => w.remaining > 0).map((w) => ({ w, left: w.remaining })).sort((a, b) => b.left - a.left);
  const out = [];
  shorts.forEach((s) => {
    overs.forEach((e) => {
      const amount = r2(Math.min(s.left, e.left));
      if (amount >= MIN_ADJUST) {
        out.push({ from: s.w, to: e.w, amount });
        s.left = r2(s.left - amount);
        e.left = r2(e.left - amount);
      }
    });
  });
  return out;
}

/** The rows for POST /api/accounting/wallet-reconcile: only new or changed counts.
    Saving an unchanged wallet again would make a new row with nothing booked against it. */
export const reconcileRows = (lines) =>
  lines.filter((w) => w.dirty).map((w) => ({ wallet_id: Number(w.id), book_balance: w.book, actual_balance: w.actual, variance: w.variance }));

/** The body for POST /api/expense that books a shortage (no approval, as on the computer). */
export const shortagePayload = ({ line, amount, description, date, remarks }) => ({
  category_id: SHORTAGE_CATEGORY.id,
  category: SHORTAGE_CATEGORY.name,
  amount,
  description,
  payment_method: line.type === "cash" ? "cash" : "online",
  wallet_id: Number(line.id),
  team_id: null,
  expense_date: date,
  receipt_number: "",
  remarks,
  is_recurring: false,
  recurrence_type: "none",
  attachment: "",
  requires_approval: false,
});
