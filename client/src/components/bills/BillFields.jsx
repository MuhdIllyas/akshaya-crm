// Which bill is this entry for? Shown in both entry forms when the service is a bill (KSEB, tax,
// welfare payment). Offers the bills already saved for the customer's mobile number, saves a new
// one, and shows when the next one is due. See utils/bills.js for the value's shape.

import React, { useEffect, useId, useRef, useState } from "react";
import { findBill, savedBills } from "@/services/billsApi";
import { todayIST } from "@/utils/dates";
import FetchKsebBill from "@/components/bills/FetchKsebBill";
import { billNumber, digits10, inWords, isKsebBill, longDate, lowerFirst, monthsText, nextPeriod, typePeriod } from "@/utils/bills";

const control =
  "min-h-[44px] w-full rounded-lg border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30 sm:text-sm";
const labelCls = "mb-1 block text-sm font-medium text-slate-800";
const tile = (on) =>
  `flex min-h-[56px] cursor-pointer flex-col justify-center rounded-xl border-2 bg-white px-3 py-2 text-left focus-within:ring-2 focus-within:ring-navy-500/40 ${on ? "border-navy-700" : "border-slate-300 hover:border-slate-400"}`;

/**
 * service, subcategory: the chosen ones.  phone: the customer's mobile.
 * value / onChange(value): the bill part of the form.
 * wanted: id of a saved bill to choose (coming from the Bills & Renewals page).
 * onAmount(amount): called when the chosen bill's amount is already known.
 */
