import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { FiArrowLeft, FiCheckCircle, FiAlertTriangle, FiRefreshCw, FiLock } from "react-icons/fi";
import { todayIST, addDays } from "@/utils/dates";
import {
  CHECKLIST, NOTES, emptyChecklist, expectedCash, cashVariance, countTotal, validCount, closeProblems, closePayload, inr2,
} from "@/utils/closeDay";

/* /dashboard/supervisor/close-day and /dashboard/admin/close-day — closing the day on
   a phone, in three steps: check the day, count the cash, confirm. It saves through
   the same POST /api/accounting/nightly-close as the desktop close (Accounts →
   Accounting → Nightly checklist) with the same figures, so either can be used.
   Counting each wallet and booking a shortage or excess is its own screen,
   pages/accounts/WalletCount.jsx, linked from here. */

const API = import.meta.env.VITE_API_URL;
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` });
const getJson = async (path) => {
  const res = await fetch(`${API}${path}`, { headers: headers() });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error || `Failed (${res.status})`);
  return body;
};

const role = () => (localStorage.getItem("role") === "admin" ? "admin" : "supervisor");
const homePath = () => `/dashboard/${role()}`;
const walletsPath = (date) => `/dashboard/${role()}/wallet-count${date === todayIST() ? "" : `?date=${date}`}`;
const accountsPath = () => (role() === "admin" ? "/dashboard/admin/reports?tab=accounting" : "/dashboard/supervisor/accounts");
const longDate = (ymd) =>
  new Date(`${ymd}T00:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" });

const field = "min-h-[48px] w-full rounded-lg border border-slate-400 bg-white px-3 text-base focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30";
const primary = "inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-navy-700 text-base font-semibold text-white disabled:opacity-60";
const secondary = "inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full border border-slate-400 text-sm font-semibold text-navy-800";

const Line = ({ label, value, strong }) => (
  <div className={`flex justify-between gap-3 py-2 text-[15px] ${strong ? "font-semibold text-slate-900" : "text-slate-700"}`}>
    <dt>{label}</dt>
    <dd className="text-right tabular-nums">{value}</dd>
  </div>
);

// "Cash matches" / "Cash is short by ₹120" / "Cash is over by ₹50"
const DiffNote = ({ variance }) => {
  if (variance === 0) {
    return <p className="flex items-center gap-2 rounded-lg bg-emerald-100 px-3 py-2 text-[15px] font-semibold text-emerald-950"><FiCheckCircle className="h-5 w-5 shrink-0" aria-hidden="true" /> Cash matches</p>;
  }
  return (
    <div className="rounded-lg bg-red-100 px-3 py-2 text-red-950">
      <p className="flex items-center gap-2 text-[15px] font-semibold">
        <FiAlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
        {variance > 0 ? `Cash is short by ${inr2(variance)}` : `Cash is over by ${inr2(-variance)}`}
      </p>
      <p className="mt-1 text-sm">Count once more. If it is still off, finish the close, then book it in Count the wallets (a shortage as an expense, an excess as misc income) so the books match the count.</p>
    </div>
  );
};

// Nothing typed into the count by notes yet: leave the total empty, not ₹0 (which would read as all the cash missing)
const notesEmpty = (pieces, other) => String(other ?? "") === "" && NOTES.every((d) => String(pieces?.[d] ?? "") === "");

