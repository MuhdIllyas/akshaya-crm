import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FiArrowLeft, FiCheckCircle, FiAlertTriangle, FiRefreshCw, FiRepeat, FiArrowRight } from "react-icons/fi";
import { todayIST, addDays } from "@/utils/dates";
import { inr2 } from "@/utils/closeDay";
import { transferWallet } from "@/services/walletService";
import {
  r2, MIN_ADJUST, RECON_TOLERANCE, savedByWallet, processWallets, toSettle, suggestTransfers, reconcileRows, shortagePayload, validBalance,
} from "@/utils/walletRecon";

/* /dashboard/supervisor/wallet-count and /dashboard/admin/wallet-count — counting every
   wallet on a phone as part of closing the day: type what each wallet really holds, save,
   then book what is off (a shortage as an expense, an excess as misc income, or a
   correction transfer when one wallet is short and another is over).
   Same APIs and the same sums as Accounts → Accounting → Wallet Recon on the computer
   (pages/reports/components/WalletReconciliation.jsx), so either can be used. */

const API = import.meta.env.VITE_API_URL;
const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` });
const call = async (path, options) => {
  const res = await fetch(`${API}${path}`, { headers: headers(), ...options });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error || `Failed (${res.status})`);
  return body;
};
const istNowTime = () =>
  new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" });

const role = () => (localStorage.getItem("role") === "admin" ? "admin" : "supervisor");
const closePath = () => `/dashboard/${role()}/close-day`;
const longDate = (ymd) =>
  new Date(`${ymd}T00:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
const TYPES = { cash: "Cash", bank: "Bank", digital: "Digital" };

const field = "min-h-[48px] w-full rounded-lg border border-slate-400 bg-white px-3 text-base focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30";
const primary = "inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-navy-700 px-4 text-base font-semibold text-white disabled:opacity-60";
const secondary = "inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full border border-slate-400 px-4 text-sm font-semibold text-navy-800 disabled:opacity-60";

// "Matches" / "Short ₹120" / "Over ₹50" for a difference (actual − system)
const diffText = (v) => (Math.abs(v) < MIN_ADJUST ? "Matches" : v < 0 ? `Short ${inr2(-v)}` : `Over ${inr2(v)}`);
const diffTone = (v) =>
  Math.abs(v) < MIN_ADJUST ? "bg-emerald-100 text-emerald-950" : Math.abs(v) <= RECON_TOLERANCE ? "bg-amber-100 text-amber-950" : "bg-red-100 text-red-950";

/* The sheet that books one difference. `job` is
   { kind: "shortage" | "excess", line } or { kind: "transfer", from, to, amount }. */
