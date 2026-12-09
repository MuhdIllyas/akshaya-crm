import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import {
  FiAlertTriangle, FiArrowRight, FiAward, FiBriefcase, FiCalendar, FiCheck, FiClock,
  FiRefreshCw, FiShield, FiTrendingUp, FiUserPlus, FiZap,
} from "react-icons/fi";
import QuickServiceModal from "@/components/QuickServiceModal";
import MiniBars from "@/components/MiniBars";
import StaffName from "@/components/staff/StaffName";
import { getTokens } from "/src/services/serviceService";
import { getWalletsForCentre } from "@/services/walletService";
import { punchAttendance, getAllAttendance } from "/src/services/salaryService";
import { todayIST, addDays, ymdIST } from "../utils/dates";
import { fetchCloseTime, shouldOpenMyWork, isEvening, to12h } from "../utils/supervisorHome";

/* Supervisor home (navy with gold accents; works in light and dark mode): the centre's accounts first, then the
   supervisor's own work, applications, performance and events. The full
   staff dashboard (token queue, online work and so on) is under My Work.
   Every number comes from the same routes the Accounts, Expense Approvals
   and staff pages use, so it is limited to the supervisor's centre. */

const API = import.meta.env.VITE_API_URL;
const ACCOUNTS = "/dashboard/supervisor/accounts";
const EXPENSES = "/dashboard/supervisor/expenses";
const MY_WORK = "/dashboard/supervisor/mywork";

const getJson = async (path) => {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
};
const val = (r) => (r.status === "fulfilled" ? r.value : null);

