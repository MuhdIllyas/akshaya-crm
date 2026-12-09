import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { FiGlobe, FiMapPin, FiUsers, FiBarChart2, FiCreditCard, FiMonitor, FiChevronRight } from "react-icons/fi";
import { closingSummary, getJson, periodRange, plural, rupees, shortDate } from "@/utils/phoneDash";
import { todayIST } from "@/utils/dates";
import { PhoneHeader, PeriodChips, LoadError, SectionTitle, Figure, ClosingLine, QuickLinks } from "@/components/phone/PhoneParts";

/* The superadmin home on a phone: every centre together for today / this week / this
   month, each centre's numbers, and last night's closings. Shown instead of the
   desktop dashboard below 768 px (see SuperadminHome.jsx). Same routes as the desktop
   dashboard: /api/analytics/superadmin/dashboard and /api/accounting/nightly-close/all. */

const LINKS = [
  { to: "/dashboard/superadmin/centremanagement", label: "Centres", icon: FiMapPin },
  { to: "/dashboard/superadmin/staffmanagement", label: "Staff", icon: FiUsers },
  { to: "/dashboard/superadmin/walletmanagement", label: "Wallets", icon: FiCreditCard },
  { to: "/dashboard/superadmin/reports", label: "Reports", icon: FiBarChart2 },
];
const HEALTH_TEXT = { green: "text-emerald-800", yellow: "text-amber-900", red: "text-red-800", gray: "text-slate-600" };
const HEALTH_DOT = { green: "bg-emerald-600", yellow: "bg-amber-500", red: "bg-red-600", gray: "bg-slate-400" };
const ORDER = { bad: 0, warn: 1, ok: 2 };