const BookSheet = ({ job, date, onClose, onBooked }) => {
  const isTransfer = job.kind === "transfer";
  const line = job.line;
  const start = isTransfer ? job.amount : Math.abs(line.remaining);
  const [amount, setAmount] = useState(String(start));
  const [description, setDescription] = useState(
    isTransfer ? `Reconciliation correction ${date}: ${job.from.name} → ${job.to.name}`
      : job.kind === "shortage" ? `Shortage in ${line.name} – reconciliation ${date}`
        : `Excess in ${line.name} – reconciliation ${date}`
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  const title = isTransfer ? "Move it in the system" : job.kind === "shortage" ? "Book the shortage" : "Book the excess";
  const what = isTransfer
    ? `This moves the amount from ${job.from.name} to ${job.to.name} in the system. No real money moves: it corrects an entry that went to the wrong wallet.`
    : job.kind === "shortage"
      ? `This adds an expense under Shortage, paid from ${line.name}, so the system comes down to what you counted.`
      : `This adds misc income to ${line.name}, so the system comes up to what you counted.`;

  const submit = async (e) => {
    e.preventDefault();
    if (lock.current) return;
    const value = r2(amount);
    if (!(value > 0)) return setError("Enter an amount above zero.");
    if (value > r2(start)) return setError(`That is more than the difference (${inr2(start)}).`);
    if (!description.trim()) return setError("Write a short description.");
    const staffId = Number(localStorage.getItem("id"));
    if (isTransfer && !staffId) return setError("Your session has ended. Log in again.");
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (isTransfer) {
        try {
          await transferWallet({
            from_wallet_id: Number(job.from.id), to_wallet_id: Number(job.to.id), amount: value,
            description: description.trim(), category: "Transfer", staff_id: staffId,
          });
        } catch (err) {
          throw new Error(err.response?.data?.error || err.message || "The transfer failed.");
        }
        await onBooked({ marks: [[job.from, -value], [job.to, value]], text: `${inr2(value)} moved from ${job.from.name} to ${job.to.name} in the system.` });
      } else if (job.kind === "shortage") {
        await call("/api/expense", {
          method: "POST",
          body: JSON.stringify(shortagePayload({
            line, amount: value, description: description.trim(), date,
            remarks: `Wallet reconciliation ${date}: system ${inr2(line.liveBook)}, actual ${inr2(line.actual)}`,
          })),
        });
        await onBooked({ marks: [[line, -value]], text: `${inr2(value)} shortage booked as an expense from ${line.name}.` });
      } else {
        await call("/api/accounting/misc-income", {
          method: "POST",
          body: JSON.stringify({ amount: value, wallet_id: Number(line.id), description: description.trim(), date: `${date}T${istNowTime()}+05:30` }),
        });
        await onBooked({ marks: [[line, value]], text: `${inr2(value)} excess booked as misc income in ${line.name}.` });
      }
    } catch (err) {
      setError(err.message || "Couldn't book it.");
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end bg-slate-900/50" role="dialog" aria-modal="true" aria-label={title}>
      <form onSubmit={submit} className="max-h-[92%] w-full overflow-y-auto rounded-t-3xl bg-white p-4 pb-6">
        <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
        <p className="mt-1 text-sm text-slate-700">{what}</p>

        <label htmlFor="wc-amount" className="mb-1 mt-4 block text-sm font-semibold text-slate-800">Amount (₹)</label>
        <input id="wc-amount" type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setError(""); }}
          className={`${field} text-xl font-semibold`} aria-describedby="wc-amount-hint" />
        <p id="wc-amount-hint" className="mt-1 text-sm text-slate-600">The difference is {inr2(start)}.</p>

        <label htmlFor="wc-desc" className="mb-1 mt-3 block text-sm font-semibold text-slate-800">Description</label>
        <textarea id="wc-desc" rows={2} maxLength={300} value={description} onChange={(e) => { setDescription(e.target.value); setError(""); }} className={`${field} py-2`} />

        {error && <p role="alert" className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-950">{error}</p>}

        <button type="submit" disabled={busy} className={`${primary} mt-4`}>
          {busy ? "Booking…" : isTransfer ? `Move ${validBalance(amount) ? inr2(amount) : ""}` : `Book ${validBalance(amount) ? inr2(amount) : ""}`}
        </button>
        <button type="button" onClick={onClose} disabled={busy} className={`${secondary} mt-2`}>Cancel</button>
      </form>
    </div>
  );
};

