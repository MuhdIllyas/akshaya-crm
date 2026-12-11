import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "react-toastify";
import { FiSearch, FiX } from "react-icons/fi";
import { getPendingPayments, receiveServicePayment, getWallets } from "@/services/serviceService";
import { LoadError } from "@/components/phone/PhoneParts";
import { rupees, plural } from "@/utils/phoneDash";

/* Pending payments on a phone: who still owes money, and "Collect" to record a payment.
   It saves through the same address as the computer pages (receiveServicePayment), so
   the same rules apply: staff collect on their own entries, supervisors and admins on
   any entry of their centre. Reminders, documents and the cleared history stay on the
   full page. `scope="centre"`: a supervisor looking at the whole centre. */

const METHODS = [
  ["cash", "Cash"], ["upi", "UPI"], ["bank_transfer", "Bank transfer"], ["debit_card", "Debit card"],
  ["credit_card", "Credit card"], ["cheque", "Cheque"], ["other", "Other"],
];

const listOf = (res, key) => {
  const d = res?.data !== undefined && !Array.isArray(res) ? res.data : res; // an axios response or its data
  if (Array.isArray(d)) return d;
  if (Array.isArray(d?.[key])) return d[key];
  if (Array.isArray(d?.data)) return d.data;
  return [];
};
const n = (v) => Number(v) || 0;
const daysSince = (iso) => {
  const then = new Date(iso).getTime();
  return Number.isFinite(then) ? Math.max(0, Math.floor((Date.now() - then) / 86400000)) : null;
};
const errText = (err, fallback) => err?.response?.data?.error || err?.response?.data?.message || fallback;

const field = "min-h-[48px] w-full rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/40";
const labelCls = "mb-1 block text-sm font-semibold text-slate-900";
const chip = "flex min-h-[44px] items-center rounded-full border border-slate-400 bg-white px-4 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2";

