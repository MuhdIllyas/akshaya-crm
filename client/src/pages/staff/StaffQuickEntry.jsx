import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { FiArrowLeft, FiCheckCircle, FiExternalLink, FiPlus, FiRefreshCw, FiTrash2 } from "react-icons/fi";
import { createServiceEntry, getCategories, getWallets } from "/src/services/serviceService";
import { effectiveRule, isAuto, computeExpiry } from "@/utils/expiryRules";
import { todayIST } from "@/utils/dates";
import { resolveFields, missingFields, APPLICATION_NUMBER } from "@/utils/trackingFields";
import TrackingFieldsInputs from "@/components/tracking/TrackingFieldsInputs";
import NumberWarning from "@/components/tracking/NumberWarning";
import BillFields from "@/components/bills/BillFields";
import { billPayload, billProblem, followsBill, isBillService, serviceForType } from "@/utils/bills";

/* /dashboard/staff/new-entry — the entry form for a phone: one customer, one service,
   how they paid. It saves through the same POST /entry as the desk form, so wallets,
   expiry dates and tracking are worked out by the server exactly as before. Tokens,
   several services in one bill, reminders and tasks stay in the full form. */

const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const field = "min-h-[48px] w-full rounded-lg border border-slate-400 bg-white px-3 text-base focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30";
const label = "mb-1 block text-sm font-semibold text-slate-800";
const Err = ({ children }) => (children ? <p className="mt-1 text-sm text-red-700">{children}</p> : null);

const blank = { customerName: "", phone: "", category: "", subcategory: "", dept: "", sc: "", expiryDate: "", details: {}, bill: null, wantedBill: null };
const homePath = () => `/dashboard/${localStorage.getItem("role") === "supervisor" ? "supervisor" : "staff"}`;

