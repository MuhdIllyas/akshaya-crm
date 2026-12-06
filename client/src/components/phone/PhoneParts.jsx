import React from "react";
import { Link } from "react-router-dom";
import { FiChevronRight, FiRefreshCw } from "react-icons/fi";
import { PERIODS } from "@/utils/phoneDash";

/* Pieces shared by the admin and superadmin phone homes. Colours come from the navy
   scale, so they follow the person's colour theme. */

export const PhoneHeader = ({ name, role, icon: Icon, loading, onRefresh }) => {
  const h = new Date().getHours();
  return (
    <header className="mb-4 flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm text-slate-600">{h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"}</p>
        <h1 className="truncate text-2xl font-semibold text-slate-900">{name}</h1>
        <p className="mt-1 inline-flex items-center gap-1 rounded-lg bg-navy-100 px-2 py-0.5 text-xs font-semibold text-navy-900">
          <Icon className="h-3.5 w-3.5" aria-hidden="true" /> {role}
        </p>
      </div>
      <button type="button" onClick={onRefresh} disabled={loading} aria-label="Refresh"
        className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100 disabled:opacity-50">
        <FiRefreshCw className={`h-5 w-5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
      </button>
    </header>
  );
};

export const PeriodChips = ({ value, onChange }) => (
  <fieldset className="mb-3">
    <legend className="sr-only">Period</legend>
    <div className="flex gap-2">
      {PERIODS.map(([v, text]) => (
        <label key={v} className="flex-1 cursor-pointer">
          <input type="radio" name="phone-period" checked={value === v} onChange={() => onChange(v)} className="peer sr-only" />
          <span className="flex min-h-[44px] items-center justify-center rounded-lg border border-slate-400 bg-white px-2 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2">
            {text}
          </span>
        </label>
      ))}
    </div>
  </fieldset>
);

export const LoadError = ({ text, onRetry }) => (
  <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-2xl bg-red-100 px-4 py-3 text-sm text-red-950">
    <span>{text}</span>
    <button type="button" onClick={onRetry} className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold">
      <FiRefreshCw className="h-4 w-4" aria-hidden="true" /> Try again
    </button>
  </div>
);

export const SectionTitle = ({ children }) => <h2 className="mb-2 mt-5 px-1 text-base font-semibold text-slate-900">{children}</h2>;

export const Figure = ({ label, value }) => (
  <div className="rounded-2xl bg-white/70 p-3">
    <dt className="text-xs text-navy-800">{label}</dt>
    <dd className="text-lg font-bold">{value}</dd>
  </div>
);

const TONE_BOX = { bad: "bg-red-100 text-red-950", warn: "bg-amber-100 text-amber-950", plain: "bg-white text-slate-900 shadow-sm" };

// A tappable row. tone "bad" / "warn" colours the whole row.
export const Row = ({ to, icon: Icon, title, sub, tone = "plain" }) => (
  <Link to={to} className={`flex min-h-[64px] items-center gap-3 rounded-2xl px-4 py-3 ${TONE_BOX[tone]}`}>
    <Icon className={`h-5 w-5 shrink-0 ${tone === "plain" ? "text-navy-700" : ""}`} aria-hidden="true" />
    <div className="min-w-0 flex-1">
      <p className="text-[15px] font-semibold">{title}</p>
      {sub && <p className={`text-sm ${tone === "plain" ? "truncate text-slate-600" : ""}`}>{sub}</p>}
    </div>
    <FiChevronRight className={`h-5 w-5 ${tone === "plain" ? "text-slate-400" : ""}`} aria-hidden="true" />
  </Link>
);

const DOT = { bad: "bg-red-600", warn: "bg-amber-500", ok: "bg-emerald-600" };
const TONE_TEXT = { bad: "text-red-800", warn: "text-amber-900", ok: "text-emerald-800" };

// One day's closing: a dot, who/what, and the status in words (never colour alone)
export const ClosingLine = ({ title, view }) => (
  <div className="flex items-start gap-3 py-2.5">
    <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${DOT[view.tone]}`} aria-hidden="true" />
    <div className="min-w-0 flex-1">
      <p className="text-[15px] font-semibold text-slate-900">{title}</p>
      <p className="text-sm text-slate-600">{view.detail}</p>
    </div>
    <span className={`shrink-0 text-sm font-semibold ${TONE_TEXT[view.tone]}`}>{view.label}</span>
  </div>
);

export const QuickLinks = ({ items }) => (
  <nav aria-label="Quick actions" className="mt-4 grid grid-cols-4 gap-2">
    {items.map(({ to, label, icon: Icon }) => (
      <Link key={to} to={to} className="flex flex-col items-center gap-1.5 text-slate-900">
        <span className="grid h-14 w-full place-items-center rounded-2xl bg-white text-navy-700 shadow-sm">
          <Icon className="h-6 w-6" aria-hidden="true" />
        </span>
        <span className="text-center text-xs font-medium leading-tight">{label}</span>
      </Link>
    ))}
  </nav>
);
