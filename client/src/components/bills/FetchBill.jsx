// "Fetch bill" from the biller's website: its CAPTCHA picture is shown here, staff type the letters,
// and the amount comes back (from KSEB with its dates). Staff check it before saving.
// (server/utils/billSites.js)

import React, { useEffect, useId, useRef, useState } from "react";
import { FiDownloadCloud, FiFileText, FiRefreshCw } from "react-icons/fi";
import { billError, getFetched, refreshCaptcha, startFetch } from "@/services/billsApi";
import { SITES, digits10, identifying, longDate } from "@/utils/bills";

const control =
  "min-h-[44px] w-full rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30 sm:text-sm";
const button =
  "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60";
const rupees = (n) => `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

// What each site needs besides the CAPTCHA, or why it can't be asked yet
const NEEDS = {
  kseb: (v) => (v.number.replace(/\D/g, "").length === 13 && digits10(v.mobile).length === 10 ? "" : "Needs the 13-digit consumer number and the mobile number registered with KSEB."),
  knrk: (v) => (v.number && v.dob ? "" : "Needs the member number and the date of birth."),
  motor: (v) => (v.number ? "" : "Needs the vehicle number, or the worker's employee code."),
};

/**
 * site: a key of SITES.  fields, details: the bill's saved details.
 * settledOn: the last bill's date, or the day it was paid here. A bill from then or before is not a new one.
 * children: shown beside the button, such as a link to the website.
 * onBill({ payable, billDate, dueDate, total, old }): the bill was read. Only KSEB gives dates.
 */
export default function FetchBill({ site, fields, details, settledOn = null, onBill, children }) {
  const uid = useId();
  const [open, setOpen] = useState(null); // { session, captcha }
  const [letters, setLetters] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null); // { bill, url }
  const input = useRef(null);

  const name = SITES[site];
  const ofType = (type) => details?.[fields.find((f) => f.type === type)?.key] || "";
  const values = { number: String(details?.[identifying(fields)[0]?.key] || "").trim(), mobile: ofType("phone"), dob: ofType("date") };
  // The motor fund asks owners for a vehicle number (KL 55 A 1234) and workers for an employee code
  const [picked, setPicked] = useState(null);
  const as = picked || (/^[a-z]{2}[\s-]?\d{1,2}[\s-]?[a-z]{0,3}[\s-]?\d{1,4}$/i.test(values.number) ? "owner" : "worker");

  // Other details are another bill
  useEffect(() => {
    setOpen(null);
    setResult(null);
    setError("");
  }, [site, as, values.number, values.mobile, values.dob]);
  useEffect(() => () => { if (result?.url) URL.revokeObjectURL(result.url); }, [result]);
  useEffect(() => { if (open?.captcha) input.current?.focus(); }, [open?.captcha]);

  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError(billError(err));
      const next = err.response?.data?.captcha;
      if (next) setOpen((o) => o && { ...o, captcha: next });
      else if (err.response?.status === 410) setOpen(null);
    } finally {
      setBusy(false);
      setLetters("");
    }
  };
  const start = () => run(async () => { setResult(null); setOpen(await startFetch(site)); });
  const another = () => run(async () => { const d = await refreshCaptcha(open.session); setOpen((o) => ({ ...o, ...d })); });
  const get = () => letters.trim() && !busy && run(async () => {
    const { bill, pdf } = await getFetched({ session: open.session, ...values, as, captcha: letters.trim() });
    const bytes = pdf && Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0));
    setResult({ bill, url: bytes ? URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })) : null });
    setOpen(null);
    if (bill) onBill?.({ ...bill, old: isOld(bill) });
  });

  const isOld = (bill) => !!settledOn && !!bill.billDate && bill.billDate <= settledOn;
  const needs = NEEDS[site]?.(values);
  const b = result?.bill;
  const said = !b ? (result?.url ? "The bill came, but Sahayi couldn't read it. Open it and type the amount and dates." : `${name} answered, but Sahayi couldn't read the amount. Open the website to see it.`)
    : site === "kseb"
      ? b.payable <= 0 ? `Nothing to pay: the bill of ${longDate(b.billDate)}${b.total ? ` (${rupees(b.total)})` : ""} is already paid.`
      : isOld(b) ? `No new bill is out yet. KSEB still shows the one of ${longDate(b.billDate)}, with ${rupees(b.payable)} to pay.`
      : `${rupees(b.payable)} to pay by ${longDate(b.dueDate)}. Bill date ${longDate(b.billDate)}.`
    : b.payable <= 0 ? `${name} shows nothing pending today.`
    : `${rupees(b.payable)} to pay${b.fine > 0 ? `, with a penalty of ${rupees(b.fine)}` : ""}${b.until ? `, up to ${b.until}` : ""}.`;

  return (
    <div className="space-y-3 rounded-xl border border-slate-300 bg-slate-50 p-3">
      {site === "motor" && !open && (
        <fieldset className="flex flex-wrap items-center gap-x-5">
          <legend className="text-sm font-medium text-slate-800">Who pays?</legend>
          {[["owner", "Vehicle owner"], ["worker", "Worker"]].map(([k, text]) => (
            <label key={k} className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-slate-900">
              <input type="radio" name={`${uid}-as`} checked={as === k} onChange={() => setPicked(k)} className="h-5 w-5 border-slate-400 text-navy-700 focus:ring-navy-500" />
              {text}
            </label>
          ))}
        </fieldset>
      )}
      {!open && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={start} disabled={busy || !!needs} className={button}>
            <FiDownloadCloud className="h-4 w-4" aria-hidden="true" /> {busy ? "Opening the website…" : result ? "Fetch again" : `Fetch from ${name}`}
          </button>
          {result?.url && <a href={result.url} target="_blank" rel="noreferrer" className={button}><FiFileText className="h-4 w-4" aria-hidden="true" /> View the bill</a>}
          {children}
          {needs && <p className="text-sm text-slate-600">{needs}</p>}
        </div>
      )}

      {open && (
        <div>
          <label htmlFor={`${uid}-letters`} className="mb-2 block text-sm font-medium text-slate-800">Type the letters in {name}'s picture</label>
          <div className="flex items-center gap-2">
            <img src={open.captcha} alt={`${name}'s CAPTCHA`} className="h-11 rounded-lg border border-slate-300 bg-white" />
            <button type="button" onClick={another} disabled={busy} aria-label="Show another picture" className={`${button} px-3`}>
              <FiRefreshCw className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="mt-2 flex gap-2">
            {/* not a form: this also stands inside the entry forms */}
            <input
              id={`${uid}-letters`}
              ref={input}
              value={letters}
              maxLength={10}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => setLetters(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                get();
              }}
              className={control}
            />
            <button type="button" onClick={get} disabled={busy || !letters.trim()} className="min-h-[44px] shrink-0 rounded-xl bg-navy-700 px-4 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60">
              {busy ? "Fetching…" : "Get bill"}
            </button>
          </div>
        </div>
      )}

      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {result && (
        <p role="status" className="text-sm text-slate-800">{said}</p>
      )}
    </div>
  );
}
