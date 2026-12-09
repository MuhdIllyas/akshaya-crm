import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { FiSearch, FiPlus, FiChevronDown, FiRefreshCw, FiMonitor, FiX, FiEdit2 } from "react-icons/fi";
import { getServiceEntries, getCategories } from "@/services/serviceService";
import CustomerPhone from "@/components/contact/CustomerPhone";
import { todayIST, addDays } from "@/utils/dates";
import { plural, shortDate } from "@/utils/phoneDash";

/* Entries on a phone: one day at a time, as a list of cards. Shown instead of the
   computer's Entries page below 768 px (see StaffEntries.jsx). It reads the same list
   (GET /entries); a card opens to the details and a button to the entry's own screen
   (StaffMobileEntry), where it can be corrected. */

const money = (v) => `₹${(Math.round((Number(v) || 0) * 100) / 100).toLocaleString("en-IN")}`;
const timeOf = (v) => (v ? new Date(v).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) : "");
const isDue = (e) => Number(e.pendingAmount) > 0 || e.status === "pending";

const STATUS = [["all", "All"], ["due", "Payment due"], ["done", "Completed"]];

const Chip = ({ name, value, checked, onChange, children }) => (
  <label className="relative shrink-0 cursor-pointer">
    <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="peer sr-only" />
    <span className="flex min-h-[44px] items-center rounded-full border border-slate-400 bg-white px-4 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2">
      {children}
    </span>
  </label>
);