const CollectSheet = ({ payment, onClose, onSaved }) => {
  const [amount, setAmount] = useState(String(payment.due));
  const [method, setMethod] = useState("cash");
  const [wallet, setWallet] = useState("");
  const [wallets, setWallets] = useState(null); // null while loading
  const [remarks, setRemarks] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    getWallets()
      .then((res) => {
        if (!alive) return;
        const list = listOf(res, "wallets");
        setWallets(list);
        if (list.length === 1) setWallet(String(list[0].id)); // a single wallet is picked for you
      })
      .catch(() => { if (alive) { setWallets([]); setError("Couldn't load the wallets. Close this and try again."); } });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !saving) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const amt = Number(amount);
  const left = Math.round((payment.due - (amt > 0 ? amt : 0)) * 100) / 100;

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!amount || !(amt > 0)) { setError("Enter the amount received."); return; }
    if (amt > payment.due) { setError(`It cannot be more than the balance of ${rupees(payment.due)}.`); return; }
    if (!wallet) { setError("Choose the wallet the money went into."); return; }
    setSaving(true);
    setError("");
    try {
      await receiveServicePayment(payment.id, { amount: amt, wallet_id: wallet, payment_method: method, remarks: remarks.trim() });
      toast.success(`${rupees(amt)} received from ${payment.name}`);
      onSaved();
    } catch (err) {
      setError(errText(err, "Couldn't record the payment. Please try again."));
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end bg-slate-900/50" onClick={() => !saving && onClose()}>
      <form role="dialog" aria-modal="true" aria-label="Collect payment" onSubmit={save} noValidate onClick={(e) => e.stopPropagation()}
        className="max-h-[92%] w-full overflow-y-auto rounded-t-3xl bg-white p-4 pb-6">
        <div className="mb-3 flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-slate-900">Collect payment</h2>
            <p className="break-words text-sm text-slate-700">{payment.name} · {payment.service}</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-800 hover:bg-slate-100">
            <FiX className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <dl className="mb-4 grid grid-cols-3 gap-2 rounded-2xl bg-navy-50 p-3 text-center">
          {[["Total", payment.total], ["Paid", payment.paid], ["Balance", payment.due]].map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-slate-700">{k}</dt>
              <dd className="text-base font-bold text-slate-900">{rupees(v)}</dd>
            </div>
          ))}
        </dl>

        <div className="mb-1 flex items-end justify-between gap-2">
          <label htmlFor="pc-amount" className="text-sm font-semibold text-slate-900">Amount received (₹)</label>
          <button type="button" onClick={() => { setAmount(String(payment.due)); setError(""); }} className="min-h-[44px] px-1 text-sm font-semibold text-navy-700 underline underline-offset-2">Full balance</button>
        </div>
        <input id="pc-amount" type="number" inputMode="decimal" min="0" step="0.01" value={amount}
          onChange={(e) => { setAmount(e.target.value); setError(""); }} className={`${field} text-lg font-semibold`} />
        <p className="mt-1 text-sm text-slate-700" aria-live="polite">
          {amt > 0 && amt <= payment.due ? (left > 0 ? `${rupees(left)} will still be owed.` : "This clears the balance.") : " "}
        </p>

        <fieldset className="mt-3">
          <legend className={labelCls}>How was it paid?</legend>
          <div className="flex flex-wrap gap-2">
            {METHODS.map(([v, text]) => (
              <label key={v} className="cursor-pointer">
                <input type="radio" name="pc-method" checked={method === v} onChange={() => setMethod(v)} className="peer sr-only" />
                <span className={chip}>{text}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <label htmlFor="pc-wallet" className={`${labelCls} mt-3`}>Which wallet did it go into?</label>
        <select id="pc-wallet" value={wallet} onChange={(e) => { setWallet(e.target.value); setError(""); }} disabled={wallets === null} className={field}>
          <option value="">{wallets === null ? "Loading wallets…" : wallets.length === 0 ? "No wallets available" : "Choose a wallet"}</option>
          {(wallets || []).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>

        <label htmlFor="pc-remarks" className={`${labelCls} mt-3`}>Note (optional)</label>
        <textarea id="pc-remarks" rows={2} maxLength={300} value={remarks} onChange={(e) => setRemarks(e.target.value)} className={`${field} py-2`} />

        {error && <p role="alert" className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-900">{error}</p>}

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="min-h-[52px] rounded-full border border-slate-500 bg-white text-sm font-semibold text-slate-900 disabled:opacity-60">Not now</button>
          <button type="submit" disabled={saving || wallets === null} className="min-h-[52px] rounded-full bg-navy-700 text-sm font-semibold text-white disabled:opacity-60">
            {saving ? "Saving…" : amt > 0 ? `Record ${rupees(amt)}` : "Record payment"}
          </button>
        </div>
      </form>
    </div>
  );
};

/* centreId: a superadmin looking at one centre. readOnly: no Collect button (the superadmin
   only looks; the centre collects). */
const PendingPaymentsList = ({ scope, centreId, readOnly = false, summaryText = "Still to collect" }) => {
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [typed, setTyped] = useState("");
  const [order, setOrder] = useState("due");
  const [collect, setCollect] = useState(null);

  const load = useCallback(() => {
    setFailed(false);
    getPendingPayments({ ...(scope ? { scope } : {}), ...(centreId ? { centreId } : {}) })
      .then((d) => setRows(listOf(d, "payments").map((r) => ({
        id: String(r.service_entry_id || r.id),
        name: r.customer_name || "No name",
        phone: r.customer_phone || "",
        service: [r.service_name, r.subcategory_name].filter(Boolean).join(" · ") || "Service",
        staff: r.staff_name || "",
        total: n(r.total_charges), paid: n(r.paid_amount), due: n(r.pending_amount),
        days: daysSince(r.created_at),
      })).filter((r) => r.due > 0)))
      .catch(() => { setFailed(true); setRows((prev) => prev || []); });
  }, [scope, centreId]);
  useEffect(() => { load(); }, [load]);

  const q = typed.trim().toLowerCase();
  const shown = useMemo(() => {
    const list = (rows || []).filter((r) => !q || `${r.name} ${r.phone} ${r.service} ${r.staff}`.toLowerCase().includes(q));
    return [...list].sort((a, b) => (order === "old" ? (b.days ?? 0) - (a.days ?? 0) : b.due - a.due));
  }, [rows, q, order]);
  const totalDue = (rows || []).reduce((s, r) => s + r.due, 0);

  return (
    <>
      {failed && <LoadError text="Couldn't load the pending payments." onRetry={load} />}
      {rows === null ? <p className="px-1 text-sm text-slate-700">Loading…</p> : (
        <>
          <div className="rounded-3xl bg-navy-100 p-4 text-navy-950">
            <p className="text-sm">{summaryText}</p>
            <p className="text-3xl font-bold">{rupees(totalDue)}</p>
            <p className="mt-1 text-sm">from {plural(rows.length, "customer entry", "customer entries")}</p>
          </div>

          <div className="relative mb-3 mt-4">
            <FiSearch className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" aria-hidden="true" />
            <label htmlFor="pp-search" className="sr-only">Search pending payments</label>
            <input id="pp-search" type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search customer, phone or service" className={`${field} pl-10`} />
          </div>
          <fieldset className="mb-3">
            <legend className="sr-only">Order</legend>
            <div className="flex gap-2">
              {[["due", "Biggest first"], ["old", "Oldest first"]].map(([v, text]) => (
                <label key={v} className="cursor-pointer">
                  <input type="radio" name="pp-order" checked={order === v} onChange={() => setOrder(v)} className="peer sr-only" />
                  <span className={chip}>{text}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {shown.length === 0 ? (
            <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">{q ? "Nothing matches that search." : "Nobody owes anything."}</p>
          ) : (
            <ul className="space-y-2">
              {shown.map((r) => (
                <li key={r.id} className="rounded-2xl bg-white p-4 shadow-sm">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-base font-semibold text-slate-900">{r.name}</p>
                      <p className="break-words text-sm text-slate-700">{r.service}</p>
                    </div>
                    <p className="shrink-0 text-base font-bold text-red-800">{rupees(r.due)}</p>
                  </div>
                  <p className="mt-1 text-sm text-slate-700">
                    {r.paid > 0 ? `${rupees(r.paid)} paid of ${rupees(r.total)}` : `Nothing paid of ${rupees(r.total)}`}
                    {r.days !== null ? ` · ${r.days === 0 ? "today" : `${plural(r.days, "day")} ago`}` : ""}
                  </p>
                  <p className="mt-0.5 break-words text-sm text-slate-600">{[r.phone, r.staff && `Entry by ${r.staff}`].filter(Boolean).join(" · ")}</p>
                  {!readOnly && (
                    <button type="button" onClick={() => setCollect(r)} aria-label={`Collect payment from ${r.name}`}
                      className="mt-3 min-h-[48px] w-full rounded-full bg-navy-700 text-sm font-semibold text-white">
                      Collect
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {collect && <CollectSheet payment={collect} onClose={() => setCollect(null)} onSaved={() => { setCollect(null); load(); }} />}
    </>
  );
};

export default PendingPaymentsList;
