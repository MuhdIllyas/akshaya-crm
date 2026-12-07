import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  FiShield, FiList, FiUsers, FiCalendar, FiBarChart2, FiAlertTriangle, FiClock, FiDollarSign, FiUserCheck,
  FiMonitor, FiChevronRight,
} from "react-icons/fi";
import { closingSummary, getJson, periodRange, plural, rupees, shortDate } from "@/utils/phoneDash";
import { todayIST, addDays } from "@/utils/dates";
import { PhoneHeader, PeriodChips, LoadError, SectionTitle, Figure, Row, ClosingLine, QuickLinks } from "@/components/phone/PhoneParts";

/* The admin home on a phone: the centre's money for today / this week / this month,
   the daily closing, what is waiting on the admin, and the team. Shown instead of the
   desktop dashboard below 768 px (see AdminHome.jsx). The numbers come from the same
   routes the desktop dashboard uses, so they are the admin's own centre only. */

const ACCOUNTING = "/dashboard/admin/reports?tab=accounting";
const LINKS = [
  { to: "/dashboard/admin/servicelogs", label: "Entries", icon: FiList },
  { to: "/dashboard/admin/staff", label: "Staff", icon: FiUsers },
  { to: "/dashboard/admin/calendar", label: "Calendar", icon: FiCalendar },
  { to: "/dashboard/admin/reports", label: "Reports", icon: FiBarChart2 },
];

