import React, { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-toastify";
import { FiArrowLeft, FiEdit2, FiClock } from "react-icons/fi";
import api, { updateServiceEntry, getServiceEntries, getWallets } from "@/services/serviceService";
import { todayIST, ymdIST } from "@/utils/dates";
import CustomerPhone from "@/components/contact/CustomerPhone";

/* /dashboard/staff/entry/:id — one service entry on a phone: see it, and correct it.
   Opened from the phone Entries list, which hands the entry over (there is no route
   that fetches a single entry; after a change the entry's day is read again).
   Two kinds of change, the same two the computer's Service Entry page has:
   - details (name, phone) through PUT /entry/:id;
   - money, one line at a time, through PUT /transactions/:id/correct: a payment
     received, the department charge and the service charge can each get a new amount
     and/or wallet with a reason. The server reverses the old line, writes the new one,
     moves the wallet balances and re-works the entry's totals and status. Staff may do
     this on the day of the entry, twice per line (the server enforces the two).
   A charge with no wallet line behind it is changed with the details instead (once).
   An unpaid balance is collected from Pending payments. */

const money = (v) => `₹${(Math.round((Number(v) || 0) * 100) / 100).toLocaleString("en-IN")}`;
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) : "");
const field = "min-h-[48px] w-full rounded-lg border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-700 focus:outline-none focus:ring-2 focus:ring-navy-500/40 disabled:bg-slate-100 disabled:text-slate-600";
const labelCls = "mb-1 block text-sm font-semibold text-slate-800";
const ENTRIES = "/dashboard/staff/all-entries";
const KIND = { payment: "Payment received", department_charge: "Department charge", service_charge: "Service charge" };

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
  const [looking, setLooking] = useState(!handed);
  const [wallets, setWallets] = useState([]);
  const [fix, setFix] = useState(null); // the money line being corrected
  const [fixForm, setFixForm] = useState({ amount: "", wallet: "", reason: "" });
  const [fixStatus, setFixStatus] = useState(null); // { can_correct, corrections_used }
  const [fixError, setFixError] = useState("");
  const dayHint = location.state?.day;

  // Read the entry again from its day's list (after a correction; or on a refresh, from today's)
  const reload = useCallback(async (from) => {
    const day = dayHint || (from?.created_at ? ymdIST(from.created_at) : todayIST());
    const res = await getServiceEntries(false, null, null, day, day);
    const found = (res.data || []).find((e) => String(e.id) === String(id));
    if (found) setEntry(found);
    return found;
  }, [dayHint, id]);

  useEffect(() => {
    if (handed) return;
    let alive = true;
    reload(null).catch(() => {}).finally(() => { if (alive) setLooking(false); });
    return () => { alive = false; };
  }, [handed, reload]);

  // Same wallets the desk form offers: this centre's cash, and bank / digital / card wallets marked online (how they behave, not on or off)
  useEffect(() => {
    let alive = true;
    const centreId = parseInt(localStorage.getItem("centre_id"), 10);
    getWallets()
      .then((w) => { if (alive) setWallets((w.data || []).filter((x) => x.centre_id === centreId && (
        x.wallet_type === "cash" || (["digital", "bank", "card"].includes(x.wallet_type) && x.status === "online")))); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate(ENTRIES));

  const header = (title) => (
    <div className="mb-3 flex items-center gap-2">
      <button type="button" onClick={fix ? () => setFix(null) : editing ? () => setEditing(false) : back} aria-label={fix || editing ? "Cancel" : "Back"}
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
        <p role="status" className="rounded-2xl bg-white p-4 text-[15px] text-slate-700 shadow-sm">{looking ? "Loading…" : "This entry isn't in today's list. Open it from the Entries list."}</p>
        <Link to={ENTRIES} className="mt-4 flex min-h-[52px] items-center justify-center rounded-full bg-navy-700 text-base font-semibold text-white">Go to Entries</Link>
      </div>
    );
  }

  const due = Number(entry.pendingAmount) || 0;
  const chargesLocked = !!entry.is_edited; // staff may change charges once
  const deptTx = entry.departmentChargeTransaction?.id ? entry.departmentChargeTransaction : null;
  const scTx = entry.serviceChargeTransaction?.id ? entry.serviceChargeTransaction : null;
  // a charge with a wallet line is corrected as money (so the wallet moves too), not here
  const editSc = !scTx, editDept = !deptTx;
  const sameDay = (dayHint || ymdIST(entry.created_at)) === todayIST();
  const walletName = (wid, fallback) => wallets.find((w) => Number(w.id) === Number(wid))?.name || fallback || "Wallet";

  const openFix = (kind, line) => {
    const txId = kind === "payment" ? (line.transaction_id || line.id) : line.id;
    const walletId = kind === "payment" ? line.wallet : line.wallet_id;
    setFix({ kind, txId, amount: Number(line.amount) || 0, walletId, walletName: line.walletName || line.wallet_name, groupId: line.correction_group_id });
    setFixForm({ amount: String(Number(line.amount) || 0), wallet: String(walletId ?? ""), reason: "" });
    setFixError(""); setFixStatus(null);
    api.get(`/transactions/${txId}/correction-status`).then((r) => setFixStatus(r.data)).catch(() => setFixStatus({ can_correct: true, unknown: true }));
  };

  const saveFix = async (e) => {
    e.preventDefault();
    const amount = Number(fixForm.amount), walletId = parseInt(fixForm.wallet, 10);
    const reason = fixForm.reason.trim();
    if (fixForm.amount === "" || !Number.isFinite(amount) || amount < 0) return setFixError("Enter the correct amount (0 cancels this line).");
    if (!walletId) return setFixError("Choose the wallet.");
    const payload = { reason };
    if (Math.abs(amount - fix.amount) > 0.001) payload.new_amount = amount;
    if (walletId !== Number(fix.walletId)) payload.new_wallet_id = walletId;
    if (payload.new_amount === undefined && payload.new_wallet_id === undefined) return setFixError("Nothing is changed. Change the amount or the wallet.");
    if (reason.length < 5) return setFixError("Say why, in a few words (at least 5 letters).");
    if (fix.groupId) payload.correction_group_id = fix.groupId;
    setBusy(true); setFixError("");
    try {
      const res = await api.put(`/transactions/${fix.txId}/correct`, payload);
      await reload(entry).catch(() => {});
      setFix(null);
      toast.success(`${KIND[fix.kind]} corrected`);
      const low = res.data?.walletWarnings;
      if (Array.isArray(low) && low.length) toast.warn(`Below zero now: ${low.map((w) => w.name || w.wallet_name || "a wallet").join(", ")}`);
    } catch (err) {
      setFixError(err.response?.data?.error || err.message || "Could not correct it");
    } finally {
      setBusy(false);
    }
  };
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
      if (editSc && (form.sc === "" || !Number.isFinite(sc) || sc < 0)) errs.sc = "Enter an amount.";
      if (editDept && (form.dept === "" || !Number.isFinite(dept) || dept < 0)) errs.dept = "Enter an amount.";
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;

    const chargesChanged = !chargesLocked && ((editSc && sc !== Number(entry.serviceCharge || 0)) || (editDept && dept !== Number(entry.departmentCharge || 0)));
    const detailsChanged = form.customerName.trim() !== (entry.customerName || "") || form.phone.trim() !== (entry.phone || "");
    if (!chargesChanged && !detailsChanged) { setEditing(false); return; }

    setBusy(true);
    try {
      // the existing service goes along so the server's checks pass (as the full page does)
      const payload = { customerName: form.customerName.trim(), phone: form.phone.trim(), categoryId: entry.category, subcategoryId: entry.subcategory };
      if (chargesChanged) { payload.serviceCharge = sc; payload.departmentCharge = dept; payload.totalCharge = sc + dept; }
      await updateServiceEntry(entry.id, payload);
      // show it at once, then take the server's figures (totals, status, money lines)
      const next = {
        ...entry, customerName: payload.customerName, phone: payload.phone,
        ...(chargesChanged ? { serviceCharge: sc, departmentCharge: dept, totalCharge: sc + dept, is_edited: true } : {}),
      };
      setEntry(next);
      setEditing(false);
      reload(next).catch(() => {});
      toast.success("Entry saved");
    } catch (err) {
      const msg = err.response?.data?.error || err.message || "Failed to save";
      const details = err.response?.data?.details;
      setErrors({ form: details?.length ? `${msg}: ${details.join(", ")}` : msg });
    } finally {
      setBusy(false);
    }
  };

  if (fix) {
    const blocked = fixStatus && fixStatus.can_correct === false;
    const picked = wallets.find((w) => String(w.id) === fixForm.wallet);
    const personal = picked && picked.is_shared === false && picked.assigned_staff_id != null;
    const cash = wallets.filter((w) => w.wallet_type === "cash"), online = wallets.filter((w) => w.wallet_type !== "cash");
    const known = wallets.some((w) => Number(w.id) === Number(fix.walletId));
    return (
      <form onSubmit={saveFix} noValidate className="-m-3 min-h-full bg-navy-50 p-4 pb-6 md:m-0 md:max-w-xl md:rounded-2xl">
        {header(`Correct ${KIND[fix.kind].toLowerCase()}`)}
        <p className="mb-3 rounded-2xl bg-white p-3 text-sm text-slate-800 shadow-sm">
          Entry #{entry.id} · {entry.customerName || "Customer"}<br />
          Now: <b>{money(fix.amount)}</b> {fix.kind === "payment" ? "into" : "from"} <b>{walletName(fix.walletId, fix.walletName)}</b>
          {fixStatus && !fixStatus.unknown && fixStatus.corrections_used > 0 && <><br />Corrected {fixStatus.corrections_used} of 2 times already.</>}
        </p>
        {blocked ? (
          <p role="alert" className="rounded-2xl bg-amber-100 p-3 text-sm text-amber-950">
            {fixStatus.reason || "This line was already corrected twice."} Ask your supervisor to correct it.
          </p>
        ) : (
          <div className="space-y-3">
            <div>
              <label htmlFor="fx-amount" className={labelCls}>Correct amount (₹)</label>
              <input id="fx-amount" type="number" min="0" step="any" inputMode="decimal" value={fixForm.amount} className={field}
                onChange={(e) => { setFixForm((f) => ({ ...f, amount: e.target.value })); setFixError(""); }} />
            </div>
            <div>
              <label htmlFor="fx-wallet" className={labelCls}>{fix.kind === "payment" ? "Received in" : "Paid from"}</label>
              <select id="fx-wallet" value={fixForm.wallet} className={field} aria-describedby={personal ? "fx-personal" : undefined}
                onChange={(e) => { setFixForm((f) => ({ ...f, wallet: e.target.value })); setFixError(""); }}>
                {!known && <option value={String(fix.walletId ?? "")}>{fix.walletName || "Current wallet"}</option>}
                {cash.length > 0 && <optgroup label="Cash">{cash.map((w) => <option key={w.id} value={String(w.id)}>{w.name}</option>)}</optgroup>}
                {online.length > 0 && <optgroup label="Online">{online.map((w) => <option key={w.id} value={String(w.id)}>{w.name}</option>)}</optgroup>}
              </select>
              {personal && <p id="fx-personal" className="mt-1 text-sm text-amber-900">{picked.name} is a personal wallet. Check that this is right.</p>}
            </div>
            <div>
              <label htmlFor="fx-reason" className={labelCls}>Why is it being corrected?</label>
              <textarea id="fx-reason" rows={3} value={fixForm.reason} className={`${field} py-2`}
                onChange={(e) => { setFixForm((f) => ({ ...f, reason: e.target.value })); setFixError(""); }} />
            </div>
            <p className="px-1 text-sm text-slate-700">The old line is reversed and a new one is written, so the wallets and the entry stay in step. Each line can be corrected twice.</p>
          </div>
        )}
        {fixError && <p role="alert" className="mt-4 rounded-2xl bg-red-100 p-3 text-sm font-medium text-red-950">{fixError}</p>}
        {!blocked && (
          <button type="submit" disabled={busy} className="mt-4 flex min-h-[52px] w-full items-center justify-center rounded-full bg-navy-700 text-base font-semibold text-white disabled:opacity-60">
            {busy ? "Saving…" : "Save correction"}
          </button>
        )}
        <button type="button" onClick={() => setFix(null)} disabled={busy} className="mt-2 flex min-h-[48px] w-full items-center justify-center rounded-full border border-slate-300 text-sm font-semibold text-navy-700">
          {blocked ? "Back" : "Cancel"}
        </button>
      </form>
    );
  }

  if (editing) {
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
          {(editSc || editDept) && <div className="grid grid-cols-2 gap-3">
            {editSc && <div>
              <label htmlFor="se-sc" className={labelCls}>Service charge (₹)</label>
              <input id="se-sc" type="number" min="0" step="any" inputMode="decimal" value={form.sc} onChange={set("sc")} disabled={chargesLocked} className={field}
                aria-invalid={!!errors.sc} aria-describedby={errors.sc ? "se-sc-e" : chargesLocked ? "se-locked" : undefined} />
              {errors.sc && <p id="se-sc-e" className="mt-1 text-sm text-red-800">{errors.sc}</p>}
            </div>}
            {editDept && <div>
              <label htmlFor="se-dept" className={labelCls}>Department (₹)</label>
              <input id="se-dept" type="number" min="0" step="any" inputMode="decimal" value={form.dept} onChange={set("dept")} disabled={chargesLocked} className={field}
                aria-invalid={!!errors.dept} aria-describedby={errors.dept ? "se-dept-e" : chargesLocked ? "se-locked" : undefined} />
              {errors.dept && <p id="se-dept-e" className="mt-1 text-sm text-red-800">{errors.dept}</p>}
            </div>}
          </div>}
          {(editSc || editDept) && (chargesLocked
            ? <p id="se-locked" className="rounded-2xl bg-amber-100 p-3 text-sm text-amber-950">The charges on this entry were already changed once. Ask your supervisor to change them again.</p>
            : <p className="px-1 text-sm text-slate-700">You can change these charges once, so check them before saving.</p>)}
          <p className="px-1 text-sm text-slate-700">To change money already taken or paid out (amount or wallet), go back and tap Correct beside that line.</p>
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

  const moneyLines = [
    ...(Array.isArray(entry.payments) ? entry.payments : []).map((p, i) => p.status === "pending"
      ? { key: `p${p.id ?? i}`, title: "Still to collect", sub: "Not received yet", amount: p.amount }
      : { key: `p${p.id ?? i}`, title: p.walletName || (p.method === "cash" ? "Cash" : "Wallet"), sub: "Received from the customer", amount: p.amount,
          onFix: sameDay && (p.transaction_id || p.id) ? () => openFix("payment", p) : null }),
    ...(deptTx ? [{ key: "dept", title: "Department charge", sub: `Paid from ${deptTx.wallet_name || "wallet"}`, amount: deptTx.amount, onFix: sameDay ? () => openFix("department_charge", deptTx) : null }] : []),
    ...(scTx ? [{ key: "sc", title: "Service charge", sub: scTx.wallet_name || "Wallet", amount: scTx.amount, onFix: sameDay ? () => openFix("service_charge", scTx) : null }] : []),
  ];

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

      <h2 className="mb-2 mt-5 px-1 text-base font-semibold text-slate-900">Money</h2>
      <ul className="divide-y divide-slate-200 rounded-2xl bg-white px-4 py-1 shadow-sm">
        {moneyLines.map((m) => (
          <li key={m.key} className="flex items-center gap-3 py-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] text-slate-900">{m.title}</span>
              <span className="block truncate text-xs text-slate-600">{m.sub}</span>
            </span>
            <b className="shrink-0 text-[15px] text-slate-900">{money(m.amount)}</b>
            {m.onFix && (
              <button type="button" onClick={m.onFix} aria-label={`Correct ${m.title}, ${money(m.amount)}`}
                className="min-h-[44px] shrink-0 rounded-full border border-navy-700 px-3 text-sm font-semibold text-navy-700">Correct</button>
            )}
          </li>
        ))}
        {moneyLines.length === 0 && <li className="py-3 text-[15px] text-slate-700">No money lines on this entry.</li>}
      </ul>
      {!sameDay && moneyLines.length > 0 && (
        <p className="mt-2 px-1 text-sm text-slate-700">Money can be corrected on the day of the entry. After that, ask your supervisor.</p>
      )}

      <button type="button" onClick={startEdit} className="mt-5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-navy-700 text-base font-semibold text-white">
        <FiEdit2 className="h-5 w-5" aria-hidden="true" /> Edit name and phone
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
