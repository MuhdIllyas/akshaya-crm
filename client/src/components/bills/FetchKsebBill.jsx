// "Fetch bill" for a KSEB bill: KSEB's CAPTCHA picture is shown here, staff type the letters, and
// the amount and dates come back. Staff check them before saving. (server/utils/ksebBill.js)

import React, { useEffect, useId, useRef, useState } from "react";
import { FiDownloadCloud, FiFileText, FiRefreshCw } from "react-icons/fi";
import { billError, getKsebBill, refreshKsebCaptcha, startKsebFetch } from "@/services/billsApi";
import { digits10, longDate } from "@/utils/bills";

const control =
  "min-h-[44px] w-full rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30 sm:text-sm";
const button =
  "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60";
const rupees = (n) => `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/**
 * consumer, mobile: the bill's saved details.
 * settledOn: the last bill's date, or the day it was paid here. A bill from then or before is not a new one.
 * onBill({ billDate, dueDate, total, payable, old }): the bill was read.
 */
export default function FetchKsebBill({ consumer, mobile, settledOn = null, onBill }) {
  const uid = useId();
  const [open, setOpen] = useState(null); // { session, captcha }
  const [letters, setLetters] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null); // { bill, url }
  const input = useRef(null);

  // Other numbers are another bill
  const number = String(consumer || "").replace(/\D/g, "");
  const phone = digits10(mobile);
  useEffect(() => {
    setOpen(null);
    setResult(null);
    setError("");
  }, [number, phone]);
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
  const start = () => run(async () => { setResult(null); setOpen(await startKsebFetch()); });
  const another = () => run(async () => { const d = await refreshKsebCaptcha(open.session); setOpen((o) => ({ ...o, ...d })); });
  const get = () => letters.trim() && !busy && run(async () => {
    const { bill, pdf } = await getKsebBill({ session: open.session, consumer: number, mobile: phone, captcha: letters.trim() });
    const bytes = Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0));
    setResult({ bill, url: URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })) });
    setOpen(null);
    if (bill) onBill?.({ ...bill, old: !!settledOn && bill.billDate <= settledOn });
  });

  const ready = number.length === 13 && phone.length === 10;
  const b = result?.bill;
  const old = b && settledOn && b.billDate <= settledOn;

  return (
    <div className="space-y-3 rounded-xl border border-slate-300 bg-slate-50 p-3">
      {!open && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={start} disabled={busy || !ready} className={button}>
            <FiDownloadCloud className="h-4 w-4" aria-hidden="true" /> {busy ? "Opening KSEB…" : result ? "Fetch again" : "Fetch bill from KSEB"}
          </button>
          {result && <a href={result.url} target="_blank" rel="noreferrer" className={button}><FiFileText className="h-4 w-4" aria-hidden="true" /> View the bill</a>}
          {!ready && <p className="text-sm text-slate-600">Needs the 13-digit consumer number and the mobile number registered with KSEB.</p>}
        </div>
      )}

      {open && (
        <div>
          <label htmlFor={`${uid}-letters`} className="mb-2 block text-sm font-medium text-slate-800">Type the letters in KSEB's picture</label>
          <div className="flex items-center gap-2">
            <img src={open.captcha} alt="KSEB's CAPTCHA" className="h-11 rounded-lg border border-slate-300 bg-white" />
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
              maxLength={8}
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
        <p role="status" className="text-sm text-slate-800">
          {!b ? "The bill came, but Sahayi couldn't read it. Open it and type the amount and dates."
            : b.payable <= 0 ? `Nothing to pay: the bill of ${longDate(b.billDate)}${b.total ? ` (${rupees(b.total)})` : ""} is already paid.`
            : old ? `No new bill is out yet. KSEB still shows the one of ${longDate(b.billDate)}, with ${rupees(b.payable)} to pay.`
            : `${rupees(b.payable)} to pay by ${longDate(b.dueDate)}. Bill date ${longDate(b.billDate)}.`}
        </p>
      )}
    </div>
  );
}