const AdminMobileHome = () => {
  const name = localStorage.getItem("name") || "";
  const [period, setPeriod] = useState("today");
  const [dash, setDash] = useState(null);     // { period, data }
  const [closing, setClosing] = useState(null); // { yesterday, today, y, t, yOk, tOk }
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    const today = todayIST();
    const yesterday = addDays(today, -1);
    const { start, end } = periodRange(period);
    const [d, y, t] = await Promise.allSettled([
      getJson(`/api/analytics/admin/dashboard?startDate=${start}&endDate=${end}`),
      getJson(`/api/accounting/closing-status?date=${yesterday}`),
      getJson(`/api/accounting/closing-status?date=${today}`),
    ]);
    if (mine !== request.current) return; // a newer request replaced this one
    setFailed(d.status === "rejected");
    if (d.status === "fulfilled") setDash({ period, data: d.value });
    setClosing({
      yesterday, today,
      yOk: y.status === "fulfilled", tOk: t.status === "fulfilled",
      y: y.status === "fulfilled" ? y.value : null, t: t.status === "fulfilled" ? t.value : null,
    });
    setLoading(false);
  }, [period]);

  useEffect(() => { load(); }, [load]);

  // While a new period loads, the old numbers stay but are marked as the old period
  const shown = dash?.data;
  const stale = dash && dash.period !== period;
  const totals = shown?.period?.totals || {};
  const stats = shown?.stats || {};
  const topStaff = (shown?.lists?.topStaff || []).slice(0, 5);
  const periodWord = { today: "today", week: "this week", month: "this month" }[dash?.period || period];

  const yView = closing?.yOk ? closingSummary(closing.y) : null;
  const tView = closing?.tOk ? closingSummary(closing.t) : null;
  const nothingWaiting = shown && (!yView || yView.tone === "ok")
    && !(stats.pendingLeaves > 0) && !(stats.salaryPending > 0) && !(stats.pendingPayments > 0);

  return (
    <div className="-m-3 min-h-full bg-navy-50 md:rounded-2xl p-4 pb-6">
      <PhoneHeader name={name} role="Admin" icon={FiShield} loading={loading} onRefresh={load} />
      {failed && <LoadError text="Couldn't load the centre's numbers." onRetry={load} />}

      <PeriodChips value={period} onChange={setPeriod} />

      {/* Money */}
      <section aria-label={`Money ${periodWord}`} aria-busy={loading} className={`rounded-3xl bg-navy-100 p-4 text-navy-900 ${stale ? "opacity-60" : ""}`}>
        <p className="text-sm text-navy-800">Collected {periodWord}</p>
        <p className="text-3xl font-bold">{shown ? rupees(totals.revenue) : "–"}</p>
        <dl className="mt-3 grid grid-cols-2 gap-2">
          <Figure label="Service charges" value={shown ? rupees(totals.serviceCharges) : "–"} />
          <Figure label="Expenses" value={shown ? rupees(totals.expenses) : "–"} />
          <Figure label="Net profit" value={shown ? rupees(totals.netProfit) : "–"} />
          <Figure label="Entries" value={shown ? Number(totals.services || 0).toLocaleString("en-IN") : "–"} />
        </dl>
      </section>

      <QuickLinks items={LINKS} />

      {/* Daily closing */}
      <SectionTitle>Daily closing</SectionTitle>
      <section className="rounded-2xl bg-white px-4 py-1 shadow-sm">
        {!closing && <p className="py-3 text-sm text-slate-600">Loading…</p>}
        {closing && (
          <div className="divide-y divide-slate-200">
            {tView
              ? <ClosingLine title="Today" view={tView.kind === "not_closed" ? { ...tView, tone: "warn", label: "Not closed yet", detail: "The supervisor closes it in the evening" } : tView} />
              : <p className="py-2.5 text-sm text-slate-600">Couldn't check today's closing.</p>}
            {yView
              ? <ClosingLine title={`Yesterday, ${shortDate(closing.yesterday)}`} view={yView} />
              : <p className="py-2.5 text-sm text-slate-600">Couldn't check yesterday's closing.</p>}
          </div>
        )}
        {closing?.y?.closed_by_name && <p className="pb-2 text-sm text-slate-600">Yesterday was closed by {closing.y.closed_by_name}.</p>}
        {((tView && tView.kind !== "clean" && tView.kind !== "adjusted") || (yView && (yView.kind === "not_closed" || yView.kind === "incomplete"))) && (
          <Link to="/dashboard/admin/close-day" className="flex min-h-[48px] items-center justify-between border-t border-slate-200 text-sm font-semibold text-navy-700">
            Count cash and close a day <FiChevronRight className="h-5 w-5" aria-hidden="true" />
          </Link>
        )}
        <Link to={ACCOUNTING} className="flex min-h-[48px] items-center justify-between border-t border-slate-200 text-sm font-semibold text-navy-700">
          Open accounting <FiChevronRight className="h-5 w-5" aria-hidden="true" />
        </Link>
      </section>

      {/* Waiting on the admin */}
      <SectionTitle>Waiting on you</SectionTitle>
      <div className="space-y-2">
        {yView && yView.tone !== "ok" && (
          <Row to={ACCOUNTING} icon={FiAlertTriangle} tone={yView.tone}
            title={`Yesterday: ${yView.label.toLowerCase()}`} sub={yView.detail} />
        )}
        {stats.pendingLeaves > 0 && (
          <Row to="/dashboard/admin/attendancemanagement?tab=leave" icon={FiUserCheck}
            title={`${plural(stats.pendingLeaves, "leave request")} to approve`} />
        )}
        {stats.salaryPending > 0 && (
          <Row to="/dashboard/admin/attendancemanagement?tab=salary" icon={FiDollarSign}
            title={`${plural(stats.salaryPending, "salary", "salaries")} pending`} sub="For this month" />
        )}
        {stats.pendingPayments > 0 && (
          <Row to="/dashboard/admin/reports?tab=pendingPayments" icon={FiClock}
            title={`${plural(stats.pendingPayments, "pending payment")}`} sub={`${rupees(stats.pendingPaymentsTotal)} still to collect`} />
        )}
        {nothingWaiting && <p className="rounded-2xl bg-white px-4 py-4 text-[15px] text-slate-700 shadow-sm">Nothing is waiting on you right now.</p>}
        {!shown && !failed && <p className="px-1 text-sm text-slate-600">Loading…</p>}
      </div>

      {/* Team */}
      <SectionTitle>Team</SectionTitle>
      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <p className="text-[15px] font-semibold text-slate-900">
          {shown ? `${Number(stats.presentToday || 0)} of ${Number(stats.totalStaff || 0)} staff in today` : "Attendance"}
        </p>
        {topStaff.length > 0 && (
          <>
            <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-600">Most service charges {periodWord}</p>
            <ol className={`mt-1 divide-y divide-slate-200 ${stale ? "opacity-60" : ""}`}>
              {topStaff.map((s) => (
                <li key={s.staff_id ?? s.staff_name ?? s.name} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0 truncate text-[15px] text-slate-900">{s.staff_name || s.name}</span>
                  <span className="shrink-0 text-right text-sm text-slate-600">
                    {plural(Number(s.service_count) || 0, "entry", "entries")} · <b className="text-slate-900">{rupees(s.total_revenue)}</b>
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
        {shown && topStaff.length === 0 && <p className="mt-1 text-sm text-slate-600">No entries {periodWord} yet.</p>}
      </section>

      {/* Wallets */}
      <SectionTitle>Wallets now</SectionTitle>
      <dl className="grid grid-cols-3 gap-2">
        {[["Cash", stats.cashInHand], ["Bank", stats.bankBalance], ["Digital", stats.digitalBalance]].map(([label, v]) => (
          <div key={label} className="rounded-2xl bg-white p-3 shadow-sm">
            <dt className="text-xs text-slate-600">{label}</dt>
            <dd className="text-base font-bold text-slate-900">{shown ? rupees(v) : "–"}</dd>
          </div>
        ))}
      </dl>

      <Link to="/dashboard/admin?full=1" className="mt-5 flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-slate-300 text-sm font-semibold text-navy-700">
        <FiMonitor className="h-4 w-4" aria-hidden="true" /> Full dashboard
      </Link>
    </div>
  );
};

export default AdminMobileHome;