export default function BillFields({ service, subcategory, phone, value, onChange, onAmount, wanted = null, showError = false }) {
  const uid = useId();
  const { fields, due } = service.bill_settings;
  const ph = digits10(phone);
  const [accounts, setAccounts] = useState([]);
  const [failed, setFailed] = useState(false);
  const [twin, setTwin] = useState(null);
  const today = todayIST();
  const ofType = typePeriod(subcategory);

  // the latest props, for answers that arrive later
  const live = useRef({});
  live.current = { value, onChange, onAmount };
  const set = (patch) => live.current.onChange({ ...live.current.value, ...patch });

  const blank = (choice) => ({
    phone: ph, choice, details: {}, label: "", billDate: "", months: due.type === "period" ? ofType || due.choices[0] : null, nextDue: "", remindOk: false,
  });
  const fromAccount = (a) => ({
    ...blank(a.id),
    details: a.details || {},
    label: a.label || "",
    remindOk: !!a.remind_ok,
    billDate: a.bill_date || "",
    months: due.type === "period" ? ofType || a.period_months || due.choices[0] : null,
  });

  // The bills saved for this mobile number. What staff already typed for a new one is kept.
  useEffect(() => {
    const settle = (list) => {
      setAccounts(list);
      const now = live.current.value;
      if (now?.choice && now.phone === ph) return; // already chosen for this number (back from another tab)
      const typed = now?.choice === "new" && Object.values(now.details || {}).some(Boolean);
      if (typed) return;
      const pick = list.find((a) => a.id === Number(wanted)) || (list.length === 1 ? list[0] : null);
      if (pick) live.current.onChange(fromAccount(pick));
      else if (list.length) live.current.onChange(blank(null));
      else if (now?.choice !== "skip") live.current.onChange(blank("new"));
    };
    setFailed(false);
    if (ph.length !== 10) {
      settle([]);
      return undefined;
    }
    const stop = new AbortController();
    const wait = setTimeout(() => {
      savedBills(service.id, ph, stop.signal)
        .then((d) => !stop.signal.aborted && settle(d.accounts))
        .catch(() => {
          if (stop.signal.aborted) return;
          setFailed(true);
          settle([]);
        });
    }, 250);
    return () => { clearTimeout(wait); stop.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service.id, ph, wanted]);

  // The type "1 Year Payment" sets the period
  useEffect(() => {
    if (due.type === "period" && ofType && live.current.value && live.current.value.months !== ofType) set({ months: ofType, nextDue: "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ofType]);

  // The amount staff already looked up for this bill. Choosing another type resets the fee, so again then.
  const account = accounts.find((a) => a.id === value?.choice) || null;
  useEffect(() => {
    const key = `${account?.id}:${subcategory?.id}`;
    if (!account?.amount || value.filled === key) return; // once, so a corrected fee stays
    set({ filled: key });
    live.current.onAmount?.(Number(account.amount));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id, subcategory?.id]);

  // A new bill whose number is already saved, perhaps under another phone
  const identifying = fields.filter((f) => f.type !== "phone");
  const number = value?.choice === "new" && identifying.every((f) => value.details?.[f.key]?.trim()) ? billNumber(fields, value.details) : "";
  useEffect(() => {
    setTwin(null);
    if (!number) return undefined;
    const stop = new AbortController();
    const wait = setTimeout(() => {
      findBill(service.id, live.current.value.details, ph, stop.signal)
        .then((d) => !stop.signal.aborted && setTwin(d.match))
        .catch(() => {}); // the server joins the same bill anyway
    }, 500);
    return () => { clearTimeout(wait); stop.abort(); };
     
  }, [number, service.id, ph]);

  if (!value) return null;
  const follow = !!value.choice && value.choice !== "skip";
  const next = nextPeriod(due, { today, billDate: value.billDate, months: value.months, paidUntil: (account || twin)?.paid_until });
  const periods = due.type === "period"
    ? [...new Set([...due.choices, ofType, Number(value.months)].filter(Boolean))].sort((a, b) => a - b)
    : [];
  const missing = fields.filter((f) => !value.details?.[f.key]?.trim());

  const option = (choice, title, sub, onPick) => (
    <label key={choice} className={tile(value.choice === choice)}>
      <input type="radio" name={`${uid}-which`} className="sr-only" checked={value.choice === choice} onChange={onPick} />
      <span className="text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">{title}</span>
      {sub && <span className="text-sm text-slate-600 [overflow-wrap:anywhere]">{sub}</span>}
    </label>
  );

  const detailsNote = twin && !twin.samePhone
    ? `This bill is already saved for ${twin.name} (phone ending ${twin.phoneEnd}). Saving moves it to the customer on this entry.`
    : twin ? "This bill is already saved for this customer. The entry will be added to it."
    : missing.length ? `Without the ${inWords(missing.map((f) => lowerFirst(f.label)), "and")}, this bill waits under Details missing.`
    : account ? "Saved from last time. Correct them here if something changed."
    : "Saved for this customer, so nobody types them again.";

  const dateNote = due.type === "after_bill"
    ? value.billDate ? `${monthsText(due.months)} from the bill date, not from today.` : "Counted from today. Add the bill date for the right day."
    : value.nextDue && value.nextDue !== next.date ? "Date changed by hand."
    : `${next.from ? `Counted from the old end date, ${longDate(next.from)}, so no days are lost by paying early. ` : due.type === "period" ? "Counted from today. " : ""}Change it if the receipt says otherwise.`;

  return (
    <fieldset className={`min-w-0 rounded-xl border bg-slate-50 p-3 sm:p-4 ${showError && !value.choice ? "border-red-500" : "border-slate-300"}`}>
      <legend className="px-1 text-sm font-semibold text-slate-900">Which {service.name} is this?</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {accounts.map((a) => {
          const no = billNumber(fields, a.details) || "Details not saved yet";
          return option(a.id, a.label || no, a.label ? no : a.paid_until ? `Paid until ${longDate(a.paid_until)}` : null, () => onChange(fromAccount(a)));
        })}
        {option("new", accounts.length ? "A different one" : "Save this bill", "Type its details", () => onChange(blank("new")))}
        {option("skip", "Don't save it", "One time only, no reminders", () => onChange(blank("skip")))}
      </div>
      {failed && <p className="mt-2 text-sm text-amber-900">Couldn't check the bills saved for this customer. You can type the details again: Sahayi joins the same bill.</p>}
      {showError && !value.choice && <p className="mt-2 text-sm text-red-700">Choose one of these.</p>}

      {follow && (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {fields.map((f) => (
              <div key={f.key}>
                <label htmlFor={`${uid}-${f.key}`} className={labelCls}>{f.label}</label>
                <input
                  id={`${uid}-${f.key}`}
                  type={f.type === "phone" ? "tel" : "text"}
                  inputMode={f.type === "phone" ? "tel" : undefined}
                  autoComplete="off"
                  maxLength={100}
                  value={value.details?.[f.key] || ""}
                  onChange={(e) => set({ details: { ...value.details, [f.key]: e.target.value } })}
                  className={control}
                />
              </div>
            ))}
            <div>
              <label htmlFor={`${uid}-label`} className={labelCls}>Name for this bill <span className="font-normal text-slate-600">(optional)</span></label>
              <input id={`${uid}-label`} autoComplete="off" maxLength={40} placeholder="Home, shop…" value={value.label || ""} onChange={(e) => set({ label: e.target.value })} className={control} />
            </div>
          </div>
          <p className="text-sm text-slate-600">{detailsNote}</p>
          {isKsebBill(service.name, fields) && (
            <FetchKsebBill
              consumer={value.details?.consumer_number}
              mobile={value.details?.registered_mobile}
              onBill={(b) => {
                set({ billDate: b.billDate });
                if (b.payable > 0) onAmount?.(b.payable);
              }}
            />
          )}

          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
            {due.type === "after_bill" && (
              <>
                <div>
                  <label htmlFor={`${uid}-date`} className={labelCls}>Bill date (on the bill)</label>
                  <input id={`${uid}-date`} type="date" max={today} value={value.billDate || ""} onChange={(e) => set({ billDate: e.target.value })} className={control} />
                </div>
                <div className="pb-1">
                  <p className="text-sm text-slate-600">Next bill expected</p>
                  <p className="text-base font-semibold text-slate-900">{longDate(next.date)}</p>
                </div>
              </>
            )}
            {due.type === "period" && (
              <div>
                <label htmlFor={`${uid}-months`} className={labelCls}>Paying for</label>
                <select id={`${uid}-months`} value={value.months || ""} onChange={(e) => set({ months: Number(e.target.value), nextDue: "" })} className={control}>
                  {periods.map((n) => <option key={n} value={n}>{monthsText(n)}</option>)}
                </select>
              </div>
            )}
            {due.type !== "after_bill" && (
              <div>
                <label htmlFor={`${uid}-until`} className={labelCls}>Paid until</label>
                <input id={`${uid}-until`} type="date" min={today} value={value.nextDue || next.date} onChange={(e) => set({ nextDue: e.target.value })} className={control} />
              </div>
            )}
          </div>
          <p className="text-sm text-slate-600">{dateNote}</p>

          <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-slate-900">
            <input type="checkbox" checked={!!value.remindOk} onChange={(e) => set({ remindOk: e.target.checked })} className="h-5 w-5 shrink-0 rounded border-slate-400 text-navy-700 focus:ring-navy-500" />
            Customer agrees to bill reminders on WhatsApp
          </label>
        </div>
      )}
    </fieldset>
  );
}