const SuperadminMobileHome = () => {
  const name = localStorage.getItem("name") || "";
  const [period, setPeriod] = useState("today");
  const [dash, setDash] = useState(null);       // { period, data }
  const [closings, setClosings] = useState(null); // { ok, date, rows, todayOk, todayRows }
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    const { start, end } = periodRange(period);
    const qs = new URLSearchParams({
      modules: "stats,financials,leaderboards,wallets", timeframe: "custom", customStartDate: start, customEndDate: end,
    });
    const [d, y, t] = await Promise.allSettled([
      getJson(`/api/analytics/superadmin/dashboard?${qs}`),
      getJson(`/api/accounting/nightly-close/all`), // yesterday
      getJson(`/api/accounting/nightly-close/all?date=${todayIST()}`),
    ]);
    if (mine !== request.current) return; // a newer request replaced this one
    setFailed(d.status === "rejected");
    if (d.status === "fulfilled") setDash({ period, data: d.value });
    setClosings({
      ok: y.status === "fulfilled",
      date: y.status === "fulfilled" ? y.value.date : null,
      rows: y.status === "fulfilled" ? y.value.rows || [] : [],
      todayOk: t.status === "fulfilled",
      todayRows: t.status === "fulfilled" ? t.value.rows || [] : [],
    });
    setLoading(false);
  }, [period]);

  useEffect(() => { load(); }, [load]);

  const shown = dash?.data;
  const stale = dash && dash.period !== period;
  const periodWord = { today: "today", week: "this week", month: "this month" }[dash?.period || period];
  const totals = shown?.finance?.financials?.totals || {};
  const stats = shown?.executive?.stats || {};
  const wallets = shown?.finance?.wallets?.summary || {};
  const centres = [...(shown?.leaderboards?.centres?.fullList || [])].sort((a, b) => (Number(b.revenue) || 0) - (Number(a.revenue) || 0));

  const views = (closings?.rows || [])
    .map((row) => ({ row, view: closingSummary(row) }))
    .sort((a, b) => ORDER[a.view.tone] - ORDER[b.view.tone] || String(a.row.centre_name).localeCompare(String(b.row.centre_name)));
  const needLook = views.filter(({ view }) => view.tone === "bad").length;
  const closedToday = (closings?.todayRows || []).filter((r) => r.status === "closed").length;

  return (
    <div className="-m-3 min-h-full bg-navy-50 md:rounded-2xl p-4 pb-6">
      <PhoneHeader name={name} role="Superadmin · all centres" icon={FiGlobe} loading={loading} onRefresh={load} />
      {failed && <LoadError text="Couldn't load the centres' numbers." onRetry={load} />}

      <PeriodChips value={period} onChange={setPeriod} />

      {/* All centres together */}
      <section aria-label={`All centres ${periodWord}`} aria-busy={loading} className={`rounded-3xl bg-navy-100 p-4 text-navy-900 ${stale ? "opacity-60" : ""}`}>
        <p className="text-sm text-navy-800">
          Net profit {periodWord}{shown && stats.totalCentres ? ` · ${plural(Number(stats.totalCentres), "centre")}` : ""}
        </p>
        <p className="text-3xl font-bold">{shown ? rupees(totals.profit) : "–"}</p>
        <dl className="mt-3 grid grid-cols-2 gap-2">
          <Figure label="Collected" value={shown ? rupees(totals.revenue) : "–"} />
          <Figure label="Expenses" value={shown ? rupees(totals.expenses) : "–"} />
          <Figure label="Entries today" value={shown ? Number(stats.todayServices || 0).toLocaleString("en-IN") : "–"} />
          <Figure label="In all wallets" value={shown ? rupees(wallets.total) : "–"} />
        </dl>
      </section>

      <QuickLinks items={LINKS} />

      {/* Closings */}
      <SectionTitle>Closings{closings?.date ? ` · ${shortDate(closings.date)}` : ""}</SectionTitle>
      <section className="rounded-2xl bg-white px-4 py-1 shadow-sm">
        {!closings && <p className="py-3 text-sm text-slate-600">Loading…</p>}
        {closings && !closings.ok && <p className="py-3 text-sm text-slate-600">Couldn't load the closings.</p>}
        {closings?.ok && views.length === 0 && <p className="py-3 text-sm text-slate-600">No centres yet.</p>}
        {closings?.ok && views.length > 0 && (
          <>
            <p className="pt-3 text-[15px] font-semibold text-slate-900">
              {needLook === 0 ? "No centre needs a look" : `${plural(needLook, "centre")} need${needLook === 1 ? "s" : ""} a look`}
            </p>
            {closings.todayOk && <p className="text-sm text-slate-600">{closedToday} of {closings.todayRows.length} closed so far today.</p>}
            <div className="mt-1 divide-y divide-slate-200">
              {views.map(({ row, view }) => (
                <ClosingLine key={row.centre_id} title={row.centre_name}
                  view={row.closed_by_name && view.tone !== "bad" ? { ...view, detail: `${view.detail} · ${row.closed_by_name}` } : view} />
              ))}
            </div>
          </>
        )}
        <Link to="/dashboard/superadmin/reports" className="flex min-h-[48px] items-center justify-between border-t border-slate-200 text-sm font-semibold text-navy-700">
          Open reports <FiChevronRight className="h-5 w-5" aria-hidden="true" />
        </Link>
      </section>

      {/* Each centre */}
      <SectionTitle>Centres {periodWord}</SectionTitle>
      <section className={`rounded-2xl bg-white px-4 py-1 shadow-sm ${stale ? "opacity-60" : ""}`}>
        {!shown && !failed && <p className="py-3 text-sm text-slate-600">Loading…</p>}
        {shown && centres.length === 0 && <p className="py-3 text-sm text-slate-600">No centres yet.</p>}
        <ul className="divide-y divide-slate-200">
          {centres.map((c) => {
            const colour = c.healthStatus?.color || "gray";
            return (
              <li key={c.id} className="flex items-start gap-3 py-2.5">
                <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${HEALTH_DOT[colour] || HEALTH_DOT.gray}`} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold text-slate-900">{c.name}</p>
                  <p className="text-sm text-slate-600">
                    {plural(Number(c.servicesCompleted) || 0, "service")} done · profit {rupees(c.profit)}
                    {Number(c.pendingAmount) > 0 ? ` · ${rupees(c.pendingAmount)} to collect` : ""}
                  </p>
                  {c.healthStatus?.label && <p className={`text-sm font-medium ${HEALTH_TEXT[colour] || HEALTH_TEXT.gray}`}>{c.healthStatus.label}</p>}
                </div>
                <span className="shrink-0 text-[15px] font-bold text-slate-900">{rupees(c.revenue)}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <Link to="/dashboard/superadmin?full=1" className="mt-5 flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-slate-300 text-sm font-semibold text-navy-700">
        <FiMonitor className="h-4 w-4" aria-hidden="true" /> Full dashboard
      </Link>
    </div>
  );
};

export default SuperadminMobileHome;
