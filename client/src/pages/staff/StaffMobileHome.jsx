import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "react-toastify";
import {
  FiLogIn, FiLogOut, FiPlus, FiDollarSign, FiCheckSquare, FiCamera, FiClock, FiChevronRight,
  FiRefreshCw, FiMonitor, FiMapPin, FiFlag,
} from "react-icons/fi";
import { punchAttendance } from "/src/services/salaryService";
import { getMyFlags } from "/src/services/entryFlags";
import useWarmLocation from "/src/hooks/useWarmLocation";
import { indiaDay } from "/src/utils/phoneDash";

/* The staff home on a phone (the "staff app"): today's attendance with one-tap punch,
   quick actions, what needs attention and today's numbers. Shown instead of the
   desktop dashboard below 768 px (see StaffHome.jsx); the desktop one is one tap away.
   Colours come from the navy scale, so it follows the person's colour theme. */

const API = import.meta.env.VITE_API_URL;

const to12h = (hhmm) => {
  if (!hhmm) return "";
  const [h, m] = String(hhmm).split(":").map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
};
const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};
const todayYmd = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const nowHM = () =>
  new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });

// Today's attendance after a punch: the saved row when the server sent one back
const afterPunch = (att, row, type, time) => {
  if (row?.punch_in) return { ...att, ...row };
  return type === "in" ? { ...att, punch_in: time, punch_out: null } : { ...att, punch_out: time };
};

const ACTIONS = [
  { to: "/dashboard/staff/new-entry", label: "New entry", icon: FiPlus },
  { to: "/dashboard/staff/expense_entry", label: "Expense", icon: FiDollarSign },
  { to: "/dashboard/staff/tasks", label: "Tasks", icon: FiCheckSquare },
  { to: "/dashboard/staff/scan", label: "Scan", icon: FiCamera },
];

