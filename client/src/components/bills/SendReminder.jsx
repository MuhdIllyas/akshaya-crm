// The reminder for a bill, sent on WhatsApp: choose the language, read the message, send it.
// The server writes the message (utils/billReminders.js) and records that the customer was told.

import React, { useState } from "react";
import { FiSend } from "react-icons/fi";
import { LANGUAGES, languageName } from "@/utils/bills";

const button =
  "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60";
const primary =
  "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-navy-700 px-4 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60";

// As WhatsApp shows it: the *labels* after an icon are bold
const asWhatsApp = (text) =>
  text.split("\n").map((line, i) => {
    const [, icon, label, rest] = line.match(/^(\S+ )\*(.+?)\*(.*)$/) || [];
    return <React.Fragment key={i}>{i > 0 && "\n"}{label ? <>{icon}<strong className="font-semibold">{label}</strong>{rest}</> : line}</React.Fragment>;
  });

/** bill.reminder: { ready, quiet, lang, image, footer, text: { ml, en } } */
export default function SendReminder({ bill, busy, onSend, onCancel }) {
  const { reminder } = bill;
  const [lang, setLang] = useState(reminder.lang);
  const [agreed, setAgreed] = useState(false);
  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-slate-900">WhatsApp reminder to {bill.phone}</legend>
        <div className="grid grid-cols-2 gap-2">
          {LANGUAGES.map(([k, name]) => (
            <label key={k} className={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border-2 px-3 text-sm font-semibold focus-within:ring-2 focus-within:ring-navy-500/40 ${lang === k ? "border-navy-700 text-navy-700" : "border-slate-300 text-slate-700 hover:border-slate-400"}`}>
              <input type="radio" name="reminder-language" className="sr-only" checked={lang === k} onChange={() => setLang(k)} />
              {name}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50">
        {reminder.image && <img src={`${import.meta.env.VITE_API_URL}${reminder.image}`} alt="Picture at the top of the message" className="block w-full" />}
        <p lang={lang} aria-label="The message" className="whitespace-pre-line px-4 py-3 text-sm leading-relaxed text-slate-900 [overflow-wrap:anywhere]">
          {asWhatsApp(reminder.text[lang])}
          {reminder.footer && <span className="mt-2 block text-xs text-slate-600">{reminder.footer}</span>}
        </p>
      </div>
      {!bill.remind_ok && (
        <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-slate-900">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="h-5 w-5 shrink-0 rounded border-slate-400 text-navy-700 focus:ring-navy-500" />
          Customer agrees to bill reminders on WhatsApp
        </label>
      )}
      {reminder.quiet && <p className="text-sm text-amber-800">Customers are not messaged between 9 PM and 8 AM.</p>}
      <div className="flex gap-2">
        <button type="button" disabled={busy || reminder.quiet || (!bill.remind_ok && !agreed)} onClick={() => onSend({ lang, agreed })} className={`${primary} flex-1`}>
          <FiSend className="h-4 w-4" aria-hidden="true" /> {busy ? "Sending…" : `Send in ${languageName(lang)}`}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className={button}>Cancel</button>
      </div>
    </div>
  );
}