const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const shortDate = (d) =>
  new Date(String(d).length === 10 ? `${d}T00:00:00+05:30` : d).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const greeting = (h) => (h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening");
const CLOSE_LABEL = { closed: "Closed", incomplete: "Checklist not done", not_closed: "Not closed" };

async function loadCentre(me) {
  const today = todayIST();
  const yesterday = addDays(today, -1);
  const [yClose, tClose, expenses, pending, upi, wallets] = await Promise.allSettled([
    getJson(`/api/accounting/closing-status?date=${yesterday}`),
    getJson(`/api/accounting/closing-status?date=${today}`),
    getJson(`/api/expense`),
    getJson(`/api/servicemanagement/pending-payments?scope=centre`),
    // today's UPI payments with no entry yet (bank statements are checked at the evening close, not here)
    getJson(`/api/upi-credits?status=unclaimed&window=today`),
    getWalletsForCentre(),
  ]);

  const walletList = Array.isArray(val(wallets)) ? val(wallets) : [];

  const toApprove = (val(expenses) || []).filter((e) => e.status === "pending" && Number(e.staff_id) !== me);
  const oldestExpense = [...toApprove].sort((a, b) => String(a.expense_date).localeCompare(String(b.expense_date)))[0];
  const pendingList = Array.isArray(val(pending)) ? val(pending) : null;

  // Centre money by wallet type
  const byType = {};
  for (const w of walletList.filter((w) => w.status !== "inactive")) {
    const k = w.wallet_type || "other";
    byType[k] = byType[k] || { count: 0, total: 0 };
    byType[k].count += 1;
    byType[k].total += Number(w.balance) || 0;
  }

  return {
    yesterday, today,
    yClose: val(yClose), tClose: val(tClose),
    toApprove: val(expenses) ? toApprove.length : null,
    toApproveTotal: toApprove.reduce((s, e) => s + Number(e.amount || 0), 0),
    oldestExpense: oldestExpense ? { id: oldestExpense.id, date: String(oldestExpense.expense_date).slice(0, 10) } : null,
    pending: pendingList,
    pendingDue: (pendingList || []).reduce((s, p) => s + Number(p.pending_amount || 0), 0),
    upiUnclaimed: val(upi)?.summary ? val(upi).summary.unclaimed : null,
    upiUnclaimedTotal: val(upi)?.summary?.unclaimed_total || 0,
    walletsLoaded: wallets.status === "fulfilled",
    walletList,
    byType,
  };
}

async function loadMine(me, centreId) {
  const [ws, stats, tokens] = await Promise.allSettled([
    getJson(`/api/staffperformance/workspace-init?period=month`),
    getJson(`/api/servicetracking/stats?staff=${me}`),
    getTokens(centreId, "all", { scope: "mine" }),
  ]);
  const data = val(ws)?.data || {};
  const tokenList = val(tokens)?.data || [];
  const activeTokens = tokenList.filter((t) => {
    const s = String(t.staffId || "").trim();
    return (s === String(me) || !s || s === "null") && t.status !== "completed" && t.status !== "cancelled";
  }).length;
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const events = (data.events || [])
    .filter((e) => !e.assigned_to || String(e.assigned_to) === String(me))
    .map((e) => ({ ...e, _d: new Date(e.date || e.start_datetime) }))
    .filter((e) => !isNaN(e._d) && e._d >= now)
    .sort((a, b) => a._d - b._d);
  return {
    loaded: ws.status === "fulfilled",
    perf: data.performance || null,
    attendance: data.todayAttendance || null,
    tasks: (data.tasks || []).length,
    onlineQueue: (data.onlinePending || []).length,
    onlineMine: (data.onlineProcessing || []).length,
    events,
    stats: val(stats),
    activeTokens: val(tokens) ? activeTokens : null,
  };
}

// ---------- small building blocks ----------

const CARD = "rounded-[20px] border border-stone-200 bg-white";
const SECTION_TITLE = "text-[22px] font-extrabold tracking-tight text-slate-900";
const PILL = "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold transition-colors";

const SectionHead = ({ id, title, action }) => (
  <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
    <h2 id={id} className={SECTION_TITLE}>{title}</h2>
    {action}
  </div>
);

const ArrowLink = ({ to, state, children }) => (
  <Link to={to} state={state} className="inline-flex min-h-[36px] items-center gap-1 text-sm font-semibold text-navy-700 hover:underline">
    {children} <FiArrowRight className="h-4 w-4" aria-hidden="true" />
  </Link>
);

const TONE = {
  bad: "border-rose-200 bg-rose-50",
  warn: "border-amber-200 bg-amber-50",
  ok: "border-emerald-200 bg-emerald-50",
  idle: "border-stone-200 bg-white",
};
const TONE_LABEL = { bad: "text-rose-700", warn: "text-amber-800", ok: "text-emerald-700", idle: "text-stone-600" };
const TONE_DOT = { bad: "bg-rose-500", warn: "bg-amber-400", ok: "bg-emerald-500", idle: "bg-stone-300" };

const Tile = ({ to, state, tone, label, value, sub }) => (
  <Link to={to} state={state} className={`flex flex-col gap-1 rounded-[20px] border p-5 transition-colors hover:border-navy-200 ${TONE[tone]}`}>
    <span className={`flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.08em] ${TONE_LABEL[tone]}`}>
      <span className={`h-2 w-2 rounded-full ${TONE_DOT[tone]}`} aria-hidden="true" /> {label}
    </span>
    <span className="mt-1 text-2xl font-extrabold leading-tight tracking-tight text-slate-900">{value}</span>
    {sub && <span className="text-xs text-stone-600">{sub}</span>}
  </Link>
);

const WALLET_TYPE_BAR = { cash: "bg-amber-400", digital: "bg-sky-500", bank: "bg-emerald-500" };

// ---------- page ----------

const SupervisorDashboard = () => {
  const me = Number(localStorage.getItem("id"));
  const centreId = localStorage.getItem("centre_id");
  const firstName = (localStorage.getItem("name") || "").split(" ")[0] || "there";
  const initials = (localStorage.getItem("name") || localStorage.getItem("username") || "S")
    .split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);
  const rawPhoto = localStorage.getItem("photo");
  const photoUrl = rawPhoto && rawPhoto !== "null" && rawPhoto !== "undefined"
    ? (rawPhoto.startsWith("http") || rawPhoto.startsWith("data:image") ? rawPhoto : `${API}${rawPhoto}`)
    : null;
  const [photoError, setPhotoError] = useState(false);

  const [centre, setCentre] = useState(null);
  const [mine, setMine] = useState(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(new Date());
  const [punching, setPunching] = useState(false);
  const [showQuick, setShowQuick] = useState(false);
  const [closeTime, setCloseTime] = useState(null);
  const [attendanceHistory, setAttendanceHistory] = useState(null); // this + last month's punches, for the Hours Worked banner slide
  const navigate = useNavigate();

  // During the day the first home visit of a login opens My Work (the supervisor's staff work);
  // from the centre's evening time it stays here for the close
  useEffect(() => {
    let alive = true;
    fetchCloseTime().then((ct) => {
      if (!alive) return;
      setCloseTime(ct);
      if (shouldOpenMyWork(ct)) navigate(MY_WORK, { replace: true });
    });
    return () => { alive = false; };
  }, [navigate]);

  const refresh = useCallback(() => {
    setLoading(true);
    Promise.allSettled([loadCentre(me), loadMine(me, centreId)])
      .then(([c, m]) => {
        if (c.status === "fulfilled") setCentre(c.value);
        if (m.status === "fulfilled") setMine(m.value);
        if (c.status === "rejected" && m.status === "rejected") toast.error("Couldn't load the dashboard");
      })
      .finally(() => setLoading(false));
  }, [me, centreId]);

  useEffect(() => { refresh(); }, [refresh]);

  // This + last month's punches (so a rolling 7-day window never falls off the edge of a month),
  // just for the "Hours Worked" banner slide.
  useEffect(() => {
    const today = new Date();
    const thisMonth = today.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);
    const prev = new Date(today);
    prev.setMonth(prev.getMonth() - 1);
    const prevMonth = prev.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);
    Promise.all([getAllAttendance(thisMonth), getAllAttendance(prevMonth)])
      .then(([a, b]) => setAttendanceHistory([...(a || []), ...(b || [])]))
      .catch(() => setAttendanceHistory([]));
  }, []);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  const myWallets = useMemo(
    () => (centre?.walletList || []).filter((w) => String(w.assigned_staff_id) === String(me)),
    [centre, me]
  );
  const myWalletsTotal = myWallets.reduce((s, w) => s + (Number(w.balance) || 0), 0);

  const att = mine?.attendance;
  const punchState = !att || !att.punch_in ? "out" : !att.punch_out ? "in" : "done";
  const punch = async () => {
    setPunching(true);
    try {
      const d = new Date();
      await punchAttendance({
        punch_type: punchState === "in" ? "out" : "in",
        date: d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
        time: d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }),
      });
      toast.success(punchState === "in" ? "Punched out" : "Punched in");
      setMine(await loadMine(me, centreId));
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to update attendance");
    } finally {
      setPunching(false);
    }
  };

  // ----- centre accounts -----
  const y = centre?.yClose;
  const yStatus = y?.status || "not_closed";
  const variance = Number(y?.cash_variance || 0);
  const openDiff = Number(y?.open_short || 0) + Number(y?.open_excess || 0);
  // Wallet count differences found that day, settled or not. A shortage booked
  // as an expense before the count leaves cash_variance at 0, but it was still a loss.
  const shortTotal = Number(y?.short_total || 0);
  const excessTotal = Number(y?.excess_total || 0);
  const countDiffs = (Array.isArray(y?.wallet_diffs) ? y.wallet_diffs : []).filter((d) => Number(d.variance));
  const countText = countDiffs
    .map((d) => `${d.wallet} ${Number(d.variance) < 0 ? "short" : "excess"} ${rupees(Math.abs(Number(d.variance)))}`)
    .join(", ");
  const hadDiff = !!variance || shortTotal > 0 || excessTotal > 0;
  const closeLine = !y || yStatus !== "closed"
    ? null
    : variance
      ? `Cash off by ${rupees(Math.abs(variance))}`
      : countDiffs.length
        ? `${countText}${openDiff ? "" : " (booked)"}`
        : "No cash difference";
  const toMatch = centre?.upiUnclaimed || 0;
  const matchUnknown = centre && centre.upiUnclaimed === null;
  // Today's entries (India date) that are still unpaid, newest first: a quick view for the evening
  const pendingToday = useMemo(() => {
    const today = todayIST();
    return (centre?.pending || [])
      .filter((p) => p.created_at && ymdIST(p.created_at) === today)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }, [centre]);
  const pendingTodayDue = pendingToday.reduce((s, p) => s + Number(p.pending_amount || 0), 0);
  const typeLabel = { cash: "Cash", digital: "Digital", bank: "Bank" };
  // null = unknown (wallets not loaded), so nothing shows a false ₹0
  const cashTotal = centre?.walletsLoaded ? (centre.byType.cash?.total ?? 0) : null;
  const allTotal = centre?.walletsLoaded ? Object.values(centre.byType).reduce((s, t) => s + t.total, 0) : null;

  // ----- my work -----
  const stats = mine?.stats;
  const appsTotal = Number(stats?.total || 0);
  const pct = (n) => (appsTotal ? `${(Number(n || 0) / appsTotal) * 100}%` : "0%");
  const score = Math.round(Number(mine?.perf?.summary?.incentive_score || 0));
  const scoreLabel = score >= 80 ? "Excellent" : score >= 60 ? "Good" : score >= 40 ? "Average" : "Needs improvement";
  const target = mine?.perf?.target;

  const trendMonths = (target?.history || []).filter((h) => h.target > 0).reverse().slice(-6); // oldest -> newest
  const trendMaxPercent = Math.max(100, ...trendMonths.map((h) => h.percent || 0));
  const trendMaxAchieved = Math.max(1, ...trendMonths.map((h) => h.achieved || 0));
  const lastMonthHistory = trendMonths[trendMonths.length - 1];
  const prevMonthHistory = trendMonths[trendMonths.length - 2];
  const chargeGrowthPct = prevMonthHistory?.achieved
    ? Math.round(((lastMonthHistory.achieved - prevMonthHistory.achieved) / prevMonthHistory.achieved) * 100)
    : null;

  // Last 7 days of hours worked, live for today if still punched in
  const hoursByDate = {};
  (attendanceHistory || []).forEach((a) => { hoursByDate[a.date] = parseFloat(a.hours) || 0; });
  const todayKeyIST = now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  if (att?.punch_in && !att?.punch_out) {
    const [h, m] = att.punch_in.split(":").map(Number);
    const punchInAt = new Date(now);
    punchInAt.setHours(h, m, 0, 0);
    hoursByDate[todayKeyIST] = Math.round(Math.max(0, (now - punchInAt) / 36e5) * 10) / 10;
  }
  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now);
    d.setDate(d.getDate() - (6 - i));
    const key = d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    return { key, hours: hoursByDate[key] || 0, label: d.toLocaleDateString("en-IN", { weekday: "short", timeZone: "Asia/Kolkata" }) };
  });
  const weeklyHours = last7Days.reduce((s, d) => s + d.hours, 0);
  const maxDailyHours = Math.max(8, ...last7Days.map((d) => d.hours));

  const monthShort = (m) => new Date(m).toLocaleString("en-IN", { month: "short" });
  const closeTone = !y ? "idle" : yStatus === "closed" ? (hadDiff ? "warn" : "ok") : "bad";
  const pendingCount = centre?.pending?.length || 0;
  const toApprove = centre?.toApprove || 0;

  // One-line summary of what the centre still needs tonight
  const todo = centre
    ? [
        y && yStatus !== "closed" && `${shortDate(centre.yesterday)} isn't closed`,
        pendingCount > 0 && `${pendingCount} pending payment${pendingCount === 1 ? "" : "s"}`,
        toApprove > 0 && `${toApprove} expense${toApprove === 1 ? "" : "s"} to approve`,
        !matchUnknown && toMatch > 0 && `${toMatch} UPI payment${toMatch === 1 ? "" : "s"} to match`,
      ].filter(Boolean)
    : null;

  const insightCards = [
    trendMonths.length >= 2 && {
      key: "trend",
      title: "Target trend",
      note: `last ${trendMonths.length} months`,
      body: (
        <MiniBars
          max={trendMaxPercent}
          bars={trendMonths.map((h, i) => ({ key: h.month, label: monthShort(h.month), value: h.percent || 0, display: `${Math.round(h.percent || 0)}%`, color: (h.percent || 0) >= 100 ? "bg-emerald-500" : i === trendMonths.length - 1 ? "bg-navy-700" : "bg-navy-100" }))}
        />
      ),
    },
    trendMonths.length >= 2 && {
      key: "charge-growth",
      title: "Service charge growth",
      note: chargeGrowthPct !== null ? `${chargeGrowthPct >= 0 ? "↑" : "↓"} ${Math.abs(chargeGrowthPct)}% vs last month` : null,
      noteTone: chargeGrowthPct !== null && chargeGrowthPct < 0 ? "text-rose-700" : "text-emerald-700",
      body: (
        <MiniBars
          max={trendMaxAchieved}
          bars={trendMonths.map((h, i) => ({ key: h.month, label: monthShort(h.month), value: h.achieved || 0, display: rupees(h.achieved || 0), color: i === trendMonths.length - 1 ? "bg-navy-700" : "bg-navy-100" }))}
        />
      ),
    },
    attendanceHistory !== null && {
      key: "attendance",
      title: "Hours worked",
      note: `${weeklyHours.toFixed(1)}h · last 7 days`,
      body: (
        <MiniBars
          max={maxDailyHours}
          bars={last7Days.map((d, i) => ({ key: d.key, label: d.label, value: d.hours, display: d.hours > 0 ? `${d.hours.toFixed(1)}h` : "–", color: i === last7Days.length - 1 ? "bg-amber-400" : "bg-navy-100" }))}
        />
      ),
    },
  ].filter(Boolean);

  return (
    <div className="min-h-screen bg-stone-50 text-slate-900">
      <div className="mx-auto flex w-full max-w-[1800px] flex-col gap-10 px-4 pb-28 pt-6 sm:px-8 2xl:px-12">

        {/* ===== Top bar ===== */}
        <nav aria-label="Dashboard controls" className="flex flex-wrap items-center gap-3 border-b border-stone-200 pb-5">
          <div className="mr-auto">
            <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.12em] text-navy-700">
              <FiShield className="h-3.5 w-3.5" aria-hidden="true" /> Supervisor · Centre accounts
            </p>
            <p className="mt-0.5 text-sm text-stone-600">
              {closeTime
                ? isEvening(closeTime, now)
                  ? <strong className="font-semibold text-amber-800">Evening close time</strong>
                  : `Evening close from ${to12h(closeTime)}`
                : "Your centre's accounts, then your own work"}
            </p>
          </div>
          <button type="button" onClick={refresh} disabled={loading} aria-label="Refresh" title="Refresh"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-stone-300 bg-white text-stone-600 hover:bg-stone-100 disabled:opacity-50">
            <FiRefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>
        </nav>

        {/* ===== Hero: greeting, tonight's summary, quick actions + clock / attendance / wallet ===== */}
        <section aria-label="Welcome" className="flex flex-col gap-8 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1">
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-navy-100 text-lg font-extrabold text-navy-700">
                {photoUrl && !photoError ? (
                  <img src={photoUrl} alt="Profile" className="h-full w-full object-cover" onError={() => setPhotoError(true)} />
                ) : (
                  initials
                )}
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold tracking-wide text-amber-900 ring-1 ring-amber-200">
                <FiShield className="h-3.5 w-3.5" aria-hidden="true" /> SUPERVISOR
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" /> Online
              </span>
              <button type="button" onClick={() => navigate("/dashboard/my-profile")} className="min-h-[36px] text-sm font-semibold text-navy-700 hover:underline">
                View Profile
              </button>
            </div>
            <h1 className="text-4xl font-extrabold leading-[1.05] tracking-tight text-slate-900 sm:text-5xl">
              {greeting(now.getHours())}, {firstName}!
            </h1>
            <p className="mt-4 max-w-2xl text-lg leading-relaxed text-stone-600">
              {!todo ? "Loading your centre…" : todo.length === 0
                ? <>The centre is <b className="text-emerald-700">all caught up</b>: nothing waiting on you right now.</>
                : <>Waiting on you: {todo.map((t, i) => (
                    <React.Fragment key={t}>{i > 0 && (i === todo.length - 1 ? " and " : ", ")}<b className="text-slate-900">{t}</b></React.Fragment>
                  ))}.</>}
            </p>
            <div className="mt-6 flex flex-wrap gap-2.5">
              <Link to={ACCOUNTS} className={`${PILL} bg-navy-700 text-white hover:bg-navy-800`}>
                <FiClock className="h-4 w-4" aria-hidden="true" /> Tonight's close
              </Link>
              <button type="button" onClick={() => setShowQuick(true)} className={`${PILL} border border-stone-300 bg-white text-slate-900 hover:bg-stone-100`}>
                <FiZap className="h-4 w-4" aria-hidden="true" /> Quick Service
              </button>
              <Link to="/dashboard/staff/service_entry" className={`${PILL} border border-stone-300 bg-white text-slate-900 hover:bg-stone-100`}>
                <FiUserPlus className="h-4 w-4" aria-hidden="true" /> Entry for a staff member
              </Link>
              <Link to={MY_WORK} className={`${PILL} border border-stone-300 bg-white text-slate-900 hover:bg-stone-100`}>
                <FiBriefcase className="h-4 w-4" aria-hidden="true" /> My Work
              </Link>
            </div>
          </div>

          <div className={`${CARD} flex w-full shrink-0 flex-col gap-4 p-5 lg:w-[340px] 2xl:w-[380px]`}>
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-2xl font-extrabold tracking-tight text-slate-900">
                {now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
              </p>
              <p className="text-right text-xs text-stone-600">
                {now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
              </p>
            </div>

            <div role="status" className={`flex items-center gap-3 rounded-2xl border p-3.5 ${!mine ? "border-stone-200 bg-stone-50" : punchState === "out" ? "border-rose-200 bg-rose-50" : punchState === "in" ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${!mine ? "bg-stone-300" : punchState === "out" ? "bg-rose-500" : punchState === "in" ? "bg-emerald-500" : "bg-amber-500"}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-stone-600">Attendance</p>
                <p className={`text-sm font-bold ${!mine ? "text-slate-900" : punchState === "out" ? "text-rose-900" : punchState === "in" ? "text-emerald-900" : "text-amber-900"}`}>
                  {!mine ? "…" : punchState === "out" ? "Not punched in" : punchState === "in" ? `In since ${String(att.punch_in).slice(0, 5)}` : `Out at ${String(att.punch_out).slice(0, 5)}`}
                </p>
              </div>
            </div>
            {mine && punchState !== "done" && (
              <button type="button" onClick={punch} disabled={punching}
                className={`${PILL} w-full text-white disabled:opacity-60 ${punchState === "out" ? "bg-rose-600 hover:bg-rose-700" : "bg-navy-700 hover:bg-navy-800"}`}>
                {punching ? "Saving…" : punchState === "out" ? "Punch in" : "Punch out"}
              </button>
            )}

            <div className="border-t border-stone-200 pt-4">
              <p className="flex items-center gap-1.5 text-xs text-stone-600">
                <FiBriefcase className="h-3.5 w-3.5" aria-hidden="true" /> {myWallets.length > 1 ? `My wallets · ${myWallets.length}` : "My wallet"}
              </p>
              {myWallets.length === 0 ? (
                <p className="mt-1 text-sm text-stone-600">{!centre ? "…" : centre.walletsLoaded ? "None assigned" : "Couldn't load"}</p>
              ) : (
                <>
                  <p className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900">{rupees(myWalletsTotal)}</p>
                  <p className="truncate text-xs text-stone-600">{myWallets.map((w) => w.name).join(", ")}</p>
                </>
              )}
            </div>
          </div>
        </section>

        <main className="flex flex-col gap-10">
          {/* Wallets below zero: saved anyway (the money had moved), explained at the close */}
          {centre && centre.walletList.some((w) => Number(w.balance) < 0) && (
            <div role="alert" className="-mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3 text-sm text-rose-900">
              <strong className="font-semibold">Below zero:</strong>
              <span className="min-w-[200px] flex-1">
                {centre.walletList.filter((w) => Number(w.balance) < 0).map((w) => `${w.name} −${rupees(Math.abs(w.balance))}`).join(" · ")}.
                {" "}Record the transfer or the missing credit before the evening close.
              </span>
              <Link to={ACCOUNTS} className="inline-flex min-h-[40px] items-center rounded-full border border-rose-200 bg-white px-4 font-semibold text-rose-800 hover:bg-rose-100">
                Open Accounts
              </Link>
            </div>
          )}

          {/* ===== Centre accounts ===== */}
          <section aria-labelledby="sv-centre">
            <SectionHead id="sv-centre" title="Centre accounts" action={<ArrowLink to={ACCOUNTS}>Open Accounts</ArrowLink>} />
            {!centre ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true">
                {[0, 1, 2, 3].map((i) => <div key={i} className="h-32 animate-pulse rounded-[20px] bg-stone-200" />)}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)_minmax(0,1.2fr)]">
                {/* close */}
                <div className={`flex flex-col gap-2 rounded-[20px] border p-5 ${TONE[closeTone]}`}>
                  <span className={`flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.08em] ${TONE_LABEL[closeTone]}`}>
                    <span className={`h-2 w-2 rounded-full ${TONE_DOT[closeTone]}`} aria-hidden="true" /> Close · {shortDate(centre.yesterday)}
                  </span>
                  <span className="text-3xl font-extrabold tracking-tight text-slate-900">{!y ? "Couldn't load" : CLOSE_LABEL[yStatus]}</span>
                  <span className="text-sm text-stone-600">
                    {y && yStatus === "closed"
                      ? `${y.closed_by_name ? `By ${y.closed_by_name}. ` : ""}${closeLine}`
                      : "Count the cash and finish the nightly checklist"}
                  </span>
                  <span className="text-sm text-stone-600">
                    Today ({shortDate(centre.today)}): <strong className="font-semibold text-slate-900">{centre.tClose?.status === "closed" ? "closed" : "open"}</strong>
                  </span>
                  <Link to={ACCOUNTS} className="mt-auto inline-flex min-h-[40px] items-center justify-center self-start rounded-full bg-navy-700 px-5 text-sm font-semibold text-white hover:bg-navy-800">
                    {y && yStatus === "closed" ? "Open Accounts" : "Close the day"}
                  </Link>
                </div>

                {/* tiles */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Tile to={ACCOUNTS} state={{ tab: "pending" }}
                    tone={centre.pending === null ? "idle" : centre.pending.length ? "warn" : "ok"}
                    label="Pending payments"
                    value={centre.pending === null ? "Couldn't load" : centre.pending.length || "None"}
                    sub={centre.pending?.length ? `${rupees(centre.pendingDue)} due · all staff` : "Nothing to collect"} />
                  <Tile to={EXPENSES} state={centre.oldestExpense ? { openExpenseId: centre.oldestExpense.id } : undefined}
                    tone={centre.toApprove === null ? "idle" : centre.toApprove ? "warn" : "ok"}
                    label="Expenses to approve"
                    value={centre.toApprove === null ? "Couldn't load" : centre.toApprove ? `${centre.toApprove} · ${rupees(centre.toApproveTotal)}` : "None"}
                    sub={centre.oldestExpense ? `Oldest from ${shortDate(centre.oldestExpense.date)}` : "All approved"} />
                  <Tile to={ACCOUNTS}
                    tone={matchUnknown ? "idle" : toMatch ? "warn" : "ok"}
                    label="UPI to match · today"
                    value={matchUnknown ? "Couldn't load" : toMatch || "None"}
                    sub={matchUnknown ? "UPI check" : toMatch ? `${rupees(centre.upiUnclaimedTotal)} with no entry yet` : "Every UPI payment has an entry"} />
                  <Tile to={ACCOUNTS}
                    tone={!y ? "idle" : openDiff ? "warn" : "ok"}
                    label="Wallet differences"
                    value={!y ? "Couldn't load" : openDiff ? rupees(openDiff) : shortTotal || excessTotal ? "Settled" : "None"}
                    sub={openDiff
                      ? `Short ${rupees(y.open_short)} · Excess ${rupees(y.open_excess)}`
                      : shortTotal || excessTotal
                        ? `${shortTotal ? `Short ${rupees(shortTotal)} booked as expense` : ""}${shortTotal && excessTotal ? " · " : ""}${excessTotal ? `Excess ${rupees(excessTotal)} booked as income` : ""}`
                        : "Nothing to settle"} />
                </div>

                {/* money */}
                <div className={`${CARD} flex flex-col gap-3 p-5`}>
                  <span className="text-xs font-bold uppercase tracking-[0.08em] text-stone-600">Centre money</span>
                  {!centre.walletsLoaded && <span className="text-sm text-stone-600">Couldn't load the wallets.</span>}
                  <div className="flex items-baseline justify-between"><span className="text-sm text-stone-600">All wallets</span><span className="text-3xl font-extrabold tracking-tight">{allTotal === null ? "–" : rupees(allTotal)}</span></div>
                  <div className="flex items-baseline justify-between"><span className="text-sm text-stone-600">Cash</span><span className="text-xl font-bold">{cashTotal === null ? "–" : rupees(cashTotal)}</span></div>
                  {centre.walletsLoaded && allTotal > 0 && (
                    <div className="flex h-2.5 overflow-hidden rounded-full bg-stone-100" aria-hidden="true">
                      {Object.entries(centre.byType).map(([k, t]) => (
                        <div key={k} className={WALLET_TYPE_BAR[k] || "bg-stone-400"} style={{ width: `${(Math.max(0, t.total) / allTotal) * 100}%` }} />
                      ))}
                    </div>
                  )}
                  <ul className="flex flex-col gap-1.5 border-t border-stone-100 pt-3 text-sm">
                    {Object.entries(centre.byType).map(([k, t]) => (
                      <li key={k} className="flex items-center justify-between gap-3">
                        <span className="flex items-center gap-2 text-stone-600">
                          <span className={`h-2 w-2 rounded-sm ${WALLET_TYPE_BAR[k] || "bg-stone-400"}`} aria-hidden="true" />
                          {typeLabel[k] || k} · {t.count} wallet{t.count === 1 ? "" : "s"}
                        </span>
                        <span className="font-semibold text-slate-900">{rupees(t.total)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </section>

          {/* ===== Today's pending payments ===== */}
          <section aria-labelledby="sv-pending">
            <SectionHead
              id="sv-pending"
              title={pendingToday.length ? `Today's pending payments · ${rupees(pendingTodayDue)} due` : "Today's pending payments"}
              action={centre?.pending?.length ? <ArrowLink to={ACCOUNTS} state={{ tab: "pending" }}>See all {centre.pending.length}</ArrowLink> : null}
            />
            {!centre ? (
              <div className="h-32 animate-pulse rounded-[20px] bg-stone-200" aria-busy="true" />
            ) : centre.pending === null ? (
              <p className="text-sm text-stone-600">Couldn't load pending payments.</p>
            ) : pendingToday.length === 0 ? (
              <p className={`${CARD} flex flex-wrap items-center gap-2 px-5 py-4 text-sm text-emerald-700`}>
                <FiCheck className="h-4 w-4" aria-hidden="true" /> No pending payments from today
                {centre.pending.length > 0 && <span className="text-stone-600">· {centre.pending.length} older in the full list</span>}
              </p>
            ) : (
              <div className={`${CARD} overflow-hidden`}>
                <div className="relative overflow-x-auto">
                  <table className="w-full min-w-[560px] text-sm">
                    <thead>
                      <tr className="bg-stone-50 text-left text-xs uppercase tracking-wide text-stone-600">
                        <th className="px-5 py-3 font-semibold">Service</th>
                        <th className="px-5 py-3 font-semibold">Staff</th>
                        <th className="px-5 py-3 font-semibold">Time</th>
                        <th className="px-5 py-3 text-right font-semibold">Total</th>
                        <th className="px-5 py-3 text-right font-semibold">Due</th>
                        <th className="px-5 py-3"><span className="sr-only">Action</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {pendingToday.map((p) => (
                        <tr key={p.service_entry_id} className="border-t border-stone-100">
                          <td className="px-5 py-3">
                            <div className="font-semibold text-slate-900">{p.service_name || "Service"}{p.subcategory_name ? ` · ${p.subcategory_name}` : ""}</div>
                            <div className="text-xs text-stone-600">{p.customer_name || "Customer"} · ID {p.service_entry_id}</div>
                          </td>
                          <td className="px-5 py-3"><StaffName id={p.staff_id} name={p.staff_name} showDot={false} /></td>
                          <td className="px-5 py-3 text-stone-600">{new Date(p.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}</td>
                          <td className="px-5 py-3 text-right">{rupees(p.total_charges)}</td>
                          <td className="px-5 py-3 text-right font-bold text-amber-700">{rupees(p.pending_amount)}</td>
                          <td className="px-5 py-3 text-right">
                            <Link to={ACCOUNTS} state={{ tab: "pending" }} className="inline-flex min-h-[36px] items-center rounded-full border border-amber-300 px-4 font-semibold text-navy-800 hover:bg-amber-50">
                              Receive
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="border-t border-stone-100 px-5 py-3 text-xs text-stone-600">Today's entries only, newest first. Older ones are under See all. The money counts for each staff member, whoever collects it.</p>
              </div>
            )}
          </section>

          {/* ===== My work ===== */}
          <section aria-labelledby="sv-work">
            <SectionHead id="sv-work" title="My work" action={<ArrowLink to={MY_WORK}>Open My Work</ArrowLink>} />
            <dl className="grid grid-cols-2 border-y border-stone-200 lg:grid-cols-4">
              {[
                ["My tokens", mine?.activeTokens],
                ["Online queue", mine ? mine.onlineQueue : null],
                ["My online work", mine ? mine.onlineMine : null],
                ["Pending tasks", mine ? mine.tasks : null],
              ].map(([label, value]) => (
                <div key={label} className="py-5 pr-4">
                  <dd className="text-4xl font-extrabold leading-none tracking-tight text-slate-900 sm:text-[44px]">{value ?? "–"}</dd>
                  <dt className="mt-2 text-sm text-stone-600">{label}</dt>
                </div>
              ))}
            </dl>
          </section>

          {/* ===== Applications, performance, events ===== */}
          <section className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
            <div aria-labelledby="sv-apps">
              <SectionHead id="sv-apps" title="My applications" action={<ArrowLink to="/dashboard/staff/track_service">Track</ArrowLink>} />
              <div className={`${CARD} p-5`}>
                <p className="text-3xl font-extrabold tracking-tight text-slate-900">{stats ? appsTotal : "–"} <span className="text-sm font-medium text-stone-600">in all</span></p>
                <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-stone-100" role="img"
                  aria-label={stats ? `${stats.pending || 0} pending, ${stats.in_progress || 0} in progress, ${stats.completed || 0} completed, ${stats.delayed || 0} delayed` : "Loading"}>
                  <div className="bg-amber-400" style={{ width: pct(stats?.pending) }} />
                  <div className="bg-sky-500" style={{ width: pct(stats?.in_progress) }} />
                  <div className="bg-emerald-500" style={{ width: pct(stats?.completed) }} />
                  <div className="bg-rose-500" style={{ width: pct(stats?.delayed) }} />
                </div>
                <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  {[
                    ["Pending", stats?.pending, "bg-amber-400"],
                    ["In progress", stats?.in_progress, "bg-sky-500"],
                    ["Completed", stats?.completed, "bg-emerald-500"],
                    ["Delayed", stats?.delayed, "bg-rose-500"],
                  ].map(([label, value, dot]) => (
                    <li key={label} className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
                      <span className="text-stone-600">{label}</span>
                      <strong className="ml-auto text-slate-900">{value ?? "–"}</strong>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div aria-labelledby="sv-perf">
              <SectionHead id="sv-perf" title="My performance" action={<ArrowLink to="/dashboard/staff/performance">Performance</ArrowLink>} />
              <div className={`${CARD} p-5`}>
                {!mine ? (
                  <div className="h-40 animate-pulse rounded-xl bg-stone-200" aria-busy="true" />
                ) : !mine.perf ? (
                  <p className="text-sm text-stone-600">Couldn't load your performance.</p>
                ) : (
                  <>
                    <p className="text-sm text-stone-600 flex items-center gap-1.5"><FiAward className="h-4 w-4 text-navy-700" aria-hidden="true" /> Performance score</p>
                    <p className="mt-1 text-4xl font-extrabold tracking-tight text-slate-900">
                      {score}%{" "}
                      <span className="inline-flex rounded-full bg-navy-50 px-2.5 py-0.5 align-middle text-xs font-semibold text-navy-700">{scoreLabel}</span>
                    </p>
                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-stone-100" role="img" aria-label={`Performance score ${score} percent`}>
                      <div className="h-full rounded-full bg-navy-700" style={{ width: `${Math.min(score, 100)}%` }} />
                    </div>
                    <p className="mt-2 text-sm text-stone-600">Collection rate {Math.round(mine.perf.summary?.collection_rate || 0)}% · {mine.perf.summary?.total_services || 0} services this month</p>
                    <div className="mt-5 rounded-2xl border border-stone-200 bg-stone-50 p-4">
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-900"><FiTrendingUp className="h-4 w-4 text-amber-600" aria-hidden="true" /> Monthly target</div>
                      {target?.monthly_target ? (
                        <>
                          <div className="mt-2 text-sm text-stone-600">{rupees(target.current_achieved)} of {rupees(target.monthly_target)}</div>
                          <div className="mt-2 h-2 overflow-hidden rounded-full bg-stone-200">
                            <div className="h-full rounded-full bg-amber-400" style={{ width: `${Math.min(Number(target.progress_percentage || 0), 100)}%` }} />
                          </div>
                        </>
                      ) : (
                        <div className="mt-1 text-sm text-stone-600">No target set for this month yet</div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>

            <div aria-labelledby="sv-events">
              <SectionHead id="sv-events" title="Upcoming" action={<ArrowLink to="/dashboard/staff/calendar">Calendar</ArrowLink>} />
              {!mine ? (
                <div className="h-40 animate-pulse rounded-xl bg-stone-200" aria-busy="true" />
              ) : mine.events.length === 0 ? (
                <p className="flex items-center gap-2 border-t border-stone-200 py-6 text-sm text-stone-600"><FiCalendar className="h-4 w-4" aria-hidden="true" /> No upcoming events</p>
              ) : (
                <ul className="divide-y divide-stone-200 border-t border-stone-200">
                  {mine.events.slice(0, 4).map((e) => (
                    <li key={e.id} className="flex items-center gap-3 py-3">
                      <div className="w-12 shrink-0 rounded-xl bg-navy-50 py-1 text-center text-navy-700">
                        <div className="text-[10px] font-bold uppercase">{e._d.toLocaleDateString("en-IN", { weekday: "short" })}</div>
                        <div className="text-lg font-extrabold leading-tight">{e._d.getDate()}</div>
                        <div className="text-[10px]">{e._d.toLocaleDateString("en-IN", { month: "short" })}</div>
                      </div>
                      <span className="text-sm font-semibold text-slate-900">{e.title}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          {/* ===== Insights (former banner highlights) ===== */}
          {insightCards.length > 0 && (
            <section aria-labelledby="sv-insights">
              <SectionHead id="sv-insights" title="Insights" />
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {insightCards.map((c) => (
                  <div key={c.key} className={`${CARD} p-5`}>
                    <div className="mb-3 flex items-baseline justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{c.title}</h3>
                      {c.note && <span className={`text-xs font-semibold ${c.noteTone || "text-stone-600"}`}>{c.note}</span>}
                    </div>
                    {c.body}
                  </div>
                ))}
              </div>
            </section>
          )}

          {centre && centre.toApprove === null && centre.pending === null && (
            <p className="flex items-center gap-2 text-sm text-rose-700"><FiAlertTriangle className="h-4 w-4" aria-hidden="true" /> Some numbers couldn't load. Try Refresh.</p>
          )}
        </main>
      </div>

      <QuickServiceModal open={showQuick} onClose={() => setShowQuick(false)} wallets={centre?.walletList || []} />
    </div>
  );
};

export default SupervisorDashboard;
