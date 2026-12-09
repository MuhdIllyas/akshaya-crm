import React, { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-toastify";
import { FiArrowLeft, FiFlag, FiRefreshCw } from "react-icons/fi";
import { getMyFlags, replyToFlag } from "/src/services/entryFlags";
import { updateServiceEntry } from "/src/services/serviceService";

/* /dashboard/staff/flagged/:flagId — an entry the supervisor sent back. The staff
   member corrects the name, phone or charges here (the server keeps its usual rule:
   charges can be changed once), writes what happened, and sends it back. A wrong
   payment wallet is corrected from Entries, where payment corrections live. */

const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const when = (d) =>
  d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";
const field = "min-h-[48px] w-full rounded-lg border border-slate-400 bg-white px-3 text-base focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30 disabled:bg-slate-100 disabled:text-slate-500";
const label = "mb-1 block text-sm font-semibold text-slate-800";
const homePath = () => `/dashboard/${localStorage.getItem("role") === "supervisor" ? "supervisor" : "staff"}`;

const StaffFlaggedEntry = () => {
  const { flagId } = useParams();
  const navigate = useNavigate();
  const [flag, setFlag] = useState(undefined); // undefined = loading, null = not found
  const [form, setForm] = useState({ customerName: "", phone: "", sc: "", dept: "", reply: "" });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const load = () => {
    setLoadFailed(false);
    getMyFlags()
      .then((list) => {
        const f = list.find((x) => String(x.id) === String(flagId)) || null;
        setFlag(f);
        if (f) {
          setForm({
            customerName: f.customer_name || "", phone: f.phone || "",
            sc: String(Number(f.service_charges || 0)), dept: String(Number(f.department_charges || 0)), reply: "",
          });
        }
      })
      .catch(() => setLoadFailed(true));
  };
  useEffect(load, [flagId]);

  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: "" })); };

  if (loadFailed) {
    return (
      <div className="p-4 text-center">
        <p className="text-slate-700">Couldn't load this entry.</p>
        <button type="button" onClick={load} className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-navy-700 px-5 text-sm font-semibold text-white">
          <FiRefreshCw className="h-4 w-4" aria-hidden="true" /> Try again
        </button>
      </div>
    );
  }
  if (flag === undefined) return <p className="p-4 text-sm text-slate-600">Loading…</p>;
  if (flag === null) {
    return (
      <div className="p-4 text-center">
        <p className="text-slate-700">This entry is no longer waiting for you. It may already be answered or closed.</p>
        <Link to={homePath()} className="mt-3 inline-flex min-h-[44px] items-center rounded-full bg-navy-700 px-5 text-sm font-semibold text-white">Back to home</Link>
      </div>
    );
  }

  const chargesLocked = !!flag.is_edited; // staff may change charges once
  const sc = Number(form.sc);
  const dept = Number(form.dept);
  const chargesChanged = sc !== Number(flag.service_charges || 0) || dept !== Number(flag.department_charges || 0);
  const detailsChanged = form.customerName.trim() !== (flag.customer_name || "") || form.phone.trim() !== (flag.phone || "");

  const submit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!form.reply.trim()) errs.reply = "Write a short note for the supervisor.";
    if (!form.customerName.trim()) errs.customerName = "Enter the customer's name.";
    if (!form.phone.trim()) errs.phone = "Enter the mobile number.";
    if (!Number.isFinite(sc) || sc < 0 || form.sc === "") errs.sc = "Enter an amount.";
    if (!Number.isFinite(dept) || dept < 0 || form.dept === "") errs.dept = "Enter an amount.";
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setBusy(true);
    try {
      if (chargesChanged || detailsChanged) {
        const payload = {};
        if (detailsChanged) { payload.customerName = form.customerName.trim(); payload.phone = form.phone.trim(); }
        if (chargesChanged) { payload.serviceCharge = sc; payload.departmentCharge = dept; payload.totalCharge = sc + dept; }
        await updateServiceEntry(flag.entry_id, payload);
      }
      await replyToFlag(flag.id, form.reply.trim());
      toast.success("Sent back to the supervisor");
      navigate(homePath());
    } catch (err) {
      const msg = err.response?.data?.error || err.message || "Failed to save";
      const details = err.response?.data?.details;
      setErrors({ form: details?.length ? `${msg}: ${details.join(", ")}` : msg });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="-m-3 min-h-full bg-navy-50 md:rounded-2xl p-4 pb-6 sm:-m-5 md:m-0 md:max-w-xl">
      <div className="mb-3 flex items-center gap-2">
        <Link to={homePath()} aria-label="Back" className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100">
          <FiArrowLeft className="h-5 w-5" aria-hidden="true" />
        </Link>
        <h1 className="flex-1 text-xl font-semibold text-slate-900">Entry #{flag.entry_id}</h1>
        <span className="inline-flex items-center gap-1 rounded-lg bg-red-100 px-2.5 py-1 text-sm font-semibold text-red-900">
          <FiFlag className="h-3.5 w-3.5" aria-hidden="true" /> Sent back
        </span>
      </div>

      <section aria-label="What the supervisor asked" className="rounded-2xl bg-red-100 p-4 text-red-950">
        <p className="text-sm font-semibold">{flag.flagged_by_name || "Supervisor"} · {when(flag.created_at)}</p>
        <p className="mt-1 text-[15px] leading-snug">"{flag.reason}"</p>
      </section>

      <dl className="mt-3 rounded-2xl bg-white px-4 py-1 shadow-sm">
        {[
          ["Service", [flag.service_name, flag.subcategory_name].filter(Boolean).join(" · ") || "Service"],
          ["Saved", when(flag.entry_created_at)],
          ["Total now", rupees(flag.total_charges)],
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 py-2.5 text-[15px]">
            <dt className="text-slate-600">{k}</dt>
            <dd className="text-right font-medium text-slate-900">{v}</dd>
          </div>
        ))}
      </dl>

      <h2 className="mb-2 mt-4 px-1 text-sm font-semibold text-slate-700">Correct it (only if something is wrong)</h2>
      <div className="space-y-3">
        <div>
          <label htmlFor="fe-name" className={label}>Customer name</label>
          <input id="fe-name" value={form.customerName} onChange={set("customerName")} className={field} aria-invalid={!!errors.customerName} />
          {errors.customerName && <p className="mt-1 text-sm text-red-700">{errors.customerName}</p>}
        </div>
        <div>
          <label htmlFor="fe-phone" className={label}>Mobile</label>
          <input id="fe-phone" type="tel" inputMode="tel" value={form.phone} onChange={set("phone")} className={field} aria-invalid={!!errors.phone} />
          {errors.phone && <p className="mt-1 text-sm text-red-700">{errors.phone}</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="fe-dept" className={label}>Dept. fee (₹)</label>
            <input id="fe-dept" type="number" min="0" step="1" inputMode="decimal" value={form.dept} onChange={set("dept")} disabled={chargesLocked} className={field} aria-invalid={!!errors.dept} />
            {errors.dept && <p className="mt-1 text-sm text-red-700">{errors.dept}</p>}
          </div>
          <div>
            <label htmlFor="fe-sc" className={label}>Service charge (₹)</label>
            <input id="fe-sc" type="number" min="0" step="1" inputMode="decimal" value={form.sc} onChange={set("sc")} disabled={chargesLocked} className={field} aria-invalid={!!errors.sc} />
            {errors.sc && <p className="mt-1 text-sm text-red-700">{errors.sc}</p>}
          </div>
        </div>
        <p className="px-1 text-sm text-slate-600">
          {chargesLocked
            ? "The charges on this entry were already changed once, so you can't change them again. Explain in your note and the supervisor will correct it."
            : chargesChanged
              ? `New total: ${rupees(sc + dept)}. Charges can be changed only once.`
              : "Charges can be changed only once per entry."}
          {" "}Paid into the wrong wallet? Correct the payment from <Link to="/dashboard/staff/all-entries" className="font-semibold text-navy-700 underline">Entries</Link>, then come back and reply.
        </p>

        <div>
          <label htmlFor="fe-reply" className={label}>Note for the supervisor (required)</label>
          <textarea id="fe-reply" rows={3} maxLength={500} value={form.reply} onChange={set("reply")} placeholder="What happened?"
            aria-invalid={!!errors.reply} className={`${field} py-2`} />
          {errors.reply && <p className="mt-1 text-sm text-red-700">{errors.reply}</p>}
        </div>
      </div>

      {errors.form && <p role="alert" className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-900">{errors.form}</p>}

      <button type="submit" disabled={busy} className="mt-4 min-h-[52px] w-full rounded-full bg-navy-700 text-base font-semibold text-white disabled:opacity-60">
        {busy ? "Sending…" : chargesChanged || detailsChanged ? "Save fix and send back" : "Send reply"}
      </button>
    </form>
  );
};

export default StaffFlaggedEntry;
