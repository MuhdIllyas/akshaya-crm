import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "react-toastify";
import { FiPlus, FiX, FiChevronLeft, FiChevronRight } from "react-icons/fi";
import { createExpense, getMyExpenses } from "@/services/expenseService";
import { getWalletsForCentre } from "@/services/walletService";
import { CATEGORIES, PAYMENT_METHODS } from "@/utils/expenseOptions";
import { LoadError, SectionTitle } from "@/components/phone/PhoneParts";
import { rupees, plural } from "@/utils/phoneDash";
import { todayIST } from "@/utils/dates";

/* Expenses on a phone (/dashboard/staff/expense_entry below 768 px): this month's
   expenses and "Add expense". It saves through the same address and with the same
   fields as the computer page (pages/staff/ExpenseEntry.jsx): some kinds wait for an
   admin's approval, the rest are approved at once and the wallet is debited.
   Correcting or deleting an expense, filters and the export stay on the full page. */

const listOf = (res, key) => (Array.isArray(res) ? res : Array.isArray(res?.[key]) ? res[key] : Array.isArray(res?.data) ? res.data : []);
const n = (v) => Number(v) || 0;
const ymd = (v) => {
  if (!v) return "";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};
const dayText = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
};
const monthText = (m) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
};
const shiftMonth = (m, by) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1 + by, 1)).toISOString().slice(0, 7);
};
const errText = (err, fallback) => err?.response?.data?.error || err?.response?.data?.message || fallback;

const STATUS = {
  pending: ["bg-amber-100 text-amber-950", "Waiting for approval"],
  approved: ["bg-emerald-100 text-emerald-900", "Approved"],
  auto_approved: ["bg-emerald-100 text-emerald-900", "Approved"],
  paid: ["bg-emerald-100 text-emerald-900", "Paid"],
  rejected: ["bg-red-100 text-red-900", "Rejected"],
};

const field = "min-h-[48px] w-full rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/40";
const labelCls = "mb-1 block text-sm font-semibold text-slate-900";
const chip = "flex min-h-[44px] items-center rounded-full border border-slate-400 bg-white px-4 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2";

const emptyForm = () => ({ category_id: "", amount: "", description: "", payment_method: "cash", wallet_id: "", expense_date: todayIST(), receipt_number: "", remarks: "" });

