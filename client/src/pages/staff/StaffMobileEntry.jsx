import React, { useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-toastify";
import { FiArrowLeft, FiEdit2, FiClock } from "react-icons/fi";
import { updateServiceEntry } from "@/services/serviceService";
import CustomerPhone from "@/components/contact/CustomerPhone";

/* /dashboard/staff/entry/:id — one service entry on a phone: see it, and correct it.
   Opened from the phone Entries list, which hands the entry over (there is no route
   that fetches a single entry). Editing follows the server's usual rules: the name and
   phone can be corrected; the charges can be changed once (after that the supervisor
   does it). Payments are never changed here: a wrong wallet or amount is corrected by
   the supervisor, and an unpaid balance is collected from Pending payments. */

const money = (v) => `₹${(Math.round((Number(v) || 0) * 100) / 100).toLocaleString("en-IN")}`;
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) : "");
const field = "min-h-[48px] w-full rounded-lg border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-700 focus:outline-none focus:ring-2 focus:ring-navy-500/40 disabled:bg-slate-100 disabled:text-slate-600";
const labelCls = "mb-1 block text-sm font-semibold text-slate-800";
const ENTRIES = "/dashboard/staff/all-entries";

const Line = ({ k, children }) => (
  <div className="flex justify-between gap-4 py-2.5 text-[15px]">
    <dt className="shrink-0 text-slate-600">{k}</dt>
    <dd className="min-w-0 text-right font-medium text-slate-900">{children}</dd>
  </div>
);

