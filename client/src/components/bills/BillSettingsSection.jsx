// Service Management: is this service an application, or a bill that comes back every period?
// One type of a bill (a welfare fund among several) can have its own details and website to fetch from.
// For a bill: the details kept for each customer, how the next date is worked out, and when it
// shows under Ready to remind.

import React, { useEffect, useState } from "react";
import { toast } from "react-toastify";
import { FiEdit2, FiRepeat, FiX } from "react-icons/fi";
import { billError, saveBillSettings, saveTypeBillSettings } from "@/services/billsApi";
import { SITES, describeDue, isBillService, monthsText } from "@/utils/bills";
import { MONTHS } from "@/utils/expiryRules";

const control =
  "min-h-[44px] w-full rounded-lg border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30 sm:text-sm";
const labelCls = "mb-1 block text-sm font-medium text-slate-800";
const PERIODS = [1, 3, 6, 12, 24, 36, 60];
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const sorted = (list) => [...new Set(list)].sort((a, b) => a - b);

/** subcategory: set for one type's own bill details. Nothing is shown for a type of an application. */
export default function BillSettingsSection({ service, subcategory = null, canEdit = true, onSaved }) {
  const [editing, setEditing] = useState(false);
  if (subcategory && !isBillService(service)) return null;
  const s = subcategory ? subcategory.bill_settings : service.bill_settings;
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className={`flex items-center gap-1.5 font-semibold uppercase tracking-wide text-slate-500 ${subcategory ? "text-[11px]" : "text-xs"}`}>
          <FiRepeat className="h-3.5 w-3.5" /> {subcategory ? "Bill details" : "Kind of service"}
        </h3>
        {canEdit && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            aria-label={subcategory ? `Change the bill details of ${subcategory.name}` : `Change the kind of service of ${service.name}`}
            className="inline-flex items-center gap-1 text-xs font-medium text-navy-700 hover:underline"
          >
            <FiEdit2 className="h-3.5 w-3.5" /> Change
          </button>
        )}
      </div>
      {subcategory && !s ? (
        <p className="text-xs text-slate-500">Same as the service.</p>
      ) : isBillService(service) ? (
        <p className="text-xs leading-relaxed text-slate-700">
          {!subcategory && <span className="font-semibold">Bill or renewal. </span>}Saves {s.fields.map((f) => f.label).join(", ")}.{" "}
          {s.due.type === "period" ? `Paid for ${describeDue(s.due)} at a time.` : `${describeDue(s.due)}.`}
          {SITES[s.site] && ` The amount can be fetched from ${SITES[s.site]}.`}
        </p>
      ) : (
        <p className="text-xs leading-relaxed text-slate-700"><span className="font-semibold">Application.</span> Moves through statuses, then ends.</p>
      )}
      {editing && (
        <Editor
          service={service}
          subcategory={subcategory}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onSaved?.();
          }}
        />
      )}
    </section>
  );
}