const AddSheet = ({ wallets, onClose, onSaved }) => {
  const [form, setForm] = useState(() => ({ ...emptyForm(), wallet_id: wallets.length === 1 ? String(wallets[0].id) : "" }));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (name, value) => { setForm((f) => ({ ...f, [name]: value })); setError(""); };
  const onChange = (e) => set(e.target.name, e.target.value);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !saving) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const cat = CATEGORIES.find((c) => c.id === parseInt(form.category_id, 10));
  const wallet = wallets.find((w) => String(w.id) === String(form.wallet_id));
  const amt = Number(form.amount) || 0;
  const balance = wallet ? n(wallet.balance) : 0;
  const today = todayIST();

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!cat) { setError("Choose what the expense is for."); return; }
    if (!(amt > 0)) { setError("Enter the amount."); return; }
    if (!form.description.trim()) { setError("Add a short description."); return; }
    if (!form.expense_date) { setError("Choose the date of the expense."); return; }
    if (!wallet) { setError("Choose the wallet the money came from."); return; }
    setSaving(true);
    setError("");
    try {
      await createExpense({
        category: cat.name,
        category_id: cat.id,
        amount: amt,
        description: form.description.trim(),
        payment_method: form.payment_method,
        wallet_id: Number(form.wallet_id),
        expense_date: form.expense_date,
        receipt_number: form.receipt_number,
        remarks: form.remarks,
        requires_approval: cat.requires_approval,
      });
      toast.success(cat.requires_approval ? "Expense sent for the admin's approval" : "Expense saved and taken from the wallet");
      onSaved();
    } catch (err) {
      setError(errText(err, "Couldn't save the expense. Please try again."));
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end bg-slate-900/50" onClick={() => !saving && onClose()}>
      <form role="dialog" aria-modal="true" aria-label="Add expense" onSubmit={save} noValidate onClick={(e) => e.stopPropagation()}
        className="max-h-[92%] w-full overflow-y-auto rounded-t-3xl bg-white p-4 pb-6">
        <div className="mb-3 flex items-center gap-2">
          <h2 className="min-w-0 flex-1 text-lg font-semibold text-slate-900">Add expense</h2>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-800 hover:bg-slate-100">
            <FiX className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <label htmlFor="ex-cat" className={labelCls}>What is it for?</label>
        <select id="ex-cat" name="category_id" value={form.category_id} onChange={onChange} className={field}>
          <option value="">Choose a kind of expense</option>
          {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}{c.requires_approval ? " (needs approval)" : ""}</option>)}
        </select>
        {cat && (
          <p className="mt-1 text-sm text-slate-700">
            {cat.requires_approval ? "This kind waits for the admin's approval. The wallet is not touched until then." : "This kind is approved at once and the money is taken from the wallet."}
          </p>
        )}

        <label htmlFor="ex-amount" className={`${labelCls} mt-3`}>Amount (₹)</label>
        <input id="ex-amount" name="amount" type="number" inputMode="decimal" min="0" step="0.01" value={form.amount} onChange={onChange} className={`${field} text-lg font-semibold`} />

        <label htmlFor="ex-desc" className={`${labelCls} mt-3`}>Description</label>
        <input id="ex-desc" name="description" value={form.description} onChange={onChange} maxLength={200} className={field} />

        <label htmlFor="ex-wallet" className={`${labelCls} mt-3`}>Which wallet did the money come from?</label>
        <select id="ex-wallet" name="wallet_id" value={form.wallet_id} onChange={onChange} className={field}>
          <option value="">{wallets.length === 0 ? "No wallets available" : "Choose a wallet"}</option>
          {wallets.map((w) => <option key={w.id} value={w.id}>{w.name} ({rupees(w.balance)})</option>)}
        </select>
        <p className={`mt-1 text-sm ${wallet && amt > balance ? "rounded-lg bg-amber-100 px-3 py-2 text-amber-950" : "text-slate-700"}`} aria-live="polite">
          {!wallet || !(amt > 0) ? " " : amt > balance ? `This is ${rupees(amt - balance)} more than the wallet holds.` : `The wallet will have ${rupees(balance - amt)} after this.`}
        </p>

        <fieldset className="mt-2">
          <legend className={labelCls}>How was it paid?</legend>
          <div className="flex flex-wrap gap-2">
            {PAYMENT_METHODS.map((m) => (
              <label key={m.id} className="cursor-pointer">
                <input type="radio" name="ex-method" checked={form.payment_method === m.id} onChange={() => set("payment_method", m.id)} className="peer sr-only" />
                <span className={chip}>{m.name}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="ex-date" className={labelCls}>Date</label>
            <input id="ex-date" name="expense_date" type="date" max={today} value={form.expense_date} onChange={onChange} className={field} />
          </div>
          <div>
            <label htmlFor="ex-receipt" className={labelCls}>Bill number (optional)</label>
            <input id="ex-receipt" name="receipt_number" value={form.receipt_number} onChange={onChange} maxLength={60} className={field} />
          </div>
        </div>

        <label htmlFor="ex-remarks" className={`${labelCls} mt-3`}>Note (optional)</label>
        <textarea id="ex-remarks" name="remarks" rows={2} maxLength={300} value={form.remarks} onChange={onChange} className={`${field} py-2`} />

        {error && <p role="alert" className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-900">{error}</p>}

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="min-h-[52px] rounded-full border border-slate-500 bg-white text-sm font-semibold text-slate-900 disabled:opacity-60">Not now</button>
          <button type="submit" disabled={saving} className="min-h-[52px] rounded-full bg-navy-700 text-sm font-semibold text-white disabled:opacity-60">
            {saving ? "Saving…" : amt > 0 ? `Save ${rupees(amt)}` : "Save expense"}
          </button>
        </div>
      </form>
    </div>
  );
};

const StaffMobileExpense = () => {
  const thisMonth = todayIST().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [byYear, setByYear] = useState({}); // "YYYY" -> expenses
  const [wallets, setWallets] = useState([]);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const year = month.slice(0, 4);

  const load = useCallback((y) => {
    setFailed(false);
    getMyExpenses(Number(y))
      .then((d) => setByYear((p) => ({ ...p, [y]: listOf(d, "expenses") })))
      .catch(() => { setFailed(true); setByYear((p) => ({ ...p, [y]: p[y] || [] })); });
  }, []);
  const loadWallets = useCallback(() => {
    getWalletsForCentre().then((d) => setWallets(listOf(d, "wallets").filter((w) => String(w.status || "active").toLowerCase() === "active"))).catch(() => setWallets([]));
  }, []);
  useEffect(() => { load(year); }, [load, year]);
  useEffect(() => { loadWallets(); }, [loadWallets]);

  const all = byYear[year];
  const rows = useMemo(
    () => (all || []).map((e) => ({ ...e, day: ymd(e.expense_date) })).filter((e) => e.day.slice(0, 7) === month).sort((a, b) => b.day.localeCompare(a.day) || n(b.id) - n(a.id)),
    [all, month]
  );
  const total = rows.filter((e) => e.status !== "rejected").reduce((s, e) => s + n(e.amount), 0);
  const waiting = rows.filter((e) => e.status === "pending");

  return (
    <div className="-m-3 min-h-full bg-navy-50 p-4 pb-44 sm:-m-5 md:m-0 md:max-w-2xl md:rounded-2xl">
      <div className="mb-3 flex items-center gap-2">
        <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Month before" className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white text-slate-900 shadow-sm">
          <FiChevronLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <p className="flex-1 text-center text-base font-semibold text-slate-900" aria-live="polite">{monthText(month)}</p>
        <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= thisMonth} aria-label="Month after" className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white text-slate-900 shadow-sm disabled:opacity-40">
          <FiChevronRight className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {failed && <LoadError text="Couldn't load your expenses." onRetry={() => load(year)} />}

      {all === undefined ? <p className="px-1 text-sm text-slate-700">Loading…</p> : (
        <>
          <div className="rounded-3xl bg-navy-100 p-4 text-navy-950">
            <p className="text-sm">{month === thisMonth ? "Your expenses this month" : `Your expenses in ${monthText(month)}`}</p>
            <p className="text-3xl font-bold">{rupees(total)}</p>
            <p className="mt-1 text-sm">
              {plural(rows.length, "expense")}{waiting.length > 0 ? ` · ${waiting.length} waiting for approval (${rupees(waiting.reduce((s, e) => s + n(e.amount), 0))})` : ""}
            </p>
          </div>

          <SectionTitle>Expenses</SectionTitle>
          {rows.length === 0 ? (
            <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">No expenses in {monthText(month)}.{month === thisMonth ? " Tap “Add expense” to enter one." : ""}</p>
          ) : (
            <ul className="space-y-2">
              {rows.map((e) => {
                const [tone, text] = STATUS[e.status] || ["bg-slate-200 text-slate-900", e.status || "Unknown"];
                return (
                  <li key={e.id} className="rounded-2xl bg-white p-4 shadow-sm">
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-base font-semibold text-slate-900">{e.category || CATEGORIES.find((c) => c.id === e.category_id)?.name || "Expense"}</p>
                        {e.description && <p className="break-words text-sm text-slate-700">{e.description}</p>}
                      </div>
                      <p className="shrink-0 text-base font-bold text-slate-900">{rupees(e.amount)}</p>
                    </div>
                    <p className="mt-1 break-words text-sm text-slate-700">{[e.day && dayText(e.day), e.wallet_name].filter(Boolean).join(" · ")}</p>
                    <p className={`mt-2 inline-block rounded-lg px-2 py-0.5 text-xs font-semibold ${tone}`}>{text}</p>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <Link to="/dashboard/staff/expense_entry?full=1" className="mt-5 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 bg-white px-4 text-center text-sm font-semibold text-navy-700">
        Full page (correct or delete, filters, export)
      </Link>

      <button type="button" onClick={() => setAdding(true)}
        className="fixed bottom-24 right-4 z-30 inline-flex min-h-[56px] items-center gap-2 rounded-2xl bg-navy-700 px-5 text-base font-semibold text-white shadow-lg">
        <FiPlus className="h-5 w-5" aria-hidden="true" /> Add expense
      </button>

      {adding && (
        <AddSheet wallets={wallets} onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); setMonth(thisMonth); load(thisMonth.slice(0, 4)); loadWallets(); }} />
      )}
    </div>
  );
};

export default StaffMobileExpense;
