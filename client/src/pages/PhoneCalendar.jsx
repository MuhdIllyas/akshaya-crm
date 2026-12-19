import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { FiCheckSquare, FiAlertTriangle, FiFlag, FiCalendar, FiVolume2, FiChevronDown, FiPackage, FiFileText, FiSun, FiRefreshCw } from "react-icons/fi";
import { getEvents } from "/src/services/eventsApi";
import { LoadError, SectionTitle } from "@/components/phone/PhoneParts";
import { plural } from "@/utils/phoneDash";
import { todayIST, addDays, ymdIST } from "@/utils/dates";

/* The calendar on a phone, for every role: a day-by-day list instead of the month grid.
   It reads the same feed as the computer calendar (/api/events), which mixes events,
   tasks, service expiries, delivery deadlines and announcements. Read-only: adding or
   changing an event stays on the full page; tasks are changed on the Tasks screen. */

const KINDS = {
  task: { text: "Task", icon: FiCheckSquare, tone: "bg-navy-100 text-navy-900" },
  expiry: { text: "Expiry", icon: FiAlertTriangle, tone: "bg-violet-100 text-violet-950" },
  bills: { text: "Bills & Renewals", icon: FiRefreshCw, tone: "bg-teal-100 text-teal-950" },
  delivery: { text: "Delivery", icon: FiPackage, tone: "bg-sky-100 text-sky-950" },
  application: { text: "Application", icon: FiFileText, tone: "bg-emerald-100 text-emerald-950" },
  holiday: { text: "Holiday", icon: FiSun, tone: "bg-rose-100 text-rose-950" },
  deadline: { text: "Deadline", icon: FiFlag, tone: "bg-amber-100 text-amber-950" },
  announcement: { text: "Announcement", icon: FiVolume2, tone: "bg-slate-200 text-slate-900" },
  event: { text: "Event", icon: FiCalendar, tone: "bg-emerald-100 text-emerald-950" },
};
const kindOf = (e) => {
  if (e.source === "task" || e.type === "task") return "task";
  if (e.event_type === "expiry") return "expiry";
  if (e.source === "bills") return "bills";
  // a delivery date comes from a service entry: "delivery-<id>", a service deadline
  if (String(e.id).startsWith("delivery-") || (e.type === "service" && e.event_type === "deadline")) return "delivery";
  if (e.event_type === "announcement") return "announcement";
  if (e.type === "application") return "application";
  if (e.type === "holiday") return "holiday";
  if (e.event_type === "deadline") return "deadline";
  return "event";
};
const isGlobal = (e) => String(e.visibility || "").toLowerCase() === "global";
/* Which items a chip shows. Admins and superadmins start on "Applications", as on the
   computer calendar: a centre's expiries and deliveries would bury everything else, so
   they are one tap away, not shown by default. Events for everyone always get through,
   and so do bills, which are one line a day. */
const MATCH = {
  all: () => true,
  application: (e) => e.kind === "application" || e.kind === "bills" || isGlobal(e),
  task: (e) => e.kind === "task",
  expiry: (e) => e.kind === "expiry",
  delivery: (e) => e.kind === "delivery",
  holiday: (e) => e.kind === "holiday",
  other: (e) => !["task", "expiry", "delivery"].includes(e.kind),
};
const MANAGER_FILTERS = [["application", "Applications"], ["task", "Tasks"], ["expiry", "Expiries"], ["delivery", "Deliveries"], ["holiday", "Holidays"], ["all", "Everything"]];
const STAFF_FILTERS = [["all", "Everything"], ["task", "Tasks"], ["expiry", "Expiries"], ["delivery", "Deliveries"], ["other", "Other"]];
const NOTHING = { application: "No applications", task: "No tasks", expiry: "No expiries", delivery: "No deliveries", holiday: "No holidays", other: "Nothing else", all: "Nothing" };
const RANGES = [["next", "Coming up"], ["past", "Last 7 days"]];

const dayOf = (e) => {
  const raw = e.start_datetime || e.date;
  if (!raw) return "";
  // a bare "YYYY-MM-DD" is already the day; anything with a time is read in India time
  return /^\d{4}-\d{2}-\d{2}$/.test(String(raw)) ? String(raw) : ymdIST(raw);
};
const timeOf = (e) => {
  if (!e.start_datetime) return "";
  const t = new Date(e.start_datetime).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
  return t;
};
const dayHeading = (ymd, today) => {
  const [y, m, d] = ymd.split("-").map(Number);
  const text = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  if (ymd === today) return `Today, ${text}`;
  if (ymd === addDays(today, 1)) return `Tomorrow, ${text}`;
  if (ymd === addDays(today, -1)) return `Yesterday, ${text}`;
  return text;
};

const chip = "flex min-h-[44px] items-center rounded-full border border-slate-400 bg-white px-4 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2";