const StaffQuickEntry = () => {
  const [categories, setCategories] = useState(null);
  const [wallets, setWallets] = useState([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [form, setForm] = useState(blank);
  const [payments, setPayments] = useState([{ wallet: "", amount: "" }]);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(null); // { customerName, total, balance }
  const lock = useRef(false);

  const load = () => {
    setLoadFailed(false);
    const centreId = parseInt(localStorage.getItem("centre_id"), 10);
    Promise.all([getCategories(), getWallets()])
      .then(([c, w]) => {
        setCategories(c.data || []);
        // Same wallets the desk form offers: this centre's cash, and bank / digital / card wallets marked online (how they behave, not on or off)
        setWallets((w.data || []).filter((x) => x.centre_id === centreId && (
          x.wallet_type === "cash" || (["digital", "bank", "card"].includes(x.wallet_type) && x.status === "online")
        )));
      })
      .catch(() => setLoadFailed(true));
  };
  useEffect(load, []);

  // "Enter the payment" on Bills & Renewals: the customer, the service and the bill are filled in
  const { state: navState } = useLocation();
  useEffect(() => {
    const b = navState?.prefillBill;
    if (!b || !categories) return;
    window.history.replaceState({}, document.title); // don't refill on refresh
    const cat = categories.find((c) => c.id === b.serviceId);
    const s = cat?.subcategories?.find((x) => x.id === b.subcategoryId);
    const dept = Number(s?.department_charges || 0);
    const sc = Number(s?.service_charges || 0);
    setForm({
      ...blank, customerName: b.name || "", phone: b.phone || "", wantedBill: b.accountId,
      category: cat ? String(cat.id) : "", subcategory: s ? String(s.id) : "", dept: s ? String(dept) : "", sc: s ? String(sc) : "",
    });
    setPayments([{ wallet: "", amount: dept + sc > 0 ? String(dept + sc) : "" }]);
     
  }, [navState, categories]);

  const category = useMemo(() => (categories || []).find((c) => String(c.id) === form.category), [categories, form.category]);
  const subs = category?.subcategories || [];
  const sub = subs.find((s) => String(s.id) === form.subcategory);
  const service = serviceForType(category, sub); // with the type's own website and bill details
  const rule = category && sub ? effectiveRule(category, sub) : null;
  // Tracking details the service asks for (date of birth, file number…)
  const tFields = category && sub && !isBillService(service) ? resolveFields(category.tracking_fields, sub.tracking_fields) : [];
  const tMissing = missingFields(tFields, form.details, "entry");

  const total = Number(form.dept || 0) + Number(form.sc || 0);
  const paid = payments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const balance = Math.round((total - paid) * 100) / 100;

  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: "", form: "" })); };
  const pickCategory = (e) => {
    setForm((f) => ({ ...f, category: e.target.value, subcategory: "", dept: "", sc: "", expiryDate: "", details: {}, bill: null, wantedBill: null }));
    setErrors((x) => ({ ...x, category: "", form: "" }));
  };
  const pickSub = (e) => {
    const s = subs.find((x) => String(x.id) === e.target.value);
    const dept = Number(s?.department_charges || 0);
    const sc = Number(s?.service_charges || 0);
    setForm((f) => ({ ...f, subcategory: e.target.value, dept: s ? String(dept) : "", sc: s ? String(sc) : "", expiryDate: "" }));
    // One payment row filled with the whole amount: the usual case is one tap on the wallet
    setPayments((rows) => (rows.length === 1 ? [{ ...rows[0], amount: s && dept + sc > 0 ? String(dept + sc) : "" }] : rows));
    setErrors((x) => ({ ...x, subcategory: "", form: "" }));
  };
  // The chosen bill's amount is already known: it is the department fee
  const fillAmount = (amount) => {
    setForm((f) => ({ ...f, dept: String(amount) }));
    setPayments((rows) => (rows.length === 1 ? [{ ...rows[0], amount: String(amount + Number(form.sc || 0)) }] : rows));
  };
  const setPay = (i, k) => (e) => {
    setPayments((rows) => rows.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)));
    setErrors((x) => ({ ...x, payments: "", form: "" }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (lock.current) return;
    const errs = {};
    const dept = Number(form.dept);
    const sc = Number(form.sc);
    const phone = form.phone.replace(/\D/g, "");
    if (!form.customerName.trim()) errs.customerName = "Enter the customer's name.";
    if (phone.length !== 10) errs.phone = "Enter the 10-digit mobile number.";
    if (!form.category) errs.category = "Choose a service.";
    if (!form.subcategory) errs.subcategory = "Choose the type.";
    if (form.dept === "" || !Number.isFinite(dept) || dept < 0) errs.dept = "Enter an amount.";
    if (form.sc === "" || !Number.isFinite(sc) || sc < 0) errs.sc = "Enter an amount.";
    const billWrong = billProblem(service, form.bill);
    if (billWrong) errs.bill = `${billWrong}.`;
    if (rule?.type === "manual" && !followsBill(service, form.bill) && !form.expiryDate) errs.expiryDate = "Enter the expiry date.";
    if (tMissing.length) errs.details = `Enter ${tMissing.map((f) => f.label).join(", ")}.`;

    const rows = payments.filter((p) => p.wallet || p.amount !== "");
    if (rows.some((p) => !p.wallet || !(Number(p.amount) > 0))) errs.payments = "Each payment needs a wallet and an amount.";
    else if (!errs.dept && !errs.sc && total <= 0) errs.payments = "The charges are ₹0. Enter the fee or the service charge.";
    else if (balance < 0) errs.payments = `Payments are ${rupees(-balance)} more than the total.`;
    else if (balance > 0 && rows.length === 0 && wallets.length === 0) errs.payments = "No wallet is available for your centre.";

    setErrors(errs);
    if (Object.keys(errs).length) return;

    // What the customer still owes is saved as a pending payment (collected later from
    // Pending payments), against the wallet used now, or cash when nothing was paid.
    const list = rows.map((p) => ({ wallet: Number(p.wallet), amount: Number(p.amount), status: "received" }));
    if (balance > 0) {
      const w = list[0]?.wallet || (wallets.find((x) => x.wallet_type === "cash") || wallets[0]).id;
      list.push({ wallet: Number(w), amount: balance, status: "pending" });
    }

    lock.current = true;
    setBusy(true);
    try {
      await createServiceEntry({
        tokenId: null,
        customerName: form.customerName.trim(),
        phone,
        categoryId: Number(form.category),
        subcategoryId: Number(form.subcategory),
        serviceCharge: sc,
        departmentCharge: dept,
        totalCharge: sc + dept,
        serviceWalletId: null, // the server uses the wallet set up for this service
        status: balance > 0 ? "pending" : "completed",
        expiryDate: rule?.type === "manual" && !followsBill(service, form.bill) ? form.expiryDate : null,
        bill: billPayload(service, form.bill, phone),
        payments: list,
        staffId: Number(localStorage.getItem("id")),
        trackingValues: Object.fromEntries(Object.entries(form.details).filter(([k]) => k !== APPLICATION_NUMBER)),
        applicationNumber: form.details[APPLICATION_NUMBER]?.trim() || null,
      });
      setSaved({ customerName: form.customerName.trim(), total, balance });
      setForm(blank);
      setPayments([{ wallet: "", amount: "" }]);
      window.scrollTo?.(0, 0);
    } catch (err) {
      const msg = err.response?.data?.error || err.message || "Failed to save the entry";
      const details = err.response?.data?.details;
      setErrors({ form: details?.length ? `${msg}: ${details.join(", ")}` : msg });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const shell = "-m-3 min-h-full bg-navy-50 md:rounded-2xl p-4 pb-6 sm:-m-5 md:m-0 md:max-w-xl";
  const header = (
    <div className="mb-3 flex items-center gap-2">
      <Link to={homePath()} aria-label="Back" className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100">
        <FiArrowLeft className="h-5 w-5" aria-hidden="true" />
      </Link>
      <h1 className="text-xl font-semibold text-slate-900">New entry</h1>
    </div>
  );

  if (loadFailed) {
    return (
      <div className={shell}>
        {header}
        <p className="text-slate-700">Couldn't load the services and wallets.</p>
        <button type="button" onClick={load} className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-navy-700 px-5 text-sm font-semibold text-white">
          <FiRefreshCw className="h-4 w-4" aria-hidden="true" /> Try again
        </button>
      </div>
    );
  }

  if (saved) {
    return (
      <div className={shell}>
        {header}
        <div role="status" className="rounded-2xl bg-white p-5 text-center shadow-sm">
          <FiCheckCircle className="mx-auto h-10 w-10 text-emerald-700" aria-hidden="true" />
          <p className="mt-2 text-lg font-semibold text-slate-900">Entry saved</p>
          <p className="mt-1 text-[15px] text-slate-700">
            {saved.customerName} · {rupees(saved.total)}
            {saved.balance > 0 ? `. ${rupees(saved.balance)} is still to be collected.` : ""}
          </p>
        </div>
        <button type="button" onClick={() => setSaved(null)} className="mt-4 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-navy-700 text-base font-semibold text-white">
          <FiPlus className="h-5 w-5" aria-hidden="true" /> Another entry
        </button>
        <Link to="/dashboard/staff/all-entries" className="mt-2 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 text-sm font-semibold text-navy-700">
          See my entries
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className={shell}>
      {header}

      <div className="space-y-3">
        <div>
          <label htmlFor="qe-name" className={label}>Customer name</label>
          <input id="qe-name" autoComplete="off" value={form.customerName} onChange={set("customerName")} className={field} aria-invalid={!!errors.customerName} />
          <Err>{errors.customerName}</Err>
        </div>
        <div>
          <label htmlFor="qe-phone" className={label}>Mobile</label>
          <input id="qe-phone" type="tel" inputMode="numeric" autoComplete="off" maxLength={14} value={form.phone} onChange={set("phone")} className={field} aria-invalid={!!errors.phone} />
          <Err>{errors.phone}</Err>
        </div>
        <div>
          <label htmlFor="qe-cat" className={label}>Service</label>
          <select id="qe-cat" value={form.category} onChange={pickCategory} disabled={!categories} className={field} aria-invalid={!!errors.category}>
            <option value="">{categories ? "Choose a service" : "Loading…"}</option>
            {(categories || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <Err>{errors.category}</Err>
        </div>
        {category && (
          <div>
            <label htmlFor="qe-sub" className={label}>Type</label>
            <select id="qe-sub" value={form.subcategory} onChange={pickSub} className={field} aria-invalid={!!errors.subcategory}>
              <option value="">{subs.length ? "Choose the type" : "No types set up for this service"}</option>
              {subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <Err>{errors.subcategory}</Err>
          </div>
        )}

        {sub && /^https?:\/\//i.test(service.website || "") && (
          <a href={service.website} target="_blank" rel="noopener noreferrer" className="flex min-h-[44px] items-center gap-2 text-sm font-medium text-navy-700 hover:underline">
            <FiExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">Open website: {service.website.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")}</span>
          </a>
        )}

        {sub && isBillService(service) && (
          <div>
            <BillFields
              key={`${category.id}:${service.billType || ""}`}
              service={service}
              subcategory={sub}
              phone={form.phone}
              value={form.bill}
              wanted={form.wantedBill}
              showError={!!errors.bill}
              onAmount={fillAmount}
              onChange={(bill) => {
                setForm((f) => ({ ...f, bill }));
                setErrors((x) => ({ ...x, bill: "", expiryDate: "", form: "" }));
              }}
            />
            {form.bill?.choice && <Err>{errors.bill}</Err>}
          </div>
        )}

        {tFields.length > 0 && (
          <div className="rounded-xl border border-slate-300 bg-slate-50 p-3">
            <p className="mb-3 text-sm font-semibold text-slate-800">Details for tracking</p>
            <TrackingFieldsInputs
              fields={tFields}
              values={form.details}
              requiredNow="entry"
              variant="phone"
              idPrefix="qe-tf"
              highlight={errors.details ? tMissing.map((f) => f.key) : []}
              onChange={(key, value) => {
                setForm((f) => ({ ...f, details: { ...f.details, [key]: value } }));
                setErrors((x) => ({ ...x, details: "", form: "" }));
              }}
            />
            <NumberWarning serviceId={form.category} subcategoryId={form.subcategory} number={form.details[APPLICATION_NUMBER]} phone />
            <Err>{errors.details}</Err>
          </div>
        )}

        {sub && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="qe-dept" className={label}>Dept. fee (₹)</label>
                <input id="qe-dept" type="number" min="0" step="1" inputMode="decimal" value={form.dept} onChange={set("dept")} className={field} aria-invalid={!!errors.dept} />
                <Err>{errors.dept}</Err>
              </div>
              <div>
                <label htmlFor="qe-sc" className={label}>Service charge (₹)</label>
                <input id="qe-sc" type="number" min="0" step="1" inputMode="decimal" value={form.sc} onChange={set("sc")} className={field} aria-invalid={!!errors.sc} />
                <Err>{errors.sc}</Err>
              </div>
            </div>

            {rule?.type === "manual" && !followsBill(service, form.bill) && (
              <div>
                <label htmlFor="qe-exp" className={label}>Expiry date</label>
                <input id="qe-exp" type="date" min={todayIST()} value={form.expiryDate} onChange={set("expiryDate")} className={field} aria-invalid={!!errors.expiryDate} />
                <Err>{errors.expiryDate}</Err>
              </div>
            )}
            {isAuto(rule) && !followsBill(service, form.bill) && (
              <p className="px-1 text-sm text-slate-600">Expires on {new Date(`${computeExpiry(rule, todayIST())}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} (set automatically).</p>
            )}

            <section aria-label="Payment" className="rounded-2xl bg-white p-4 shadow-sm">
              <div className="flex items-baseline justify-between">
                <h2 className="text-base font-semibold text-slate-900">Payment</h2>
                <p className="text-base font-bold text-slate-900">Total {rupees(total)}</p>
              </div>
              <div className="mt-3 space-y-3">
                {payments.map((p, i) => (
                  <div key={i} className="flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                      <label htmlFor={`qe-w-${i}`} className={label}>Paid into</label>
                      <select id={`qe-w-${i}`} value={p.wallet} onChange={setPay(i, "wallet")} className={field}>
                        <option value="">Not paid yet</option>
                        {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                      </select>
                    </div>
                    <div className="w-28">
                      <label htmlFor={`qe-a-${i}`} className={label}>Amount (₹)</label>
                      <input id={`qe-a-${i}`} type="number" min="0" step="1" inputMode="decimal" value={p.amount} onChange={setPay(i, "amount")} className={field} />
                    </div>
                    {payments.length > 1 && (
                      <button type="button" aria-label={`Remove payment ${i + 1}`} onClick={() => setPayments((rows) => rows.filter((_, j) => j !== i))}
                        className="grid h-12 w-11 shrink-0 place-items-center rounded-lg text-red-700 hover:bg-red-50">
                        <FiTrash2 className="h-5 w-5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <Err>{errors.payments}</Err>
              <button type="button" onClick={() => setPayments((rows) => [...rows, { wallet: "", amount: balance > 0 ? String(balance) : "" }])}
                className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-navy-700">
                <FiPlus className="h-4 w-4" aria-hidden="true" /> Split across another wallet
              </button>
              {total > 0 && balance > 0 && (
                <p className="mt-2 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">
                  {rupees(balance)} is not paid yet. The entry will be saved as pending, and you collect the rest from Pending payments.
                </p>
              )}
            </section>
          </>
        )}
      </div>

      {errors.form && <p role="alert" className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-900">{errors.form}</p>}

      <button type="submit" disabled={busy || !categories} className="mt-4 min-h-[52px] w-full rounded-full bg-navy-700 text-base font-semibold text-white disabled:opacity-60">
        {busy ? "Saving…" : "Save entry"}
      </button>
      <Link to="/dashboard/staff/service_entry" className="mt-2 flex min-h-[48px] items-center justify-center text-sm font-semibold text-navy-700">
        Token, several services or reminders? Use the full form
      </Link>
    </form>
  );
};

export default StaffQuickEntry;
