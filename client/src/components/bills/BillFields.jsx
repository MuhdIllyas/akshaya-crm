// Which bill is this entry for? Shown in both entry forms when the service is a bill (KSEB, tax,
// welfare payment). Offers the bills already saved for the customer's mobile number, or asks for a
// new one's own details and nothing else. Looking a bill up and telling the customer happen in
// Bills & Renewals. See utils/bills.js for the value's shape.

import React, { useEffect, useId, useRef, useState } from "react";
import { findBill, savedBills } from "@/services/billsApi";
import { todayIST } from "@/utils/dates";
import { billDetails, billNumber, digits10, identifying, inWords, longDate, lowerFirst, monthsText, nextPeriod, sameBillType, typePeriod } from "@/utils/bills";

const control =
  "min-h-[44px] w-full rounded-lg border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30 sm:text-sm";
const labelCls = "mb-1 block text-sm font-medium text-slate-800";
const columns = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))]"; // the form's column can be narrow on a wide screen
const check = "h-5 w-5 shrink-0 rounded border-slate-400 text-navy-700 focus:ring-navy-500";
const tile = (on) =>
  `flex min-h-[56px] cursor-pointer flex-col justify-center rounded-xl border-2 bg-white px-3 py-2 text-left focus-within:ring-2 focus-within:ring-navy-500/40 ${on ? "border-navy-700" : "border-slate-300 hover:border-slate-400"}`;

