import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "react-toastify";
import {
  FiLogIn, FiLogOut, FiPlus, FiCamera, FiDollarSign, FiBriefcase, FiChevronRight, FiRefreshCw,
  FiMonitor, FiMapPin, FiFlag, FiClock, FiCheckSquare, FiSmartphone, FiShield, FiCheckCircle, FiAlertTriangle,
} from "react-icons/fi";
import { punchAttendance } from "/src/services/salaryService";
import useWarmLocation from "/src/hooks/useWarmLocation";
import { getCentreFlags, getMyFlags } from "/src/services/entryFlags";
import { getWalletsForCentre } from "@/services/walletService";
import { todayIST, addDays } from "../../utils/dates";
import { fetchCloseTime, shouldOpenMyWork, isEvening, to12h as closeTo12h } from "../../utils/supervisorHome";

/* The supervisor home on a phone: the centre's accounts first (is yesterday closed,
   is today closed, what is waiting on the supervisor), then their own attendance and
   work. Shown instead of the desktop dashboard below 768 px (see SupervisorHome.jsx).
   Every number comes from the routes the desktop dashboard and Accounts use, so it is
   limited to the supervisor's own centre. Closing is pages/accounts/CloseDay.jsx. */

const API = import.meta.env.VITE_API_URL;
const ACCOUNTS = "/dashboard/supervisor/accounts";