function Editor({ service, subcategory, onClose, onSaved }) {
  const old = subcategory?.bill_settings || service.bill_settings;
  const title = subcategory ? `${service.name} · ${subcategory.name}` : service.name;
  // a service: "application" or "bill".  a type: "same" as its service, or a "bill" of its own
  const [kind, setKind] = useState(subcategory ? (subcategory.bill_settings ? "bill" : "same") : isBillService(service) ? "bill" : "application");
  const [fields, setFields] = useState(old?.fields || []);
  const [draft, setDraft] = useState("");
  const [type, setType] = useState(old?.due?.type || "period");
  const [months, setMonths] = useState(old?.due?.months || 2);
  const [date, setDate] = useState({ month: old?.due?.month || 3, day: old?.due?.day || 31 });
  const [choices, setChoices] = useState(old?.due?.choices || [3, 6, 12]);
  const [remindDays, setRemindDays] = useState(old?.remindDays || 10);
  const [site, setSite] = useState(old?.site || "");
  const [nameMl, setNameMl] = useState(old?.nameMl || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const add = () => {
    const label = draft.trim();
    if (!label) return;
    if (fields.some((f) => same(f.label, label))) {
      setError(`"${label}" is in the list already.`);
      return;
    }
    setFields((l) => [...l, { label }]);
    setDraft("");
    setError("");
  };

  const save = async (e) => {
    e.preventDefault();
    setError("");
    // a detail that was typed but not added yet counts too
    const list = draft.trim() && !fields.some((f) => same(f.label, draft)) ? [...fields, { label: draft.trim() }] : fields;
    const due = type === "after_bill" ? { type, months } : type === "yearly" ? { type, ...date } : { type, choices };
    setBusy(true);
    try {
      const settings = kind === "bill" ? { fields: list, due, remindDays, maxReminders: old?.maxReminders ?? 2, nameMl, site: site || null } : null;
      if (subcategory) await saveTypeBillSettings(service.id, subcategory.id, settings);
      else await saveBillSettings(service.id, kind, settings);
      toast.success(`${title} saved`);
      onSaved();
    } catch (err) {
      setError(billError(err));
      setBusy(false);
    }
  };

  const kindTile = (value, title, text) => (
    <label className={`flex min-h-[64px] cursor-pointer flex-col justify-center rounded-xl border-2 px-4 py-2 focus-within:ring-2 focus-within:ring-navy-500/40 ${kind === value ? "border-navy-700" : "border-slate-300 hover:border-slate-400"}`}>
      <input type="radio" name="service-kind" className="sr-only" checked={kind === value} onChange={() => setKind(value)} />
      <span className="text-sm font-semibold text-slate-900">{title}</span>
      <span className="text-sm text-slate-600">{text}</span>
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-3" role="dialog" aria-modal="true" aria-label={`${subcategory ? "Bill details" : "Kind of service"}: ${title}`}>
      <form onSubmit={save} className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3">
          <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-11 w-11 place-items-center rounded-lg text-slate-600 hover:bg-slate-100">
            <FiX className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-slate-900">{subcategory ? "Which bill details does this type use?" : "What kind of service is it?"}</legend>
            {subcategory ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {kindTile("same", "Same as the service", "Uses what is set for the whole service")}
                {kindTile("bill", "Its own", "Its own details, dates and website")}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {kindTile("application", "Application", "Moves through statuses, then ends")}
                {kindTile("bill", "Bill or renewal", "Comes back every period")}
              </div>
            )}
          </fieldset>

          {kind === "same" ? (
            <p className="text-sm text-slate-700">
              Saves {service.bill_settings.fields.map((f) => f.label).join(", ")}.
              {SITES[service.bill_settings.site] && ` The amount can be fetched from ${SITES[service.bill_settings.site]}.`}
              {subcategory.bill_settings && " Bills saved for this type keep what was typed, but details the service doesn't have no longer show."}
            </p>
          ) : kind === "application" ? (
            <p className="text-sm text-slate-700">
              New entries go to Track Service with their statuses.
              {isBillService(service) && " The bills saved for this service leave Bills & Renewals. They come back if you change it to a bill again."}
            </p>
          ) : (
            <>
              <div>
                <h3 className="mb-2 text-sm font-semibold text-slate-900">Details saved for each customer</h3>
                <ul className="space-y-2">
                  {fields.map((f, i) => (
                    <li key={f.key || f.label} className="flex min-h-[44px] items-center justify-between gap-3 rounded-lg border border-slate-200 pl-3 pr-1 text-sm text-slate-900">
                      <span>{f.label}</span>
                      <button type="button" onClick={() => setFields((l) => l.filter((_, j) => j !== i))} aria-label={`Remove ${f.label}`} className="min-h-[40px] rounded-lg px-3 text-sm font-medium text-slate-600 hover:bg-slate-100">
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex gap-2">
                  <input
                    value={draft}
                    maxLength={60}
                    aria-label="New detail"
                    placeholder="Another detail, such as Ward"
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      e.preventDefault();
                      add();
                    }}
                    className={control}
                  />
                  <button type="button" onClick={add} className="min-h-[44px] shrink-0 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-800 hover:bg-slate-50">Add detail</button>
                </div>
                <p className="mt-2 text-sm text-slate-600">Entries with the same details are the same bill. Mobile numbers and dates of birth don't count for that.</p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="bs-due" className={labelCls}>Next due date</label>
                  <select id="bs-due" value={type} onChange={(e) => setType(e.target.value)} className={control}>
                    <option value="after_bill">A set time after the bill date</option>
                    <option value="yearly">Same date every year</option>
                    <option value="period">End of the period paid for</option>
                  </select>
                </div>
                {type === "after_bill" && (
                  <div>
                    <label htmlFor="bs-months" className={labelCls}>How long after</label>
                    <select id="bs-months" value={months} onChange={(e) => setMonths(Number(e.target.value))} className={control}>
                      {sorted([1, 2, 3, 4, 6, 12, months]).map((n) => <option key={n} value={n}>{monthsText(n)}</option>)}
                    </select>
                  </div>
                )}
                {type === "yearly" && (
                  <div className="grid grid-cols-[5.5rem_1fr] gap-2">
                    <div>
                      <label htmlFor="bs-day" className={labelCls}>Day</label>
                      <input id="bs-day" type="number" min="1" max="31" value={date.day || ""} onChange={(e) => setDate((d) => ({ ...d, day: Number(e.target.value) }))} className={control} />
                    </div>
                    <div>
                      <label htmlFor="bs-month" className={labelCls}>Month</label>
                      <select id="bs-month" value={date.month} onChange={(e) => setDate((d) => ({ ...d, month: Number(e.target.value) }))} className={control}>
                        {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                      </select>
                    </div>
                  </div>
                )}
                {type !== "after_bill" && (
                  <div>
                    <label htmlFor="bs-days" className={labelCls}>Show under Ready to remind</label>
                    <select id="bs-days" value={remindDays} onChange={(e) => setRemindDays(Number(e.target.value))} className={control}>
                      {sorted([5, 7, 10, 15, 30, 45, 60, remindDays]).map((n) => <option key={n} value={n}>{n} days before</option>)}
                    </select>
                  </div>
                )}
              </div>

              {type === "period" && (
                <fieldset>
                  <legend className={labelCls}>Periods staff can choose</legend>
                  <div className="flex flex-wrap gap-x-5">
                    {sorted([...PERIODS, ...choices]).map((n) => (
                      <label key={n} className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-slate-900">
                        <input
                          type="checkbox"
                          checked={choices.includes(n)}
                          onChange={(e) => setChoices((l) => (e.target.checked ? [...l, n] : l.filter((x) => x !== n)))}
                          className="h-5 w-5 rounded border-slate-400 text-navy-700 focus:ring-navy-500"
                        />
                        {monthsText(n)}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              <div>
                <label htmlFor="bs-ml" className={labelCls}>Name in Malayalam reminders <span className="font-normal text-slate-600">(optional)</span></label>
                <input id="bs-ml" lang="ml" maxLength={60} placeholder="ഭൂനികുതി" value={nameMl} onChange={(e) => setNameMl(e.target.value)} className={control} />
              </div>

              <div>
                <label htmlFor="bs-site" className={labelCls}>Fetch the amount from</label>
                <select id="bs-site" value={site} onChange={(e) => setSite(e.target.value)} className={control}>
                  <option value="">No website: staff open it themselves</option>
                  {Object.entries(SITES).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
                </select>
                <p className="mt-1 text-sm text-slate-600">
                  {site === "kseb" ? "Uses the consumer number and the registered mobile. Staff type KSEB's letters."
                    : site === "knrk" ? "Uses the member number and a detail named Date of birth. Staff type KNRK's letters."
                    : site === "motor" ? "Uses the first detail: a vehicle number for owners, an employee code for workers. Staff type the website's letters."
                    : "Bills & Renewals shows a button that opens this service's website."}
                </p>
              </div>

              <p className="text-sm text-slate-600">
                Staff can remind with or without an amount.{" "}
                Customer Relations staff do this work in Bills &amp; Renewals. Supervisors and admins can too.
              </p>
            </>
          )}
          {error && <p role="alert" className="rounded-lg bg-red-100 px-3 py-2 text-sm text-red-900">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <button type="button" onClick={onClose} className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-sm font-medium text-slate-800 hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={busy} className="min-h-[44px] rounded-xl bg-navy-700 px-5 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60">{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </div>
  );
}
