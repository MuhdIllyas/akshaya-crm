import React from "react";
import { Link } from "react-router-dom";
import { FiArrowLeft, FiCheckCircle, FiPlus } from "react-icons/fi";

/* Pieces shared by the phone <-> desk pages (signature, passport photo, customer
   upload), in the look of Scan to desk (pages/staff/StaffScan.jsx). */

const homePath = () => `/dashboard/${localStorage.getItem("role") === "supervisor" ? "supervisor" : "staff"}`;
const INBOX_PATH = "/dashboard/staff/scans";

/* The page fills the screen on a phone and the whole content card on a computer.
   "narrow" keeps the content itself in a readable column in the middle (signature). */
export const DESK_PAGE = "max-md:-m-3 max-md:min-h-full bg-navy-50 p-4 pb-6 md:-m-6 md:min-h-[calc(100dvh-7rem)] md:rounded-2xl md:p-6";
/* Fit to page (Phone ↔ Desk, Customer upload): on a computer wide enough for three
   panels the page is exactly as tall as the screen and only the lists inside scroll.
   Narrower computers and very short windows fall back to a page that scrolls.
   FIT_PAGE is the outer box (a container, so the panels follow the page's own width
   whether the sidebar is open or not), FIT_BODY goes inside it, FIT_GRID holds the panels. */
export const FIT_PAGE = "@container max-md:-m-3 max-md:min-h-full bg-navy-50 md:-m-6 md:rounded-2xl";
export const FIT_BODY = "flex flex-col p-4 pb-6 md:min-h-[calc(100dvh-7rem)] md:p-5 [@media(max-height:719px)]:md:p-3 @min-[820px]:h-[max(29rem,calc(100dvh-7rem))]";
export const FIT_GRID = "grid gap-4 md:grid-cols-2 [@media(max-height:719px)]:md:gap-3 @min-[820px]:min-h-0 @min-[820px]:flex-1 @min-[820px]:grid-cols-3";
export const PANEL = "flex min-w-0 flex-col rounded-2xl bg-white p-4 shadow-sm [@media(max-height:719px)]:md:p-3 @min-[820px]:min-h-0";

export const PhoneShell = ({ title, back, narrow = false, children }) => (
  <div className={DESK_PAGE}>
   <div className={narrow ? "mx-auto md:max-w-2xl" : ""}>
    <div className="mb-3 flex items-center gap-2">
      {back
        ? <button type="button" onClick={back} aria-label="Back" className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100"><FiArrowLeft className="h-5 w-5" aria-hidden="true" /></button>
        : <Link to={homePath()} aria-label="Back" className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100"><FiArrowLeft className="h-5 w-5" aria-hidden="true" /></Link>}
      <h1 className="text-xl font-semibold text-slate-900 md:text-2xl md:font-bold">{title}</h1>
    </div>
    {children}
   </div>
  </div>
);

export const Choice = ({ legend, name, options, value, onChange }) => (
  <fieldset>
    <legend className="mb-1.5 text-sm font-semibold text-slate-800">{legend}</legend>
    <div className="flex flex-wrap gap-2">
      {options.map(([v, text]) => (
        <label key={String(v)} className="cursor-pointer">
          <input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} className="peer sr-only" />
          <span className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-400 bg-white px-3.5 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2">
            {text}
          </span>
        </label>
      ))}
    </div>
  </fieldset>
);

export const TextField = ({ id, label, value, onChange, hint, ...rest }) => (
  <div>
    <label htmlFor={id} className="mb-1 block text-sm font-semibold text-slate-800">{label}</label>
    <input id={id} value={value} autoComplete="off" onChange={(e) => onChange(e.target.value)} {...rest}
      className="min-h-[48px] w-full rounded-lg border border-slate-400 bg-white px-3 text-base focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30" />
    {hint && <p className="mt-1 text-sm text-slate-600">{hint}</p>}
  </div>
);

export const ErrorBox = ({ error }) => (error ? <p role="alert" className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-900">{error}</p> : null);

export const PrimaryButton = ({ children, className = "", ...rest }) => (
  <button type="button" {...rest}
    className={`inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-navy-700 text-base font-semibold text-white disabled:opacity-60 ${className}`}>
    {children}
  </button>
);

/** "Sent to your desk" with what was sent, and a way to start again. */
export const SentCard = ({ item, againLabel, onAgain }) => (
  <>
    <div role="status" className="rounded-2xl bg-white p-5 text-center shadow-sm">
      <FiCheckCircle className="mx-auto h-10 w-10 text-emerald-700" aria-hidden="true" />
      <p className="mt-2 text-lg font-semibold text-slate-900">Sent to your desk</p>
      <p className="mt-1 text-[15px] text-slate-700">Open <b>Phone ↔ Desk</b> in Sahayi on your computer to download it.</p>
      {item && <p className="mt-3 truncate rounded-lg bg-navy-50 px-3 py-2 text-sm text-slate-800">{item.file_name}</p>}
    </div>
    <PrimaryButton onClick={onAgain} className="mt-4">
      <FiPlus className="h-5 w-5" aria-hidden="true" /> {againLabel}
    </PrimaryButton>
    <Link to={INBOX_PATH} className="mt-2 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 text-sm font-semibold text-navy-700">See Phone ↔ Desk</Link>
  </>
);