const getJson = async (path) => {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
};
const val = (r) => (r.status === "fulfilled" ? r.value : null);
const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const to12h = (hhmm) => {
  if (!hhmm) return "";
  const [h, m] = String(hhmm).split(":").map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
};
const shortDate = (ymd) =>
  new Date(`${ymd}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};
const nowHM = () =>
  new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });

const ACTIONS = [
  { to: "/dashboard/staff/new-entry", label: "New entry", icon: FiPlus },
  { to: "/dashboard/staff/scan", label: "Scan", icon: FiCamera },
  { to: "/dashboard/staff/expense_entry", label: "Expense", icon: FiDollarSign },
  { to: "/dashboard/supervisor/mywork", label: "My work", icon: FiBriefcase },
];

// A row in "Waiting on you"
const Row = ({ to, state, icon: Icon, title, sub, tone = "plain" }) => (
  <Link to={to} state={state}
    className={`flex min-h-[64px] items-center gap-3 rounded-2xl px-4 py-3 ${tone === "bad" ? "bg-red-100 text-red-950" : "bg-white text-slate-900 shadow-sm"}`}>
    <Icon className={`h-5 w-5 shrink-0 ${tone === "bad" ? "" : "text-navy-700"}`} aria-hidden="true" />
    <div className="min-w-0 flex-1">
      <p className="text-[15px] font-semibold">{title}</p>
      {sub && <p className={`truncate text-sm ${tone === "bad" ? "" : "text-slate-600"}`}>{sub}</p>}
    </div>
    <FiChevronRight className={`h-5 w-5 ${tone === "bad" ? "" : "text-slate-400"}`} aria-hidden="true" />
  </Link>
);

const SupervisorMobileHome = () => {
  const me = Number(localStorage.getItem("id"));
  const name = localStorage.getItem("name") || "";
  const [d, setD] = useState(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [punching, setPunching] = useState(false);
  const [closeTime, setCloseTime] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const today = todayIST();
    const yesterday = addDays(today, -1);
    const r = await Promise.allSettled([
      getJson(`/api/accounting/closing-status?date=${yesterday}`),
      getJson(`/api/accounting/closing-status?date=${today}`),
      getJson(`/api/expense`),
      getJson(`/api/servicemanagement/pending-payments?scope=centre`),
      getJson(`/api/upi-credits?status=unclaimed&window=today`),
      getWalletsForCentre(),
      getJson(`/api/staffperformance/workspace-init?period=today`),
      getCentreFlags(),
      getMyFlags(),
    ]);
    const [yClose, tClose, expenses, pending, upi, wallets, ws, flags, myFlags] = r.map(val);
    setFailed(r.every((x) => x.status === "rejected"));

    const toApprove = Array.isArray(expenses) ? expenses.filter((e) => e.status === "pending" && Number(e.staff_id) !== me) : null;
    const walletList = Array.isArray(wallets) ? wallets.filter((w) => w.status !== "inactive") : null;
    const sum = (list) => list.reduce((s, w) => s + (Number(w.balance) || 0), 0);
    setD({
      today, yesterday,
      // null = that request failed: the screen then says so instead of showing a false "closed" or ₹0
      yLoaded: r[0].status === "fulfilled", tLoaded: r[1].status === "fulfilled",
      yClose, tClose,
      toApprove, toApproveTotal: (toApprove || []).reduce((s, e) => s + Number(e.amount || 0), 0),
      pending: Array.isArray(pending) ? pending : null,
      pendingDue: (Array.isArray(pending) ? pending : []).reduce((s, p) => s + Number(p.pending_amount || 0), 0),
      upiToMatch: upi?.summary ? Number(upi.summary.unclaimed || 0) : null,
      upiTotal: upi?.summary?.unclaimed_total || 0,
      cash: walletList ? sum(walletList.filter((w) => w.wallet_type === "cash")) : null,
      allWallets: walletList ? sum(walletList) : null,
      mine: ws?.data || null,
      replied: Array.isArray(flags) ? flags.filter((f) => f.status === "answered") : [],
      waitingOnStaff: Array.isArray(flags) ? flags.filter((f) => f.status === "open").length : 0,
      myFlags: Array.isArray(myFlags) ? myFlags : [],
    });
    setLoading(false);
  }, [me]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let alive = true;
    fetchCloseTime().then((ct) => {
      if (!alive) return;
      setCloseTime(ct);
      shouldOpenMyWork(ct); // this counts as the first home visit, so "full dashboard" doesn't jump to My Work
    });
    return () => { alive = false; };
  }, []);

  const att = d?.mine?.todayAttendance;
  const state = !att?.punch_in ? "out" : !att.punch_out ? "in" : "done";
  useWarmLocation(state !== "done");
  const punch = async () => {
    setPunching(true);
    try {
      const type = state === "in" ? "out" : "in";
      const time = nowHM();
      const row = await punchAttendance({ punch_type: type, date: todayIST(), time });
      toast.success(state === "in" ? "Punched out" : "Punched in");
      // Show it straight away; the rest of the screen refreshes behind it
      setD((p) => {
        if (!p?.mine) return p;
        const a = p.mine.todayAttendance;
        const next = row?.punch_in ? { ...a, ...row } : type === "in" ? { ...a, punch_in: time, punch_out: null } : { ...a, punch_out: time };
        return { ...p, mine: { ...p.mine, todayAttendance: next } };
      });
      load();
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to update attendance");
    } finally {
      setPunching(false);
    }
  };

  const yStatus = d?.yClose?.status || "not_closed";
  const tStatus = d?.tClose?.status || "not_closed";
  const yOpenDiff = Number(d?.yClose?.open_short || 0) + Number(d?.yClose?.open_excess || 0);
  const evening = closeTime ? isEvening(closeTime) : false;
  const tasks = d?.mine?.tasks || [];
  const summary = d?.mine?.performance?.summary;
  const nothingWaiting = d && !failed
    && d.myFlags.length === 0 && d.replied.length === 0 && !(d.toApprove?.length) && !(d.pending?.length) && !d.upiToMatch
    && (!d.yLoaded || yStatus === "closed");

  return (
    <div className="-m-3 min-h-full bg-navy-50 md:rounded-2xl p-4 pb-6">
      <header className="mb-4 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-slate-600">{greeting()}</p>
          <h1 className="truncate text-2xl font-semibold text-slate-900">{name}</h1>
          <p className="mt-1 inline-flex items-center gap-1 rounded-lg bg-navy-100 px-2 py-0.5 text-xs font-semibold text-navy-900">
            <FiShield className="h-3.5 w-3.5" aria-hidden="true" /> Supervisor
          </p>
        </div>
        <button type="button" onClick={load} disabled={loading} aria-label="Refresh"
          className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100 disabled:opacity-50">
          <FiRefreshCw className={`h-5 w-5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
        </button>
      </header>

      {failed && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-2xl bg-red-100 px-4 py-3 text-sm text-red-950">
          <span>Couldn't load the centre's details.</span>
          <button type="button" onClick={load} className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold">
            <FiRefreshCw className="h-4 w-4" aria-hidden="true" /> Try again
          </button>
        </div>
      )}

      {/* Centre accounts */}
      <section aria-label="Centre accounts" className="rounded-3xl bg-navy-100 p-4 text-navy-900">
        <div className="flex items-center gap-2">
          {d?.tLoaded && tStatus === "closed"
            ? <FiCheckCircle className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
            : <FiClock className="h-5 w-5 shrink-0" aria-hidden="true" />}
          <p className="text-base font-semibold">
            {!d ? "Today's accounts" : !d.tLoaded ? "Couldn't check today's close"
              : tStatus === "closed" ? "Today is closed"
              : tStatus === "incomplete" ? "Today's close is half done"
              : "Today isn't closed yet"}
          </p>
        </div>
        <p className="mt-1 text-sm text-navy-800">
          {d?.tLoaded && tStatus === "closed"
            ? `Closed${d.tClose.closed_by_name ? ` by ${d.tClose.closed_by_name}` : ""}${Number(d.tClose.cash_variance) ? `. Cash was off by ${rupees(Math.abs(Number(d.tClose.cash_variance)))}.` : ". No cash difference."}`
            : closeTime ? (evening ? "It's evening close time." : `Evening close starts at ${closeTo12h(closeTime)}.`) : "Count the cash and close the day in Accounts."}
        </p>
        <dl className="mt-3 grid grid-cols-2 gap-2">
          <div className="rounded-2xl bg-white/70 p-3">
            <dt className="text-xs text-navy-800">Cash in the centre</dt>
            <dd className="text-xl font-bold">{!d ? "–" : d.cash === null ? "Couldn't load" : rupees(d.cash)}</dd>
          </div>
          <div className="rounded-2xl bg-white/70 p-3">
            <dt className="text-xs text-navy-800">All wallets</dt>
            <dd className="text-xl font-bold">{!d ? "–" : d.allWallets === null ? "Couldn't load" : rupees(d.allWallets)}</dd>
          </div>
        </dl>
        {d?.tLoaded && tStatus === "closed" ? (
          <Link to={ACCOUNTS} className="mt-3 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border border-navy-600 text-base font-semibold text-navy-800">
            Open Accounts
          </Link>
        ) : (
          <>
            <Link to="/dashboard/supervisor/close-day" className="mt-3 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-navy-700 text-base font-semibold text-white">
              Count cash and close the day
            </Link>
            <Link to={ACCOUNTS} className="mt-1 inline-flex min-h-[44px] w-full items-center justify-center text-sm font-semibold text-navy-800">
              Open Accounts
            </Link>
          </>
        )}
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

      {/* Waiting on the supervisor */}
      <h2 className="mb-2 mt-5 px-1 text-base font-semibold text-slate-900">Waiting on you</h2>
      <div className="space-y-2">
        {d?.yLoaded && yStatus !== "closed" && (
          <Row to="/dashboard/supervisor/close-day" icon={FiAlertTriangle} tone="bad"
            title={`${shortDate(d.yesterday)} ${yStatus === "incomplete" ? "close is half done" : "isn't closed"}`}
            sub="Tap to close it, and choose Yesterday" />
        )}
        {d?.yLoaded && yStatus === "closed" && yOpenDiff > 0 && (
          <Row to={ACCOUNTS} icon={FiAlertTriangle} tone="bad"
            title={`${rupees(yOpenDiff)} count difference not booked`}
            sub={`From the ${shortDate(d.yesterday)} wallet count`} />
        )}
        {(d?.myFlags || []).map((f) => (
          <Row key={`m${f.id}`} to={`/dashboard/staff/flagged/${f.id}`} icon={FiFlag} tone="bad"
            title={`Your entry #${f.entry_id} was sent back`} sub={f.reason} />
        ))}
        {d?.replied.length > 0 && (
          <Row to="/dashboard/supervisor/entries" icon={FiFlag}
            title={`${d.replied.length} ${d.replied.length === 1 ? "reply" : "replies"} on entries you sent back`}
            sub={`${d.replied[0].staff_name || "Staff"}: ${d.replied[0].reply}`} />
        )}
        {d?.toApprove?.length > 0 && (
          <Row to="/dashboard/supervisor/expenses" icon={FiDollarSign}
            title={`${plural(d.toApprove.length, "expense")} to approve`} sub={`${rupees(d.toApproveTotal)} in all`} />
        )}
        {d?.pending?.length > 0 && (
          <Row to={ACCOUNTS} state={{ tab: "pending" }} icon={FiClock}
            title={`${plural(d.pending.length, "pending payment")}`} sub={`${rupees(d.pendingDue)} still to collect`} />
        )}
        {d?.upiToMatch > 0 && (
          <Row to={ACCOUNTS} icon={FiSmartphone}
            title={`${plural(d.upiToMatch, "UPI payment")} with no entry`} sub={`${rupees(d.upiTotal)} received today`} />
        )}
        {tasks.length > 0 && (
          <Row to="/dashboard/staff/tasks" icon={FiCheckSquare} title={`${plural(tasks.length, "open task")}`} sub={tasks[0].title} />
        )}
        {nothingWaiting && tasks.length === 0 && (
          <p className="rounded-2xl bg-white px-4 py-4 text-[15px] text-slate-700 shadow-sm">Nothing is waiting on you right now.</p>
        )}
        {!d && <p className="px-1 text-sm text-slate-600">Loading…</p>}
        {d?.waitingOnStaff > 0 && (
          <p className="px-1 text-sm text-slate-600">{d.waitingOnStaff} {d.waitingOnStaff === 1 ? "entry" : "entries"} sent back, waiting for the staff member's reply.</p>
        )}
      </div>

      {/* My own day */}
      <h2 className="mb-2 mt-5 px-1 text-base font-semibold text-slate-900">My day</h2>
      <section aria-label="Attendance" className="rounded-2xl bg-white p-4 shadow-sm">
        <div className="flex items-center gap-3">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${state === "in" ? "bg-emerald-600" : "bg-slate-400"}`} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold text-slate-900">
              {!d?.mine ? "Attendance" : state === "out" ? "Not punched in yet" : state === "in" ? `In at ${to12h(att.punch_in)}` : `Out at ${to12h(att.punch_out)}`}
            </p>
            {state === "in" && att.punch_in_distance_m != null && (
              <p className="inline-flex items-center gap-1 text-sm text-slate-600">
                <FiMapPin className="h-3.5 w-3.5" aria-hidden="true" />{Math.round(att.punch_in_distance_m)} m from the centre
              </p>
            )}
          </div>
          <button type="button" onClick={punch} disabled={punching || !d?.mine}
            className={`inline-flex min-h-[48px] items-center gap-2 rounded-full px-4 text-sm font-semibold disabled:opacity-60 ${
              state === "in" ? "border border-navy-600 text-navy-800" : "bg-navy-700 text-white"
            }`}>
            {punching ? <FiRefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" /> : state === "in" ? <FiLogOut className="h-4 w-4" aria-hidden="true" /> : <FiLogIn className="h-4 w-4" aria-hidden="true" />}
            {punching ? "Wait…" : state === "in" ? "Punch out" : "Punch in"}
          </button>
        </div>
      </section>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-xs text-slate-600">My entries today</p>
          <p className="text-2xl font-bold text-slate-900">{summary ? summary.total_services : "–"}</p>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-xs text-slate-600">Collected by me</p>
          <p className="text-2xl font-bold text-slate-900">{summary ? rupees(summary.total_collected) : "–"}</p>
        </div>
      </div>

      <Link to="/dashboard/supervisor?full=1" className="mt-5 flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-slate-300 text-sm font-semibold text-navy-700">
        <FiMonitor className="h-4 w-4" aria-hidden="true" /> Full dashboard
      </Link>
    </div>
  );
};

export default SupervisorMobileHome;