const PhoneCalendar = () => {
  const role = (localStorage.getItem("role") || "staff").toLowerCase();
  const base = `/dashboard/${role === "supervisor" ? "staff" : role}`;
  const today = todayIST();
  const [events, setEvents] = useState(null);
  const [failed, setFailed] = useState(false);
  const [range, setRange] = useState("next");
  const manager = role === "admin" || role === "superadmin";
  const FILTERS = manager ? MANAGER_FILTERS : STAFF_FILTERS;
  const [filter, setFilter] = useState(manager ? "application" : "all");
  const [open, setOpen] = useState(null);

  const load = useCallback(() => {
    setFailed(false);
    const centreId = localStorage.getItem("centre_id") || undefined;
    getEvents({ centreId, start: addDays(today, -7), end: addDays(today, 60) })
      .then((d) => setEvents(Array.isArray(d) ? d : []))
      .catch(() => { setFailed(true); setEvents([]); });
  }, [today]);
  useEffect(() => { load(); }, [load]);

  const days = useMemo(() => {
    const from = range === "next" ? today : addDays(today, -7);
    const to = range === "next" ? addDays(today, 60) : addDays(today, -1);
    const byDay = {};
    (events || []).forEach((e) => {
      const day = dayOf(e);
      const kind = kindOf(e);
      if (!day || day < from || day > to) return;
      if (!MATCH[filter]({ ...e, kind })) return;
      (byDay[day] = byDay[day] || []).push({ ...e, kind, key: `${e.source || "event"}-${e.id}` });
    });
    const list = Object.keys(byDay).sort();
    if (range === "past") list.reverse();
    return list.map((day) => [day, byDay[day].sort((a, b) => String(a.start_datetime || "").localeCompare(String(b.start_datetime || "")))]);
  }, [events, range, filter, today]);
  const count = days.reduce((s, [, list]) => s + list.length, 0);

  return (
    <div className="-m-3 min-h-full bg-navy-50 p-4 pb-6 sm:-m-5 md:m-0 md:max-w-2xl md:rounded-2xl">
      <fieldset className="mb-2">
        <legend className="sr-only">Which days</legend>
        <div className="grid grid-cols-2 gap-2">
          {RANGES.map(([v, text]) => (
            <label key={v} className="cursor-pointer">
              <input type="radio" name="cal-range" checked={range === v} onChange={() => { setRange(v); setOpen(null); }} className="peer sr-only" />
              <span className={`${chip} justify-center font-semibold`}>{text}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div role="radiogroup" aria-label="Kind" className="mb-3 flex gap-2 overflow-x-auto pb-1">
        {FILTERS.map(([v, text]) => (
          <label key={v} className="relative shrink-0 cursor-pointer">
            <input type="radio" name="cal-kind" checked={filter === v} onChange={() => { setFilter(v); setOpen(null); }} className="peer sr-only" />
            <span className={chip}>{text}</span>
          </label>
        ))}
      </div>

      {failed && <LoadError text="Couldn't load the calendar." onRetry={load} />}

      {events === null ? <p className="px-1 text-sm text-slate-700">Loading…</p> : days.length === 0 ? (
        <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">
          {NOTHING[filter]} {range === "next" ? "in the next 60 days." : "in the last 7 days."}
          {manager && filter === "application" ? " Expiries and deliveries are under their own buttons above." : ""}
        </p>
      ) : (
        <>
          <p className="px-1 text-sm text-slate-700">{plural(count, "item")}{range === "next" ? " in the next 60 days" : " in the last 7 days"}</p>
          {days.map(([day, list]) => (
            <section key={day} aria-label={dayHeading(day, today)}>
              <SectionTitle>{dayHeading(day, today)}</SectionTitle>
              <ul className="space-y-2">
                {list.map((e) => {
                  const k = KINDS[e.kind];
                  const Icon = k.icon;
                  const isOpen = open === e.key;
                  const time = timeOf(e);
                  const done = e.kind === "task" && e.status === "completed";
                  const more = (e.kind === "bills" && role !== "superadmin") || e.description || e.service_name || e.customer_name || e.assigned_staff_name || e.kind === "task";
                  return (
                    <li key={e.key} className="rounded-2xl bg-white shadow-sm">
                      <button type="button" disabled={!more} aria-expanded={more ? isOpen : undefined} onClick={() => setOpen(isOpen ? null : e.key)}
                        className="flex min-h-[64px] w-full items-start gap-3 px-4 py-3 text-left">
                        <span className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full ${k.tone}`} aria-hidden="true"><Icon className="h-4 w-4" /></span>
                        <span className="min-w-0 flex-1">
                          <span className={`block break-words text-base font-semibold text-slate-900 ${done ? "line-through" : ""}`}>{e.title}</span>
                          <span className="block text-sm text-slate-700">
                            {k.text}{time ? ` · ${time}` : ""}{done ? " · done" : ""}
                            {String(e.priority || "").toLowerCase() === "high" && !done ? " · high priority" : ""}
                          </span>
                        </span>
                        {more && <FiChevronDown className={`mt-1 h-5 w-5 shrink-0 text-slate-500 ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />}
                      </button>
                      {isOpen && more && (
                        <div className="space-y-1 border-t border-slate-200 px-4 py-3 text-sm text-slate-800">
                          {e.description && <p className="whitespace-pre-line break-words">{e.description}</p>}
                          {e.service_name && <p>Service: {e.service_name}</p>}
                          {e.customer_name && <p>Customer: {e.customer_name}</p>}
                          {e.assigned_staff_name && <p>{e.kind === "announcement" ? "From" : "For"}: {e.assigned_staff_name}</p>}
                          {e.kind === "bills" && role !== "superadmin" && (
                            <Link to={`${base}/bills`} className="inline-flex min-h-[44px] items-center font-semibold text-navy-700 underline underline-offset-2">Open Bills &amp; Renewals</Link>
                          )}
                          {e.kind === "task" && (
                            <Link to={`${base}/tasks`} className="mt-2 inline-flex min-h-[44px] items-center font-semibold text-navy-700 underline underline-offset-2">Open Tasks</Link>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </>
      )}

      <Link to={`${base}/calendar?full=1`} className="mt-5 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 bg-white px-4 text-center text-sm font-semibold text-navy-700">
        Full page (month view, add or change an event)
      </Link>
    </div>
  );
};

export default PhoneCalendar;