/**
 * service: the chosen one, as it is for the chosen type (serviceForType).  subcategory: the type.  phone: the customer's mobile.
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
  const [open, setOpen] = useState({}); // what staff chose to correct: { details: account id, date: true }
  const today = todayIST();
  const ofType = typePeriod(subcategory);

  // the latest props, for answers that arrive later
  const live = useRef({});
  live.current = { value, onChange, onAmount };
  const set = (patch) => live.current.onChange({ ...live.current.value, ...patch });

  const type = service.billType; // set when the type has its own details, and so its own bills
  const blank = (choice) => ({
    billType: type, phone: ph, choice, details: {}, own: {}, label: "", months: due.type === "period" ? ofType || due.choices[0] : null, nextDue: "", remindOk: false,
  });
  const fromAccount = (a) => ({
    ...blank(a.id),
    details: a.details || {},
    own: Object.fromEntries(fields.filter((f) => f.type === "phone").map((f) => [f.key, !!a.details?.[f.key] && digits10(a.details[f.key]) !== ph])),
    label: a.label || "",
    remindOk: !!a.remind_ok,
    months: due.type === "period" ? ofType || a.period_months || due.choices[0] : null,
  });

  // The bills saved for this mobile number. What staff already typed for a new one is kept.
  useEffect(() => {
    const settle = (list) => {
      setAccounts(list);
      const now = sameBillType(service, live.current.value) ? live.current.value : null; // not typed for another type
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
      savedBills(service.id, type, ph, stop.signal)
        .then((d) => !stop.signal.aborted && settle(d.accounts))
        .catch(() => {
          if (stop.signal.aborted) return;
          setFailed(true);
          settle([]);
        });
    }, 250);
    return () => { clearTimeout(wait); stop.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service.id, type, ph, wanted]);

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
  const number = value?.choice === "new" && identifying(fields).every((f) => value.details?.[f.key]?.trim()) ? billNumber(fields, value.details) : "";
  useEffect(() => {
    setTwin(null);
    if (!number) return undefined;
    const stop = new AbortController();
    const wait = setTimeout(() => {
      findBill(service.id, type, live.current.value.details, ph, stop.signal)
        .then((d) => !stop.signal.aborted && setTwin(d.match))
        .catch(() => {}); // the server joins the same bill anyway
    }, 500);
    return () => { clearTimeout(wait); stop.abort(); };
     
  }, [number, service.id, type, ph]);

  if (!value || !sameBillType(service, value)) return null;
  const follow = !!value.choice && value.choice !== "skip";
  const next = nextPeriod(due, { today, months: value.months, paidUntil: (account || twin)?.paid_until });
  const periods = due.type === "period"
    ? [...new Set([...due.choices, ofType, Number(value.months)].filter(Boolean))].sort((a, b) => a - b)
    : [];
  const details = billDetails(service, value, phone);
  // the customer's phone is asked for at the top of the form
  const missing = fields.filter((f) => !details[f.key]?.trim() && (f.type !== "phone" || value.own?.[f.key]));
  // by what is saved, not by what is typed: the boxes must not close on the first character
  const unsaved = !!account && fields.some((f) => f.type !== "phone" && !account.details?.[f.key]?.trim());
  const typing = !account || unsaved || open.details === account.id;
  const hasOthers = accounts.length > (account ? 1 : 0); // a name tells two bills apart

  const option = (choice, title, sub, onPick) => (
    <label key={choice} className={tile(value.choice === choice)}>
      <input type="radio" name={`${uid}-which`} className="sr-only" checked={value.choice === choice} onChange={onPick} />
      <span className="text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">{title}</span>
      {sub && <span className="text-sm text-slate-600 [overflow-wrap:anywhere]">{sub}</span>}
    </label>
  );

  const missingNote = (list) =>
    !list.length ? ""
    : due.type !== "after_bill" ? "Type what the customer has with them. The rest can be added later."
    : `Without the ${inWords(list.map((f) => lowerFirst(f.label)), "and")}, this bill waits under Details missing.`;
  // The longest this note gets. Its space is kept, so nothing below moves under the mouse while typing.
  const longestNote = missingNote(fields.filter((f) => f.type !== "phone" || value.own?.[f.key]));
  const detailsNote = twin && !twin.samePhone
    ? `Already saved for ${twin.name} (phone ending ${twin.phoneEnd}). Saving moves it to this customer.`
    : twin ? "Already saved for this customer. The entry will be added to it."
    : missingNote(missing);

  const dateNote = !next ? ""
    : value.nextDue && value.nextDue !== next.date ? "Date changed by hand."
    : next.from ? `Counted from the old end date, ${longDate(next.from)}.`
    : due.type === "yearly" ? "The same day every year." : "Counted from today.";
  const link = "min-h-[44px] text-left text-sm font-medium text-navy-700 hover:underline";

  return (
    <fieldset className={`min-w-0 rounded-xl border bg-slate-50 p-3 sm:p-4 ${showError && !value.choice ? "border-red-500" : "border-slate-300"}`}>
      <legend className="px-1 text-sm font-semibold text-slate-900">{accounts.length ? `Which ${service.name} is this?` : `${service.name} details`}</legend>
      {accounts.length > 0 && (
        <div className={`${columns} gap-2`}>
          {accounts.map((a) => {
            const no = billNumber(fields, a.details) || "Details not saved yet";
            return option(a.id, a.label || no, a.label ? no : a.paid_until ? `Paid until ${longDate(a.paid_until)}` : null, () => onChange(fromAccount(a)));
          })}
          {option("new", "A different one", "Type its details", () => onChange(blank("new")))}
          {option("skip", "Don't save it", "One time only, no reminders", () => onChange(blank("skip")))}
        </div>
      )}
      {failed && <p className="mt-2 text-sm text-amber-900">Couldn't check the bills saved for this customer. You can type the details again: Sahayi joins the same bill.</p>}
      {showError && !value.choice && <p className="mt-2 text-sm text-red-700">Choose one of these.</p>}
      {!accounts.length && value.choice === "skip" && (
        <div className="flex flex-wrap items-center gap-x-4">
          <p className="text-sm text-slate-700">One time only: this bill is not saved, and there are no reminders.</p>
          <button type="button" onClick={() => onChange(blank("new"))} className={link}>Save it instead</button>
        </div>
      )}

      {follow && (
        <div className={`space-y-3 ${accounts.length ? "mt-3" : ""}`}>
          {typing && (
            <div className={`${columns} gap-3`}>
              {fields.map((f) => {
                const isPhone = f.type === "phone";
                const own = !!value.own?.[f.key];
                const input = (
                  <input
                    id={`${uid}-${f.key}`}
                    type={isPhone ? "tel" : f.type === "date" ? "date" : "text"}
                    max={f.type === "date" ? today : undefined}
                    inputMode={isPhone ? "tel" : undefined}
                    autoComplete="off"
                    maxLength={100}
                    value={value.details?.[f.key] || ""}
                    onChange={(e) => set({ details: { ...value.details, [f.key]: e.target.value } })}
                    className={control}
                  />
                );
                if (!isPhone) return <div key={f.key}><label htmlFor={`${uid}-${f.key}`} className={labelCls}>{f.label}</label>{input}</div>;
                return (
                  <div key={f.key}>
                    {own ? <label htmlFor={`${uid}-${f.key}`} className={labelCls}>{f.label}</label> : <p className={labelCls}>{f.label}</p>}
                    {own && input}
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-slate-900">
                      <input
                        type="checkbox"
                        checked={!own}
                        onChange={(e) => set({ own: { ...value.own, [f.key]: !e.target.checked }, details: { ...value.details, [f.key]: "" } })}
                        className={check}
                      />
                      Same as the customer's phone
                    </label>
                  </div>
                );
              })}
              {(hasOthers || account?.label) && (
                <div>
                  <label htmlFor={`${uid}-label`} className={labelCls}>Name for this bill <span className="font-normal text-slate-600">(optional)</span></label>
                  <input id={`${uid}-label`} autoComplete="off" maxLength={40} placeholder="Home, shop…" value={value.label || ""} onChange={(e) => set({ label: e.target.value })} className={control} />
                </div>
              )}
            </div>
          )}
          {typing && (
            <div className="grid min-h-10 text-sm text-slate-600 [&>p]:col-start-1 [&>p]:row-start-1">
              <p aria-hidden="true" className="invisible">{longestNote}</p>
              <p role="status">{detailsNote}</p>
            </div>
          )}

          {due.type === "period" && !ofType && (
            <div>
              <label htmlFor={`${uid}-months`} className={labelCls}>Paying for</label>
              <select id={`${uid}-months`} value={value.months || ""} onChange={(e) => set({ months: Number(e.target.value), nextDue: "" })} className={control}>
                {periods.map((n) => <option key={n} value={n}>{monthsText(n)}</option>)}
              </select>
            </div>
          )}
          {next && (open.date ? (
            <div>
              <label htmlFor={`${uid}-until`} className={labelCls}>Paid until</label>
              <input id={`${uid}-until`} type="date" min={today} value={value.nextDue || next.date} onChange={(e) => set({ nextDue: e.target.value })} className={control} />
            </div>
          ) : (
            <p className="flex flex-wrap items-center gap-x-3 text-sm text-slate-700">
              <span>Paid until <strong className="font-semibold text-slate-900">{longDate(value.nextDue || next.date)}</strong></span>
              <button type="button" onClick={() => setOpen((o) => ({ ...o, date: true }))} className={link}>Change</button>
            </p>
          ))}
          {dateNote && <p className="text-sm text-slate-600">{dateNote}</p>}

          <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-slate-900">
            <input type="checkbox" checked={!!value.remindOk} onChange={(e) => set({ remindOk: e.target.checked })} className={check} />
            Customer agrees to bill reminders on WhatsApp
          </label>

          {!typing && <button type="button" onClick={() => setOpen((o) => ({ ...o, details: account.id }))} className={link}>Correct the details</button>}
          {!accounts.length && <button type="button" onClick={() => onChange(blank("skip"))} className={link}>Don't save this bill (one time only)</button>}
        </div>
      )}
    </fieldset>
  );
}