const EntryCard = ({ entry, service, day }) => {
  const [open, setOpen] = useState(false);
  const due = Number(entry.pendingAmount) || 0;
  const panelId = `entry-${entry.id}`;
  return (
    <li className="rounded-2xl bg-white shadow-sm">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={panelId}
        className="flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-left">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-slate-900">{entry.customerName || "Customer"}</span>
          <span className="block truncate text-sm text-slate-600">{service}</span>
          <span className="mt-0.5 block text-xs text-slate-600">{timeOf(entry.created_at)}{entry.tokenId ? ` · Token ${entry.tokenId}` : ""}</span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-[15px] font-bold text-slate-900">{money(entry.totalCharge)}</span>
          {due > 0
            ? <span className="mt-0.5 inline-block rounded-md bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900">{money(due)} due</span>
            : <span className="mt-0.5 inline-block rounded-md bg-emerald-100 px-1.5 py-0.5 text-xs font-semibold text-emerald-900">Paid</span>}
        </span>
        <FiChevronDown className={`h-5 w-5 shrink-0 text-slate-600 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {open && (
        <div id={panelId} className="border-t border-slate-200 px-4 py-3 text-sm">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            <div><dt className="text-xs text-slate-600">Service charge</dt><dd className="font-semibold text-slate-900">{money(entry.serviceCharge)}</dd></div>
            <div><dt className="text-xs text-slate-600">Department charge</dt><dd className="font-semibold text-slate-900">{money(entry.departmentCharge)}</dd></div>
            <div><dt className="text-xs text-slate-600">Entry number</dt><dd className="font-semibold text-slate-900">#{entry.id}</dd></div>
            {entry.phone && (
              <div><dt className="text-xs text-slate-600">Phone</dt>
                <dd className="font-semibold text-slate-900"><CustomerPhone phone={entry.phone} name={entry.customerName} /></dd></div>
            )}
          </dl>
          {Array.isArray(entry.payments) && entry.payments.length > 0 && (
            <>
              <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-600">Payments</p>
              <ul className="mt-1 divide-y divide-slate-200">
                {entry.payments.map((p, i) => (
                  <li key={p.id ?? i} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0 truncate text-slate-900">
                      <span className="capitalize">{p.method || "Payment"}</span>{p.walletName ? ` · ${p.walletName}` : ""}
                    </span>
                    <span className="shrink-0 text-slate-900">
                      <b>{money(p.amount)}</b>{p.status && p.status !== "received" ? <span className="ml-1 text-amber-900">({p.status})</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <Link to={`/dashboard/staff/entry/${entry.id}`} state={{ entry, serviceLabel: service, day }}
            className="mt-3 flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-navy-700 text-sm font-semibold text-white">
            <FiEdit2 className="h-4 w-4" aria-hidden="true" /> Open, edit and correct money
          </Link>
        </div>
      )}
    </li>
  );
};

const StaffMobileEntries = () => {
  const today = todayIST();
  const yesterday = addDays(today, -1);
  const [day, setDay] = useState(today);
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState(null); // null until the first answer
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const [serviceNames, setServiceNames] = useState({}); // service id -> name

  // entries carry the service as an id; the names come from the service list
  useEffect(() => {
    let alive = true;
    getCategories()
      .then((res) => { if (alive) setServiceNames(Object.fromEntries((res.data || []).map((c) => [c.id, c.name]))); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const serviceOf = useCallback((e) => {
    const name = serviceNames[e.category];
    const sub = e.subcategoryName;
    return [name, sub && sub !== name ? sub : null].filter(Boolean).join(" · ") || "Service";
  }, [serviceNames]);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    try {
      const res = await getServiceEntries(false, null, null, day, day);
      if (mine !== request.current) return;
      setEntries(Array.isArray(res.data) ? res.data : []);
      setFailed(false);
    } catch {
      if (mine !== request.current) return;
      setFailed(true);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [day]);

  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (entries || [])
      .filter((e) => (status === "due" ? isDue(e) : status === "done" ? !isDue(e) : true))
      .filter((e) => !q || [e.customerName, e.phone, serviceOf(e), e.tokenId, e.id].some((v) => String(v ?? "").toLowerCase().includes(q)))
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }, [entries, status, query, serviceOf]);

  const total = (entries || []).reduce((s, e) => s + (Number(e.totalCharge) || 0), 0);
  const dueTotal = (entries || []).reduce((s, e) => s + (Number(e.pendingAmount) || 0), 0);
  const dayWord = day === today ? "today" : day === yesterday ? "yesterday" : `on ${shortDate(day)}`;

  return (
    <div className="-m-3 min-h-full bg-navy-50 p-4 pb-24 md:rounded-2xl">
      {/* Day */}
      <fieldset>
        <legend className="sr-only">Which day</legend>
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <Chip name="me-day" value={today} checked={day === today} onChange={() => setDay(today)}>Today</Chip>
          <Chip name="me-day" value={yesterday} checked={day === yesterday} onChange={() => setDay(yesterday)}>Yesterday</Chip>
          <label className="shrink-0">
            <span className="sr-only">Another day</span>
            <input type="date" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)}
              className={`min-h-[44px] rounded-full border px-3 text-sm font-medium ${day !== today && day !== yesterday ? "border-navy-700 bg-navy-700 text-white" : "border-slate-400 bg-white text-slate-900"}`} />
          </label>
          <button type="button" onClick={load} disabled={loading} aria-label="Refresh"
            className="ml-auto grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-800 hover:bg-navy-100 disabled:opacity-50">
            <FiRefreshCw className={`h-5 w-5 ${loading ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
          </button>
        </div>
      </fieldset>

      {/* The day in one line */}
      <section aria-label={`Entries ${dayWord}`} aria-busy={loading} className="mt-3 rounded-3xl bg-navy-100 p-4 text-navy-900">
        <p className="text-sm text-navy-800">Billed {dayWord}</p>
        <p className="text-3xl font-bold">{entries ? money(total) : "–"}</p>
        <p className="mt-1 text-sm text-navy-800">
          {entries ? `${plural(entries.length, "entry", "entries")}${dueTotal > 0 ? ` · ${money(dueTotal)} still to collect` : ""}` : "Loading…"}
        </p>
      </section>

      {/* Search and status */}
      <div className="relative mt-3">
        <label htmlFor="me-search" className="sr-only">Search entries</label>
        <FiSearch className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-600" aria-hidden="true" />
        <input id="me-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, phone, service, token"
          className="min-h-[48px] w-full rounded-full border border-slate-400 bg-white pl-12 pr-12 text-base text-slate-900 placeholder:text-slate-500 focus:border-navy-700 focus:outline-none focus:ring-2 focus:ring-navy-500/40" />
        {query && (
          <button type="button" onClick={() => setQuery("")} aria-label="Clear search"
            className="absolute right-1 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full text-slate-700">
            <FiX className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>
      <fieldset className="mt-2">
        <legend className="sr-only">Show</legend>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {STATUS.map(([v, text]) => (
            <Chip key={v} name="me-status" value={v} checked={status === v} onChange={() => setStatus(v)}>{text}</Chip>
          ))}
        </div>
      </fieldset>

      {/* List */}
      {failed && (
        <div role="alert" className="mt-3 rounded-2xl bg-red-50 p-4 text-sm text-red-900">
          <p className="font-semibold">Couldn't load the entries.</p>
          <button type="button" onClick={load} className="mt-2 min-h-[44px] rounded-full border border-red-300 bg-white px-4 font-semibold text-red-900">Try again</button>
        </div>
      )}
      <p role="status" className="mt-3 px-1 text-sm text-slate-700">
        {!entries ? "" : shown.length === entries.length ? plural(shown.length, "entry", "entries") : `${shown.length} of ${plural(entries.length, "entry", "entries")}`}
      </p>
      <ul className="mt-2 space-y-2">
        {shown.map((e) => <EntryCard key={e.id} entry={e} service={serviceOf(e)} day={day} />)}
      </ul>
      {entries && !failed && shown.length === 0 && (
        <p className="mt-2 rounded-2xl bg-white px-4 py-6 text-center text-[15px] text-slate-700 shadow-sm">
          {entries.length === 0 ? `No entries ${dayWord}.` : "Nothing matches. Clear the search or pick All."}
        </p>
      )}

      <Link to="/dashboard/staff/all-entries?full=1" className="mt-5 flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-slate-300 text-sm font-semibold text-navy-700">
        <FiMonitor className="h-4 w-4" aria-hidden="true" /> Full entries page (older entries, export)
      </Link>

      {/* New entry: above the bottom bar */}
      <Link to="/dashboard/staff/new-entry"
        className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-4 z-20 inline-flex min-h-[56px] items-center gap-2 rounded-2xl bg-navy-700 px-5 text-base font-semibold text-white shadow-lg">
        <FiPlus className="h-5 w-5" aria-hidden="true" /> New entry
      </Link>
    </div>
  );
};

export default StaffMobileEntries;