const StaffMobileHome = () => {
  const name = localStorage.getItem("name") || "";
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [punching, setPunching] = useState(false);
  const [flags, setFlags] = useState([]); // entries the supervisor sent back

  const load = useCallback(async () => {
    try {
      const r = await fetch(`${API}/api/staffperformance/workspace-init?period=today`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (!r.ok) throw new Error("load failed");
      setData((await r.json()).data);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { getMyFlags().then(setFlags).catch(() => {}); }, []);

  const att = data?.todayAttendance;
  const state = !att?.punch_in ? "out" : !att.punch_out ? "in" : "done";
  useWarmLocation(state !== "done");

  const punch = async () => {
    setPunching(true);
    try {
      const time = nowHM();
      const row = await punchAttendance({ punch_type: state === "in" ? "out" : "in", date: todayYmd(), time });
      toast.success(state === "in" ? "Punched out" : "Punched in");
      // Show it straight away; the rest of the screen refreshes behind it
      setData((d) => d && ({ ...d, todayAttendance: afterPunch(d.todayAttendance, row, state === "in" ? "out" : "in", time) }));
      load();
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to update attendance");
    } finally {
      setPunching(false);
    }
  };

  const tasks = data?.tasks || [];
  const today = todayYmd();
  const dueToday = tasks.filter((t) => t.due_date && indiaDay(t.due_date) <= today);
  const summary = data?.performance?.summary;

  return (
    <div className="-m-3 min-h-full bg-navy-50 md:rounded-2xl p-4 pb-6">
      <header className="mb-4">
        <p className="text-sm text-slate-600">{greeting()}</p>
        <h1 className="text-2xl font-semibold text-slate-900">{name}</h1>
      </header>

      {failed && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <span>Couldn't load today's details.</span>
          <button type="button" onClick={load} className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold">
            <FiRefreshCw className="h-4 w-4" aria-hidden="true" /> Try again
          </button>
        </div>
      )}

      {/* Attendance */}
      <section aria-label="Attendance" className="rounded-3xl bg-navy-100 p-4 text-navy-900">
        <div className="flex items-center gap-3">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${state === "in" ? "bg-emerald-600" : "bg-slate-400"}`} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold">
              {!data ? "Attendance" : state === "out" ? "Not punched in yet" : state === "in" ? `In at ${to12h(att.punch_in)}` : `Out at ${to12h(att.punch_out)}`}
            </p>
            <p className="text-sm text-navy-800">
              {state === "done" ? `In at ${to12h(att.punch_in)}` : state === "in" && att.punch_in_distance_m != null
                ? <span className="inline-flex items-center gap-1"><FiMapPin className="h-3.5 w-3.5" aria-hidden="true" />{Math.round(att.punch_in_distance_m)} m from the centre</span>
                : state === "out" ? "Tap to mark your attendance" : "You're on duty"}
            </p>
          </div>
          <Link to="/dashboard/staff/attendance" aria-label="Open attendance" className="grid h-11 w-11 place-items-center rounded-full text-navy-800 hover:bg-navy-200">
            <FiChevronRight className="h-5 w-5" aria-hidden="true" />
          </Link>
        </div>
        <button
          type="button"
          onClick={punch}
          disabled={punching || !data}
          className={`mt-3 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full text-base font-semibold disabled:opacity-60 ${
            state === "in" ? "border border-navy-600 text-navy-800" : "bg-navy-700 text-white"
          }`}
        >
          {punching ? <FiRefreshCw className="h-5 w-5 animate-spin" aria-hidden="true" /> : state === "in" ? <FiLogOut className="h-5 w-5" aria-hidden="true" /> : <FiLogIn className="h-5 w-5" aria-hidden="true" />}
          {punching ? "Please wait…" : state === "in" ? "Punch out" : state === "done" ? "Punch in again" : "Punch in"}
        </button>
      </section>

      {/* Quick actions */}
      <nav aria-label="Quick actions" className="mt-4 grid grid-cols-4 gap-2">
        {ACTIONS.map(({ to, label, icon: Icon }) => (
          <Link key={to} to={to} className="flex flex-col items-center gap-1.5 text-slate-900">
            <span className="grid h-14 w-full place-items-center rounded-2xl bg-white text-navy-700 shadow-sm">
              <Icon className="h-6 w-6" aria-hidden="true" />
            </span>
            <span className="text-xs font-medium">{label}</span>
          </Link>
        ))}
      </nav>

      {/* Needs attention */}
      <h2 className="mb-2 mt-5 px-1 text-base font-semibold text-slate-900">Needs your attention</h2>
      <div className="space-y-2">
        {flags.map((f) => (
          <Link key={f.id} to={`/dashboard/staff/flagged/${f.id}`} className="flex min-h-[64px] items-center gap-3 rounded-2xl bg-red-100 px-4 py-3 text-red-950">
            <FiFlag className="h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold">Entry #{f.entry_id} sent back{f.customer_name ? ` · ${f.customer_name}` : ""}</p>
              <p className="truncate text-sm">{f.flagged_by_name ? `${f.flagged_by_name}: ` : ""}{f.reason}</p>
            </div>
            <FiChevronRight className="h-5 w-5" aria-hidden="true" />
          </Link>
        ))}
        <Link to="/dashboard/staff/tasks" className="flex min-h-[64px] items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm">
          <FiCheckSquare className="h-5 w-5 shrink-0 text-navy-700" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold text-slate-900">
              {!data ? "Tasks" : tasks.length === 0 ? "No open tasks" : dueToday.length > 0 ? `${dueToday.length} task${dueToday.length > 1 ? "s" : ""} due` : `${tasks.length} open task${tasks.length > 1 ? "s" : ""}`}
            </p>
            {tasks[0] && <p className="truncate text-sm text-slate-600">{(dueToday[0] || tasks[0]).title}</p>}
          </div>
          <FiChevronRight className="h-5 w-5 text-slate-400" aria-hidden="true" />
        </Link>
        <Link to="/dashboard/staff/pending_payments" className="flex min-h-[64px] items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm">
          <FiClock className="h-5 w-5 shrink-0 text-navy-700" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold text-slate-900">Pending payments</p>
            <p className="text-sm text-slate-600">Collect what customers still owe</p>
          </div>
          <FiChevronRight className="h-5 w-5 text-slate-400" aria-hidden="true" />
        </Link>
      </div>

      {/* Today */}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-xs text-slate-600">My entries today</p>
          <p className="text-2xl font-bold text-slate-900">{summary ? summary.total_services : "–"}</p>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-xs text-slate-600">Collected by me</p>
          <p className="text-2xl font-bold text-slate-900">{summary ? rupees(summary.total_collected) : "–"}</p>
        </div>
      </div>

      <Link to="/dashboard/staff?full=1" className="mt-5 flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-slate-300 text-sm font-semibold text-navy-700">
        <FiMonitor className="h-4 w-4" aria-hidden="true" /> Tokens, online queue and full dashboard
      </Link>
    </div>
  );
};

export default StaffMobileHome;