const CloseDay = () => {
  const today = todayIST();
  const yesterday = addDays(today, -1);
  const [date, setDate] = useState(today);
  const [data, setData] = useState(null); // { date, derived, saved, books }
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState(1); // 1 check, 2 count, 3 confirm, 4 done, 0 already closed
  const [counted, setCounted] = useState("");
  const [byNotes, setByNotes] = useState(false);
  const [pieces, setPieces] = useState({});
  const [other, setOther] = useState("");
  const [checklist, setChecklist] = useState(emptyChecklist);
  const [notes, setNotes] = useState("");
  const [booksReason, setBooksReason] = useState("");
  const [negativeReason, setNegativeReason] = useState("");
  const [problems, setProblems] = useState([]);
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedClose, setSavedClose] = useState(null);
  const request = useRef(0);
  const lock = useRef(false);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    setLoadError("");
    try {
      const isToday = date === todayIST();
      const [summary, saved, books] = await Promise.all([
        getJson(`/api/accounting/daily-summary?date=${date}`),
        getJson(`/api/accounting/nightly-close?date=${date}`),
        // compares against the live balances, so it only means something for today
        isToday ? getJson(`/api/accounting/books-check`) : Promise.resolve(null),
      ]);
      if (mine !== request.current) return;
      if (summary?.date !== date || !summary?.derived) throw new Error("The day's figures didn't load.");
      setData({ date, derived: summary.derived, saved: saved || null, books });
      // A finished close (it has a checklist) opens on its summary; a half-done one keeps its count
      const done = !!saved?.checklist;
      setStep(done ? 0 : 1);
      setCounted(saved?.actual_cash != null ? String(Number(saved.actual_cash)) : "");
      setChecklist(done ? { ...emptyChecklist(), ...saved.checklist } : emptyChecklist());
      setNotes(done ? saved.notes || "" : "");
      setByNotes(false); setPieces({}); setOther("");
      setBooksReason(""); setNegativeReason(""); setProblems([]); setSaveError("");
    } catch (err) {
      if (mine !== request.current) return;
      setData(null);
      setLoadError(err.message || "Couldn't load the day.");
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [date]);

  useEffect(() => { load(); }, [load]);

  const isToday = date === today;
  const derived = data?.derived;
  const closedAlready = !!data?.saved?.checklist;
  // As on the desktop: once a day is closed, its saved calculated cash is the figure shown
  const expected = useMemo(
    () => (closedAlready && data.saved.closing_balance != null ? Number(data.saved.closing_balance) : expectedCash(derived)),
    [closedAlready, data, derived]
  );
  const books = data?.books;
  const booksMismatch = isToday && !!books && !books.ok;
  const negativeWallets = isToday && Array.isArray(books?.negativeWallets) ? books.negativeWallets : [];
  const cashWallets = isToday ? (books?.wallets || []).filter((w) => w.wallet_type === "cash") : [];
  const variance = validCount(counted) && expected !== null ? cashVariance(expected, counted) : null;

  const setPiece = (d) => (e) => {
    const next = { ...pieces, [d]: e.target.value };
    setPieces(next);
    setCounted(notesEmpty(next, other) ? "" : String(countTotal(next, other)));
  };
  const setOtherAmount = (e) => { setOther(e.target.value); setCounted(notesEmpty(pieces, e.target.value) ? "" : String(countTotal(pieces, e.target.value))); };

  const close = async () => {
    if (lock.current) return;
    const args = { date, derived, expected, counted, checklist, notes, booksMismatch, booksReason, negativeWallets, negativeReason };
    const found = closeProblems(args);
    setProblems(found);
    setSaveError("");
    if (found.length) return;
    lock.current = true;
    setSaving(true);
    try {
      const payload = closePayload(args);
      const res = await fetch(`${API}/api/accounting/nightly-close`, {
        method: "POST", headers: { ...headers(), "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 409 && isToday) {
        // The books changed since this screen loaded (the server checks them again on save).
        // Read them again so the box to write the reason in appears.
        const books = await getJson(`/api/accounting/books-check`).catch(() => null);
        if (books) setData((d) => (d && d.date === date ? { ...d, books } : d));
      }
      if (!res.ok) throw new Error(body.error || "Failed to close the day");
      setSavedClose(payload);
      setStep(4);
    } catch (err) {
      setSaveError(err.message);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  };

  // Each step starts at its top (the page scrolls inside the dashboard, not the window)
  const top = useRef(null);
  useEffect(() => { top.current?.scrollIntoView({ block: "start" }); }, [step]);

  const shell = "-m-3 min-h-full bg-navy-50 p-4 pb-6 md:m-0 md:rounded-2xl md:max-w-xl";
  const header = (
    <div ref={top} className="scroll-mt-4 mb-3 flex items-center gap-2">
      {step > 1 && step < 4
        ? <button type="button" onClick={() => { setStep(step - 1); setProblems([]); setSaveError(""); }} aria-label="Back" className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100"><FiArrowLeft className="h-5 w-5" aria-hidden="true" /></button>
        : <Link to={homePath()} aria-label="Back to home" className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100"><FiArrowLeft className="h-5 w-5" aria-hidden="true" /></Link>}
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-semibold text-slate-900">Close the day</h1>
        <p className="text-sm text-slate-600">{longDate(date)}{step >= 1 && step <= 3 ? ` · Step ${step} of 3` : ""}</p>
      </div>
    </div>
  );

  const dayPicker = (
    <fieldset className="mb-3">
      <legend className="sr-only">Which day</legend>
      <div className="flex gap-2">
        {[[today, "Today"], [yesterday, "Yesterday"]].map(([d, text]) => (
          <label key={d} className="flex-1 cursor-pointer">
            <input type="radio" name="cd-day" checked={date === d} onChange={() => setDate(d)} className="peer sr-only" />
            <span className="flex min-h-[44px] items-center justify-center rounded-lg border border-slate-400 bg-white text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2">{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );

  if (loading || loadError) {
    return (
      <div className={shell}>
        {header}
        {dayPicker}
        {loading && <p className="text-sm text-slate-600" role="status">Loading the day…</p>}
        {loadError && (
          <div role="alert" className="rounded-2xl bg-red-100 p-4 text-red-950">
            <p className="text-[15px] font-semibold">Couldn't load the day</p>
            <p className="mt-1 text-sm">{loadError}</p>
            <button type="button" onClick={load} className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-navy-700 px-5 text-sm font-semibold text-white">
              <FiRefreshCw className="h-4 w-4" aria-hidden="true" /> Try again
            </button>
          </div>
        )}
      </div>
    );
  }

  // ---------- done ----------
  if (step === 4) {
    return (
      <div className={shell}>
        {header}
        <div role="status" className="rounded-2xl bg-white p-5 text-center shadow-sm">
          <FiCheckCircle className="mx-auto h-10 w-10 text-emerald-700" aria-hidden="true" />
          <p className="mt-2 text-lg font-semibold text-slate-900">{longDate(date)} is closed</p>
          <p className="mt-1 text-[15px] text-slate-700">
            Counted {inr2(savedClose.actual_cash)} against {inr2(savedClose.closing_balance)}.{" "}
            {savedClose.cash_variance === 0 ? "Cash matched." : savedClose.cash_variance > 0 ? `Short by ${inr2(savedClose.cash_variance)}.` : `Over by ${inr2(-savedClose.cash_variance)}.`}
          </p>
        </div>
        {savedClose.cash_variance !== 0 && (
          <p className="mt-3 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">The difference is saved with the close. Count the wallets and book it so tomorrow starts right.</p>
        )}
        <Link to={walletsPath(date)} className={`${savedClose.cash_variance !== 0 ? primary : secondary} mt-4`}>Count the wallets</Link>
        <Link to={homePath()} className={`${savedClose.cash_variance !== 0 ? secondary : primary} mt-2`}>Back to home</Link>
        <Link to={accountsPath()} className={`${secondary} mt-2`}>Open Accounts</Link>
      </div>
    );
  }

  // ---------- already closed ----------
  if (step === 0) {
    const s = data.saved;
    const v = Number(s.cash_variance) || 0;
    return (
      <div className={shell}>
        {header}
        {dayPicker}
        <section className="rounded-3xl bg-navy-100 p-4 text-navy-900">
          <p className="flex items-center gap-2 text-base font-semibold"><FiLock className="h-5 w-5" aria-hidden="true" /> This day is already closed</p>
          <dl className="mt-2 divide-y divide-navy-200">
            <Line label="Calculated cash" value={inr2(s.closing_balance)} />
            <Line label="Counted" value={inr2(s.actual_cash)} />
            <Line strong label={v === 0 ? "Difference" : v > 0 ? "Short" : "Over"} value={inr2(Math.abs(v))} />
          </dl>
          {s.notes && <p className="mt-2 whitespace-pre-line text-sm text-navy-800">Notes: {s.notes}</p>}
        </section>
        <Link to={homePath()} className={`${primary} mt-4`}>Back to home</Link>
        <Link to={walletsPath(date)} className={`${secondary} mt-2`}>Count the wallets</Link>
        <button type="button" onClick={() => setStep(2)} className={`${secondary} mt-2`}>Count again and change this close</button>
      </div>
    );
  }

  // ---------- step 1: check the day ----------
  if (step === 1) {
    return (
      <div className={shell}>
        {header}
        {dayPicker}
        <section aria-label="Cash for the day" className="rounded-2xl bg-white px-4 py-2 shadow-sm">
          <dl className="divide-y divide-slate-200">
            <Line label="Cash at the start" value={inr2(derived.cashOpening)} />
            <Line label="Cash received" value={`+ ${inr2(derived.cashInflow)}`} />
            <Line label="Cash paid out" value={`− ${inr2(derived.cashOutflow)}`} />
            {(Number(derived.cashTransferIn) > 0 || Number(derived.cashTransferOut) > 0) && (
              <Line label="Transfers in / out" value={`+ ${inr2(derived.cashTransferIn)} / − ${inr2(derived.cashTransferOut)}`} />
            )}
            <Line strong label="Cash there should be" value={inr2(expected)} />
          </dl>
        </section>

        {isToday && books && (
          <section aria-label="Books check" className={`mt-3 rounded-2xl p-4 ${books.ok ? "bg-emerald-100 text-emerald-950" : "bg-red-100 text-red-950"}`}>
            <p className="flex items-center gap-2 text-[15px] font-semibold">
              {books.ok ? <FiCheckCircle className="h-5 w-5 shrink-0" aria-hidden="true" /> : <FiAlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />}
              {books.ok ? "Every wallet matches its transactions" : "A wallet balance doesn't match its transactions"}
            </p>
            {!books.ok && (
              <>
                <ul className="mt-2 space-y-1 text-sm">
                  {books.mismatches.map((m) => (
                    <li key={m.id}><b>{m.name}</b>: balance {inr2(m.balance)}, transactions say {inr2(m.expected)} (difference {m.diff > 0 ? "+" : ""}{inr2(m.diff)})</li>
                  ))}
                </ul>
                <p className="mt-2 text-sm">Fix this on the computer before closing if you can. Otherwise you will be asked to write why.</p>
              </>
            )}
          </section>
        )}
        {negativeWallets.length > 0 && (
          <section role="alert" className="mt-3 rounded-2xl bg-red-100 p-4 text-red-950">
            <p className="flex items-center gap-2 text-[15px] font-semibold"><FiAlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" /> Below zero</p>
            <p className="mt-1 text-sm">{negativeWallets.map((w) => `${w.name} ${inr2(w.balance)}`).join(", ")}. A transfer or a credit is missing from the books. You will be asked to write why.</p>
          </section>
        )}
        {!isToday && <p className="mt-3 px-1 text-sm text-slate-600">The wallet check only runs for today, because it compares with the balances right now.</p>}

        <section aria-labelledby="cd-wallets" className="mt-3 rounded-2xl bg-white p-4 shadow-sm">
          <h2 id="cd-wallets" className="text-[15px] font-semibold text-slate-900">Count every wallet first</h2>
          <p className="mt-1 text-sm text-slate-700">Check what each wallet really holds against the system, and book any shortage or excess. Then come back and close.</p>
          <Link to={walletsPath(date)} className={`${secondary} mt-3`}>Count the wallets</Link>
        </section>

        <button type="button" onClick={() => setStep(2)} className={`${primary} mt-4`}>Next: count the cash</button>
        <Link to={accountsPath()} className={`${secondary} mt-2`}>Something looks wrong? Open Accounts</Link>
      </div>
    );
  }

  // ---------- step 2: count ----------
  if (step === 2) {
    return (
      <div className={shell}>
        {header}
        {cashWallets.length > 0 && (
          <section aria-label="Cash wallets" className="mb-3 rounded-2xl bg-white px-4 py-2 shadow-sm">
            <p className="pt-1 text-sm font-semibold text-slate-800">Count the cash in {cashWallets.length === 1 ? "this wallet" : "all of these"}</p>
            <dl className="divide-y divide-slate-200">
              {cashWallets.map((w) => <Line key={w.id} label={w.name} value={inr2(w.balance)} />)}
            </dl>
          </section>
        )}

        <label htmlFor="cd-counted" className="mb-1 block text-sm font-semibold text-slate-800">Cash you counted (₹)</label>
        <input id="cd-counted" type="number" min="0" step="1" inputMode="decimal" value={counted} readOnly={byNotes}
          onChange={(e) => setCounted(e.target.value)} aria-describedby="cd-expected"
          className={`${field} text-xl font-semibold ${byNotes ? "bg-slate-100" : ""}`} />
        <p id="cd-expected" className="mt-1 text-sm text-slate-600">The system expects {inr2(expected)}.</p>

        <label className="mt-3 flex min-h-[44px] cursor-pointer items-center gap-3 text-[15px] text-slate-900">
          <input type="checkbox" checked={byNotes} onChange={(e) => { setByNotes(e.target.checked); if (e.target.checked) setCounted(notesEmpty(pieces, other) ? "" : String(countTotal(pieces, other))); }}
            className="h-5 w-5 rounded border-slate-400 text-navy-700 focus:ring-navy-500" />
          Count by notes
        </label>
        {byNotes && (
          <section aria-label="Count by notes" className="mt-1 rounded-2xl bg-white p-4 shadow-sm">
            <div className="grid grid-cols-2 gap-x-4 gap-y-3">
              {NOTES.map((d) => (
                <div key={d}>
                  <label htmlFor={`cd-n-${d}`} className="mb-1 block text-sm font-semibold text-slate-800">₹{d} notes</label>
                  <input id={`cd-n-${d}`} type="number" min="0" step="1" inputMode="numeric" value={pieces[d] ?? ""} onChange={setPiece(d)} className={field} />
                </div>
              ))}
              <div className="col-span-2">
                <label htmlFor="cd-other" className="mb-1 block text-sm font-semibold text-slate-800">Coins and anything else (₹)</label>
                <input id="cd-other" type="number" min="0" step="1" inputMode="decimal" value={other} onChange={setOtherAmount} className={field} />
              </div>
            </div>
          </section>
        )}

        <div className="mt-3" aria-live="polite">{variance !== null && <DiffNote variance={variance} />}</div>

        <button type="button" onClick={() => setStep(3)} disabled={!validCount(counted)} className={`${primary} mt-4`}>Next: confirm</button>
      </div>
    );
  }

  // ---------- step 3: confirm ----------
  return (
    <div className={shell}>
      {header}
      <section className="rounded-2xl bg-white px-4 py-2 shadow-sm">
        <dl className="divide-y divide-slate-200">
          <Line label="Cash there should be" value={inr2(expected)} />
          <Line label="Cash you counted" value={inr2(counted)} />
          <Line strong label={variance === 0 ? "Difference" : variance > 0 ? "Short" : "Over"} value={inr2(Math.abs(variance))} />
        </dl>
      </section>
      {variance !== 0 && <div className="mt-3"><DiffNote variance={variance} /></div>}

      <fieldset className="mt-4">
        <legend className="mb-1 px-1 text-sm font-semibold text-slate-800">Tick each one you have checked</legend>
        <div className="divide-y divide-slate-200 rounded-2xl bg-white px-4 shadow-sm">
          {CHECKLIST.map((c) => (
            <label key={c.key} className="flex min-h-[56px] cursor-pointer items-center gap-3 py-2">
              <input type="checkbox" checked={!!checklist[c.key]} onChange={(e) => { setChecklist((x) => ({ ...x, [c.key]: e.target.checked })); setProblems([]); }}
                className="h-5 w-5 shrink-0 rounded border-slate-400 text-navy-700 focus:ring-navy-500" />
              <span className="min-w-0">
                <span className="block text-[15px] font-medium text-slate-900">{c.label}</span>
                <span className="block text-sm text-slate-600">{c.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {booksMismatch && (
        <div className="mt-4">
          <label htmlFor="cd-books" className="mb-1 block text-sm font-semibold text-slate-800">A wallet doesn't match its transactions. Why are you closing anyway?</label>
          <textarea id="cd-books" rows={2} value={booksReason} onChange={(e) => { setBooksReason(e.target.value); setProblems([]); }} className={`${field} py-2`} />
        </div>
      )}
      {negativeWallets.length > 0 && (
        <div className="mt-4">
          <label htmlFor="cd-neg" className="mb-1 block text-sm font-semibold text-slate-800">Why is {negativeWallets.map((w) => w.name).join(", ")} below zero?</label>
          <textarea id="cd-neg" rows={2} value={negativeReason} onChange={(e) => { setNegativeReason(e.target.value); setProblems([]); }} className={`${field} py-2`} />
        </div>
      )}
      <div className="mt-4">
        <label htmlFor="cd-notes" className="mb-1 block text-sm font-semibold text-slate-800">Notes (optional)</label>
        <textarea id="cd-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} className={`${field} py-2`}
          placeholder={variance !== 0 ? "What you found about the difference" : ""} />
      </div>

      {(problems.length > 0 || saveError) && (
        <div role="alert" className="mt-4 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-950">
          {saveError && <p>{saveError}</p>}
          {problems.length > 0 && <ul className="list-disc space-y-1 pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        </div>
      )}

      <button type="button" onClick={close} disabled={saving} className={`${primary} mt-4`}>
        {saving ? "Closing…" : closedAlready ? "Save the changed close" : `Close ${isToday ? "today" : "this day"}`}
      </button>
    </div>
  );
};

export default CloseDay;