const WalletCount = () => {
  const today = todayIST();
  const yesterday = addDays(today, -1);
  const [params, setParams] = useSearchParams();
  const asked = params.get("date");
  const date = asked === yesterday ? yesterday : today;

  const [wallets, setWallets] = useState(null);
  const [saved, setSaved] = useState({});
  const [typed, setTyped] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [done, setDone] = useState(""); // what just went through
  const [warning, setWarning] = useState(""); // booked, but not marked against the count
  const [job, setJob] = useState(null);
  const request = useRef(0);
  const lock = useRef(false);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    setLoadError("");
    try {
      const [books, rows] = await Promise.all([
        call(`/api/accounting/wallet-book-balances?date=${date}`),
        call(`/api/accounting/wallet-reconciliations?date=${date}`),
      ]);
      if (mine !== request.current) return;
      if (!Array.isArray(books)) throw new Error("The wallets didn't load.");
      const s = savedByWallet(rows);
      setWallets(books);
      setSaved(s);
      setTyped(Object.fromEntries(Object.entries(s).map(([id, r]) => [id, String(r.actual)])));
      setSaveError(""); setDone(""); setWarning("");
    } catch (err) {
      if (mine !== request.current) return;
      setWallets(null);
      setLoadError(err.message || "Couldn't load the wallets.");
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [date]);

  useEffect(() => { load(); }, [load]);

  const lines = useMemo(() => processWallets(wallets, saved, typed), [wallets, saved, typed]);
  const unsaved = lines.filter((w) => w.dirty);
  const open = toSettle(lines);
  const suggestions = useMemo(() => suggestTransfers(lines), [lines]);
  const counted = lines.filter((w) => w.actual !== null).length;
  const short = open.filter((w) => w.remaining < 0).reduce((s, w) => s - w.remaining, 0);
  const over = open.filter((w) => w.remaining > 0).reduce((s, w) => s + w.remaining, 0);
  const allDone = lines.length > 0 && counted === lines.length && unsaved.length === 0 && open.length === 0;

  const save = async () => {
    if (lock.current || unsaved.length === 0) return;
    lock.current = true;
    setSaving(true);
    setSaveError(""); setDone("");
    try {
      await call("/api/accounting/wallet-reconcile", { method: "POST", body: JSON.stringify({ date, reconciliations: reconcileRows(lines) }) });
      const n = unsaved.length;
      const [books, rows] = await Promise.all([
        call(`/api/accounting/wallet-book-balances?date=${date}`),
        call(`/api/accounting/wallet-reconciliations?date=${date}`),
      ]);
      const s = savedByWallet(rows);
      if (Array.isArray(books)) setWallets(books);
      setSaved(s);
      setTyped((t) => ({ ...t, ...Object.fromEntries(Object.entries(s).map(([id, r]) => [id, String(r.actual)])) }));
      setDone(`Saved the count for ${n} ${n === 1 ? "wallet" : "wallets"}.`);
    } catch (err) {
      setSaveError(err.message || "Couldn't save the count.");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  };

  // The booking went through. Mark it against each saved count, so it can't be asked for twice.
  const booked = async ({ marks, text }) => {
    const failed = [];
    for (const [line, change] of marks) {
      if (!line.recId) continue; // that wallet wasn't counted
      try {
        const row = await call(`/api/accounting/wallet-reconciliations/${line.recId}/settle`, { method: "PATCH", body: JSON.stringify({ amount: r2(change) }) });
        setSaved((prev) => {
          const cur = prev[line.id];
          if (!cur) return prev;
          const settled = row && row.settled_amount !== undefined ? Number(row.settled_amount) : r2((cur.settled || 0) + change);
          return { ...prev, [line.id]: { ...cur, settled } };
        });
      } catch {
        failed.push(line.name);
      }
    }
    setJob(null);
    setDone(text);
    setWarning(failed.length
      ? `It is booked, but it couldn't be marked against the count for ${failed.join(" and ")}. Don't book it again. Check the wallet's transactions on the computer.`
      : "");
    // System balances moved; the typed counts stay as they are
    try {
      const books = await call(`/api/accounting/wallet-book-balances?date=${date}`);
      if (Array.isArray(books)) setWallets(books);
    } catch { /* the next load shows them */ }
  };

  const shell = "-m-3 min-h-full bg-navy-50 p-4 pb-6 md:m-0 md:rounded-2xl md:max-w-xl";
  const header = (
    <div className="mb-3 flex items-center gap-2">
      <Link to={closePath()} aria-label="Back to closing the day" className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100"><FiArrowLeft className="h-5 w-5" aria-hidden="true" /></Link>
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-semibold text-slate-900">Count the wallets</h1>
        <p className="text-sm text-slate-600">{longDate(date)}</p>
      </div>
    </div>
  );
  const dayPicker = (
    <fieldset className="mb-3">
      <legend className="sr-only">Which day</legend>
      <div className="flex gap-2">
        {[[today, "Today"], [yesterday, "Yesterday"]].map(([d, text]) => (
          <label key={d} className="relative flex-1 cursor-pointer">
            <input type="radio" name="wc-day" checked={date === d} disabled={unsaved.length > 0 && date !== d}
              onChange={() => setParams(d === today ? {} : { date: d }, { replace: true })} className="peer sr-only" />
            <span className="flex min-h-[44px] items-center justify-center rounded-lg border border-slate-400 bg-white text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-disabled:opacity-50 peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2">{text}</span>
          </label>
        ))}
      </div>
      {unsaved.length > 0 && <p className="mt-1 px-1 text-sm text-slate-600">Save the count before changing the day.</p>}
    </fieldset>
  );

  if (loading || loadError || !wallets) {
    return (
      <div className={shell}>
        {header}
        {dayPicker}
        {loading && <p className="text-sm text-slate-600" role="status">Loading the wallets…</p>}
        {loadError && (
          <div role="alert" className="rounded-2xl bg-red-100 p-4 text-red-950">
            <p className="text-[15px] font-semibold">Couldn't load the wallets</p>
            <p className="mt-1 text-sm">{loadError}</p>
            <button type="button" onClick={load} className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-navy-700 px-5 text-sm font-semibold text-white">
              <FiRefreshCw className="h-4 w-4" aria-hidden="true" /> Try again
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={shell}>
      {header}
      {dayPicker}

      <section aria-label="Progress" className="rounded-3xl bg-navy-100 p-4 text-navy-900">
        <p className="text-base font-semibold">{counted} of {lines.length} {lines.length === 1 ? "wallet" : "wallets"} counted</p>
        <p className="mt-1 text-sm text-navy-800">
          {unsaved.length > 0 ? `${unsaved.length} not saved yet.`
            : open.length === 0 ? (counted === 0 ? "Type what each wallet really holds, then save." : "Nothing left to book.")
              : `Still to book: ${[short > 0 && `short ${inr2(short)}`, over > 0 && `over ${inr2(over)}`].filter(Boolean).join(", ")}.`}
        </p>
      </section>

      <div className="mt-3 space-y-2" aria-live="polite">
        {done && <p role="status" className="flex items-start gap-2 rounded-lg bg-emerald-100 px-3 py-2 text-sm font-medium text-emerald-950"><FiCheckCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {done}</p>}
        {warning && <p role="alert" className="flex items-start gap-2 rounded-lg bg-amber-100 px-3 py-2 text-sm font-medium text-amber-950"><FiAlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {warning}</p>}
      </div>

      {lines.length === 0 && <p className="mt-3 rounded-2xl bg-white p-4 text-[15px] text-slate-700 shadow-sm">This centre has no wallets yet.</p>}

      <ul className="mt-3 space-y-3">
        {lines.map((w) => (
          <li key={w.id} className="rounded-2xl bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="break-words text-base font-semibold text-slate-900">{w.name}</p>
                <p className="text-sm text-slate-600">{TYPES[w.type] || "Wallet"} · system says {inr2(w.book)}</p>
              </div>
              {w.variance !== null && <span className={`shrink-0 rounded-lg px-2 py-1 text-sm font-semibold ${diffTone(w.variance)}`}>{diffText(w.variance)}</span>}
            </div>

            <label htmlFor={`wc-${w.id}`} className="mb-1 mt-3 block text-sm font-semibold text-slate-800">What it really holds (₹)</label>
            <input id={`wc-${w.id}`} type="number" step="0.01" inputMode="decimal" value={typed[w.id] ?? ""}
              onChange={(e) => { setTyped((t) => ({ ...t, [w.id]: e.target.value })); setDone(""); setSaveError(""); }}
              className={`${field} text-lg font-semibold`} />
            {w.dirty && <p className="mt-1 text-sm text-slate-600">{w.saved ? "Changed. Not saved yet." : "Not saved yet."}</p>}

            {w.remaining !== null && !w.settled && (
              <div className="mt-3 border-t border-slate-200 pt-3">
                <p className="text-sm text-slate-700">Still to book: <b>{w.remaining < 0 ? `short ${inr2(-w.remaining)}` : `over ${inr2(w.remaining)}`}</b></p>
                <button type="button" onClick={() => { setDone(""); setJob({ kind: w.remaining < 0 ? "shortage" : "excess", line: w }); }} className={`${secondary} mt-2`}>
                  {w.remaining < 0 ? "Book the shortage" : "Book the excess"}
                </button>
              </div>
            )}
            {w.settled && Math.abs(w.variance) >= MIN_ADJUST && (
              <p className="mt-3 flex items-center gap-2 border-t border-slate-200 pt-3 text-sm font-medium text-emerald-900"><FiCheckCircle className="h-4 w-4 shrink-0" aria-hidden="true" /> The difference is booked</p>
            )}
          </li>
        ))}
      </ul>

      {suggestions.length > 0 && (
        <section aria-labelledby="wc-fix" className="mt-4 rounded-2xl bg-white p-4 shadow-sm">
          <h2 id="wc-fix" className="flex items-center gap-2 text-base font-semibold text-slate-900"><FiRepeat className="h-5 w-5 shrink-0 text-navy-700" aria-hidden="true" /> Entered in the wrong wallet?</h2>
          <p className="mt-1 text-sm text-slate-700">One wallet is short and another is over. If an entry went to the wrong wallet, move it in the system instead of booking a shortage and an excess.</p>
          <ul className="mt-2 space-y-2">
            {suggestions.map((s) => (
              <li key={`${s.from.id}-${s.to.id}`}>
                <button type="button" onClick={() => { setDone(""); setJob({ kind: "transfer", ...s }); }}
                  className="flex min-h-[52px] w-full items-center gap-2 rounded-xl border border-slate-400 px-3 py-2 text-left text-[15px] text-slate-900">
                  <span className="min-w-0 flex-1 break-words">Move <b>{inr2(s.amount)}</b> from {s.from.name} <FiArrowRight className="inline h-4 w-4" aria-label="to" /> {s.to.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {saveError && <p role="alert" className="mt-4 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-950">{saveError}</p>}

      {unsaved.length > 0 && (
        <button type="button" onClick={save} disabled={saving} className={`${primary} mt-4`}>
          {saving ? "Saving…" : `Save the count (${unsaved.length})`}
        </button>
      )}
      {allDone && (
        <p className="mt-4 flex items-center gap-2 rounded-lg bg-emerald-100 px-3 py-2 text-[15px] font-semibold text-emerald-950"><FiCheckCircle className="h-5 w-5 shrink-0" aria-hidden="true" /> Every wallet is counted and nothing is left to book</p>
      )}
      <Link to={closePath()} className={`${unsaved.length > 0 ? secondary : primary} mt-2`}>Back to closing the day</Link>

      {job && <BookSheet key={`${job.kind}-${job.line?.id || `${job.from.id}-${job.to.id}`}`} job={job} date={date} onClose={() => setJob(null)} onBooked={booked} />}
    </div>
  );
};

export default WalletCount;