const StaffMobileEntry = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const handed = location.state?.entry && String(location.state.entry.id) === String(id) ? location.state.entry : null;
  const [entry, setEntry] = useState(handed);
  const serviceLabel = location.state?.serviceLabel || entry?.subcategoryName || "Service";
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ customerName: "", phone: "", sc: "", dept: "" });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate(ENTRIES));

  const header = (title) => (
    <div className="mb-3 flex items-center gap-2">
      <button type="button" onClick={editing ? () => setEditing(false) : back} aria-label={editing ? "Cancel editing" : "Back"}
        className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100">
        <FiArrowLeft className="h-5 w-5" aria-hidden="true" />
      </button>
      <h1 className="min-w-0 flex-1 truncate text-xl font-semibold text-slate-900">{title}</h1>
    </div>
  );

  if (!entry) {
    return (
      <div className="-m-3 min-h-full bg-navy-50 p-4 md:m-0 md:rounded-2xl">
        {header(`Entry #${id}`)}
        <p className="rounded-2xl bg-white p-4 text-[15px] text-slate-700 shadow-sm">Open this entry from the Entries list.</p>
        <Link to={ENTRIES} className="mt-4 flex min-h-[52px] items-center justify-center rounded-full bg-navy-700 text-base font-semibold text-white">Go to Entries</Link>
      </div>
    );
  }

  const due = Number(entry.pendingAmount) || 0;
  const chargesLocked = !!entry.is_edited; // staff may change charges once
  const startEdit = () => {
    setForm({
      customerName: entry.customerName || "", phone: entry.phone || "",
      sc: String(Number(entry.serviceCharge || 0)), dept: String(Number(entry.departmentCharge || 0)),
    });
    setErrors({});
    setEditing(true);
  };
  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: "", form: "" })); };

  const save = async (e) => {
    e.preventDefault();
    const sc = Number(form.sc), dept = Number(form.dept);
    const errs = {};
    if (!form.customerName.trim()) errs.customerName = "Enter the customer's name.";
    if (!/^\d{10}$/.test(form.phone.trim())) errs.phone = "Enter the 10-digit mobile number.";
    if (!chargesLocked) {
      if (form.sc === "" || !Number.isFinite(sc) || sc < 0) errs.sc = "Enter an amount.";
      if (form.dept === "" || !Number.isFinite(dept) || dept < 0) errs.dept = "Enter an amount.";
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;

    const chargesChanged = !chargesLocked && (sc !== Number(entry.serviceCharge || 0) || dept !== Number(entry.departmentCharge || 0));
    const detailsChanged = form.customerName.trim() !== (entry.customerName || "") || form.phone.trim() !== (entry.phone || "");
    if (!chargesChanged && !detailsChanged) { setEditing(false); return; }

    setBusy(true);
    try {
      // the existing service goes along so the server's checks pass (as the full page does)
      const payload = { customerName: form.customerName.trim(), phone: form.phone.trim(), categoryId: entry.category, subcategoryId: entry.subcategory };
      if (chargesChanged) { payload.serviceCharge = sc; payload.departmentCharge = dept; payload.totalCharge = sc + dept; }
      const res = await updateServiceEntry(entry.id, payload);
      const next = {
        ...entry, ...(res?.entry || {}),
        customerName: payload.customerName, phone: payload.phone,
        ...(chargesChanged ? { serviceCharge: sc, departmentCharge: dept, totalCharge: sc + dept, is_edited: true, pendingAmount: Math.max(0, due + (sc + dept) - Number(entry.totalCharge || 0)) } : {}),
      };
      setEntry(next);
      setEditing(false);
      toast.success("Entry saved");
    } catch (err) {
      const msg = err.response?.data?.error || err.message || "Failed to save";
      const details = err.response?.data?.details;
      setErrors({ form: details?.length ? `${msg}: ${details.join(", ")}` : msg });
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    const total = (Number(form.sc) || 0) + (Number(form.dept) || 0);
    return (
      <form onSubmit={save} noValidate className="-m-3 min-h-full bg-navy-50 p-4 pb-6 md:m-0 md:max-w-xl md:rounded-2xl">
        {header(`Edit entry #${entry.id}`)}
        <p className="mb-3 px-1 text-sm text-slate-700">{serviceLabel}</p>
        <div className="space-y-3">
          <div>
            <label htmlFor="se-name" className={labelCls}>Customer name</label>
            <input id="se-name" value={form.customerName} onChange={set("customerName")} autoComplete="off" className={field}
              aria-invalid={!!errors.customerName} aria-describedby={errors.customerName ? "se-name-e" : undefined} />
            {errors.customerName && <p id="se-name-e" className="mt-1 text-sm text-red-800">{errors.customerName}</p>}
          </div>
          <div>
            <label htmlFor="se-phone" className={labelCls}>Mobile number</label>
            <input id="se-phone" value={form.phone} onChange={set("phone")} inputMode="numeric" autoComplete="off" maxLength={10} className={field}
              aria-invalid={!!errors.phone} aria-describedby={errors.phone ? "se-phone-e" : undefined} />
            {errors.phone && <p id="se-phone-e" className="mt-1 text-sm text-red-800">{errors.phone}</p>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="se-sc" className={labelCls}>Service charge (₹)</label>
              <input id="se-sc" type="number" min="0" step="any" inputMode="decimal" value={form.sc} onChange={set("sc")} disabled={chargesLocked} className={field}
                aria-invalid={!!errors.sc} aria-describedby={errors.sc ? "se-sc-e" : chargesLocked ? "se-locked" : undefined} />
              {errors.sc && <p id="se-sc-e" className="mt-1 text-sm text-red-800">{errors.sc}</p>}
            </div>
            <div>
              <label htmlFor="se-dept" className={labelCls}>Department (₹)</label>
              <input id="se-dept" type="number" min="0" step="any" inputMode="decimal" value={form.dept} onChange={set("dept")} disabled={chargesLocked} className={field}
                aria-invalid={!!errors.dept} aria-describedby={errors.dept ? "se-dept-e" : chargesLocked ? "se-locked" : undefined} />
              {errors.dept && <p id="se-dept-e" className="mt-1 text-sm text-red-800">{errors.dept}</p>}
            </div>
          </div>
          {chargesLocked
            ? <p id="se-locked" className="rounded-2xl bg-amber-100 p-3 text-sm text-amber-950">The charges on this entry were already changed once. Ask your supervisor to change them again.</p>
            : <p className="px-1 text-sm text-slate-700">Total {money(total)}. You can change the charges on an entry once, so check them before saving.</p>}
          <p className="px-1 text-sm text-slate-700">Payments are not changed here. If the wrong wallet or amount was taken, tell your supervisor.</p>
        </div>

        {errors.form && <p role="alert" className="mt-4 rounded-2xl bg-red-100 p-3 text-sm font-medium text-red-950">{errors.form}</p>}
        <button type="submit" disabled={busy} className="mt-4 flex min-h-[52px] w-full items-center justify-center rounded-full bg-navy-700 text-base font-semibold text-white disabled:opacity-60">
          {busy ? "Saving…" : "Save changes"}
        </button>
        <button type="button" onClick={() => setEditing(false)} disabled={busy} className="mt-2 flex min-h-[48px] w-full items-center justify-center rounded-full border border-slate-300 text-sm font-semibold text-navy-700">
          Cancel
        </button>
      </form>
    );
  }

  return (
    <div className="-m-3 min-h-full bg-navy-50 p-4 pb-6 md:m-0 md:max-w-xl md:rounded-2xl">
      {header(`Entry #${entry.id}`)}

      <section className="rounded-3xl bg-navy-100 p-4 text-navy-900">
        <p className="text-xl font-semibold">{entry.customerName || "Customer"}</p>
        <p className="mt-0.5 text-sm text-navy-800">{serviceLabel}</p>
        <div className="mt-3 flex items-end justify-between gap-3">
          <p className="text-3xl font-bold">{money(entry.totalCharge)}</p>
          {due > 0
            ? <span className="rounded-lg bg-amber-200 px-2.5 py-1 text-sm font-semibold text-amber-950">{money(due)} still to collect</span>
            : <span className="rounded-lg bg-emerald-200 px-2.5 py-1 text-sm font-semibold text-emerald-950">Paid in full</span>}
        </div>
      </section>

      <dl className="mt-3 divide-y divide-slate-200 rounded-2xl bg-white px-4 py-1 shadow-sm">
        {entry.phone && <Line k="Phone"><CustomerPhone phone={entry.phone} name={entry.customerName} /></Line>}
        <Line k="Saved">{when(entry.created_at)}</Line>
        {entry.tokenId && <Line k="Token">{entry.tokenId}</Line>}
        <Line k="Service charge">{money(entry.serviceCharge)}</Line>
        <Line k="Department charge">{money(entry.departmentCharge)}</Line>
        {entry.expiryDate && <Line k="Expires">{new Date(`${entry.expiryDate}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</Line>}
        {entry.is_edited && <Line k="Charges">Changed once</Line>}
      </dl>

      {Array.isArray(entry.payments) && entry.payments.length > 0 && (
        <>
          <h2 className="mb-2 mt-5 px-1 text-base font-semibold text-slate-900">Payments</h2>
          <ul className="divide-y divide-slate-200 rounded-2xl bg-white px-4 py-1 shadow-sm">
            {entry.payments.map((p, i) => (
              <li key={p.id ?? i} className="flex items-center justify-between gap-3 py-2.5 text-[15px]">
                <span className="min-w-0 truncate text-slate-900">{p.status === "pending" ? "Still to collect" : p.walletName || (p.method === "cash" ? "Cash" : "Wallet")}</span>
                <span className="shrink-0 text-slate-900">
                  <b>{money(p.amount)}</b>{p.status && p.status !== "received" && p.status !== "pending" ?<span className="ml-1 text-amber-900">({p.status})</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <button type="button" onClick={startEdit} className="mt-5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-navy-700 text-base font-semibold text-white">
        <FiEdit2 className="h-5 w-5" aria-hidden="true" /> Edit this entry
      </button>
      {due > 0 && (
        <Link to="/dashboard/staff/pending_payments" className="mt-2 flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-slate-300 text-sm font-semibold text-navy-700">
          <FiClock className="h-4 w-4" aria-hidden="true" /> Collect the balance in Pending payments
        </Link>
      )}
    </div>
  );
};

export default StaffMobileEntry;
