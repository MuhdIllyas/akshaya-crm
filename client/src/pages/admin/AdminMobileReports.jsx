import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  FiBook, FiUsers, FiCreditCard, FiList, FiClock, FiChevronLeft, FiChevronRight, FiSearch, FiStar, FiChevronDown,
  FiMapPin, FiRefreshCw,
} from "react-icons/fi";
import PendingPaymentsList from "@/components/phone/PendingPaymentsList";
import { ReportScope } from "./reportScope";
import { LoadError, SectionTitle, Figure, Row, PeriodChips, ClosingLine } from "@/components/phone/PhoneParts";
import { rupees, plural, shortDate, periodRange, closingSummary, getJson } from "@/utils/phoneDash";
import { todayIST, addDays, monthStartIST, yearStartIST } from "@/utils/dates";

/* Reports on a phone, below 768 px: a menu, then one read-only screen per tab. They read
   the same addresses as the computer pages, so the figures match. Anything that changes
   money (wallet reconciliation, and for a superadmin collecting a payment) stays on the
   full page.
   - admin:      /dashboard/admin/reports?tab=…            their own centre
   - superadmin: /dashboard/superadmin/reports             every centre (AllCentresReports)
                 /dashboard/superadmin/reports?centre=3&tab=…  one centre, with a centre picker
   ReportScope (set in pages/admin/AdminPhonePages.jsx) says which. */

const API = import.meta.env.VITE_API_URL;

const useScope = () => useContext(ReportScope);

/** The address of one report screen (no tab = the menu). */
const reportLink = (scope, tab, full = false) => {
  const p = new URLSearchParams();
  if (scope.centreId) p.set("centre", scope.centreId);
  if (tab) p.set("tab", tab);
  if (full) p.set("full", "1");
  const q = p.toString();
  return q ? `${scope.base}?${q}` : scope.base;
};
/** Adds the chosen centre to a server address (a superadmin's; an admin's server keeps them to their own). */
const forCentre = (scope, path) => (scope.centreId ? `${path}${path.includes("?") ? "&" : "?"}centreId=${scope.centreId}` : path);

const get = async (path) => {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")?.trim() || ""}` } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

const shell = "-m-3 min-h-full bg-navy-50 p-4 pb-6 sm:-m-5 md:m-0 md:max-w-2xl md:rounded-2xl";
const field = "min-h-[48px] w-full rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/40";
const n = (v) => Number(v) || 0;

const FullPage = ({ tab, text }) => (
  <Link to={reportLink(useScope(), tab, true)} className="mt-5 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 bg-white px-4 text-center text-sm font-semibold text-navy-700">
    {text}
  </Link>
);

/* A superadmin's centre picker: changing it keeps the same screen for the other centre. */
export const CentrePicker = () => {
  const scope = useScope();
  const navigate = useNavigate();
  const location = useLocation();
  if (!scope.centreId) return null;
  const choose = (id) => {
    const p = new URLSearchParams(location.search);
    p.set("centre", id);
    navigate(`${location.pathname}?${p}`, { replace: true });
  };
  const known = scope.centres.some((c) => String(c.id) === String(scope.centreId));
  return (
    <div className="relative mb-3">
      <FiMapPin className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-navy-700" aria-hidden="true" />
      <label htmlFor="report-centre" className="sr-only">Centre</label>
      <select id="report-centre" value={String(scope.centreId)} onChange={(e) => choose(e.target.value)}
        className={`${field} appearance-none pl-10 pr-10 font-semibold`}>
        {!known && <option value={String(scope.centreId)}>Centre {scope.centreId}</option>}
        {scope.centres.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
      </select>
      <FiChevronDown className="pointer-events-none absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-600" aria-hidden="true" />
    </div>
  );
};

// Reports is a bottom-bar page, so the app bar shows no back arrow: each screen has its own.
export const Head = ({ title }) => {
  const scope = useScope();
  return (
    <>
      <div className="mb-3 flex items-center gap-1">
        <Link to={reportLink(scope)} aria-label="Back to Reports" className="-ml-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-900 hover:bg-navy-100">
          <FiChevronLeft className="h-6 w-6" aria-hidden="true" />
        </Link>
        <h1 className="min-w-0 text-xl font-semibold text-slate-900">{title}</h1>
      </div>
      <CentrePicker />
    </>
  );
};

const Chips = ({ name, value, onChange, options }) => (
  <fieldset className="mb-3">
    <legend className="sr-only">{name}</legend>
    <div className="flex gap-2 overflow-x-auto pb-1">
      {options.map(([v, text]) => (
        <label key={v} className="relative shrink-0 cursor-pointer">
          <input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} className="peer sr-only" />
          <span className="flex min-h-[44px] items-center rounded-full border border-slate-400 bg-white px-4 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2">
            {text}
          </span>
        </label>
      ))}
    </div>
  </fieldset>
);

/* ---------- menu ---------- */

export const ReportsMenu = () => {
  const scope = useScope();
  const superadmin = !!scope.centreId;
  return (
    <div className={shell}>
      {superadmin ? (
        <div className="mb-3 flex items-center gap-1">
          <Link to={scope.base} aria-label="Back to all centres" className="-ml-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-900 hover:bg-navy-100">
            <FiChevronLeft className="h-6 w-6" aria-hidden="true" />
          </Link>
          <h1 className="min-w-0 text-xl font-semibold text-slate-900">Centre reports</h1>
        </div>
      ) : (
        <h1 className="px-1 text-2xl font-semibold text-slate-900">Reports</h1>
      )}
      <CentrePicker />
      <p className="mb-3 mt-1 px-1 text-sm text-slate-700">{superadmin ? "This centre's figures. Tap one to open it." : "Your centre's figures. Tap one to open it."}</p>
      <div className="space-y-2">
        <Row to={reportLink(scope, "accounting")} icon={FiBook} title="Accounts" sub="Money in and out today, closing, wallets" />
        <Row to={reportLink(scope, "staff")} icon={FiUsers} title="Staff performance" sub="Who did how much, and what they collected" />
        <Row to={reportLink(scope, "wallets")} icon={FiCreditCard} title="Wallets" sub="Balance of every wallet" />
        <Row to={reportLink(scope, "transactions")} icon={FiList} title="Transactions" sub="Every money movement, day by day" />
        <Row to={reportLink(scope, "pendingPayments")} icon={FiClock} title="Pending payments" sub="Customers who still owe money" />
      </div>
      <FullPage tab="overview" text="Full page (overview charts, exports)" />
    </div>
  );
};

/* ---------- staff performance ---------- */

const PERF_PERIODS = [["today", "Today"], ["month", "This month"], ["lastMonth", "Last month"], ["year", "This year"]];
const perfRange = (period) => {
  const today = todayIST();
  if (period === "today") return [today, today];
  if (period === "year") return [yearStartIST(), today];
  if (period === "lastMonth") {
    const end = addDays(monthStartIST(), -1);
    return [`${end.slice(0, 7)}-01`, end];
  }
  return [monthStartIST(), today];
};

export const StaffPerformancePhone = () => {
  const scope = useScope();
  const [period, setPeriod] = useState("month");
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(null);

  const load = useCallback(() => {
    const [from, to] = perfRange(period);
    setFailed(false);
    setRows(null);
    get(forCentre(scope, `/api/staffreport/staff-performance?from=${from}&to=${to}`))
      .then((d) => setRows(Array.isArray(d) ? d : []))
      .catch(() => { setFailed(true); setRows([]); });
  }, [period, scope.centreId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  const total = useMemo(() => (rows || []).reduce((s, r) => ({
    services: s.services + n(r.services_completed), billed: s.billed + n(r.expected_amount), collected: s.collected + n(r.collected_amount),
  }), { services: 0, billed: 0, collected: 0 }), [rows]);
  const [from, to] = perfRange(period);

  return (
    <div className={shell}>
      <Head title="Staff performance" />
      <Chips name="Period" value={period} onChange={(v) => { setPeriod(v); setOpen(null); }} options={PERF_PERIODS} />
      <p className="mb-3 px-1 text-sm text-slate-700">{from === to ? shortDate(from) : `${shortDate(from)} to ${shortDate(to)}`}</p>
      {failed && <LoadError text="Couldn't load staff performance." onRetry={load} />}

      {rows === null ? <p className="px-1 text-sm text-slate-700">Loading…</p> : (
        <>
          <dl className="grid grid-cols-3 gap-2 rounded-3xl bg-navy-100 p-3 text-navy-950">
            <Figure label="Services" value={total.services} />
            <Figure label="Billed" value={rupees(total.billed)} />
            <Figure label="Collected" value={rupees(total.collected)} />
          </dl>

          <SectionTitle>By person, most collected first</SectionTitle>
          {rows.length === 0 && <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">No staff to show.</p>}
          <ol className="space-y-2">
            {rows.map((r, i) => {
              const billed = n(r.expected_amount), collected = n(r.collected_amount);
              const rate = billed > 0 ? Math.round((collected / billed) * 100) : null;
              const isOpen = open === r.staff_id;
              return (
                <li key={r.staff_id} className="rounded-2xl bg-white shadow-sm">
                  <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : r.staff_id)}
                    className="flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-left">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-navy-100 text-sm font-bold text-navy-900" aria-hidden="true">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-semibold text-slate-900">{r.staff_name}</span>
                      <span className="block text-sm text-slate-700">{plural(n(r.services_completed), "service")} · {rupees(collected)} collected</span>
                    </span>
                    <FiChevronDown className={`h-5 w-5 shrink-0 text-slate-500 ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                  </button>
                  {isOpen && (
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-slate-200 px-4 py-3 text-sm">
                      {[
                        ["Billed", rupees(billed)],
                        ["Still to collect", rupees(Math.max(billed - collected, 0))],
                        ["Collected of billed", rate === null ? "Nothing billed" : `${rate}%`],
                        ["Service charge earned", rupees(r.service_charge_earned)],
                        ["Days with entries", n(r.active_days)],
                        ["Average per entry", rupees(r.avg_ticket_size)],
                      ].map(([k, v]) => (
                        <div key={k}>
                          <dt className="text-slate-600">{k}</dt>
                          <dd className="font-semibold text-slate-900">{v}</dd>
                        </div>
                      ))}
                      <div className="col-span-2">
                        <dt className="text-slate-600">Customer rating</dt>
                        <dd className="flex items-center gap-1.5 font-semibold text-slate-900">
                          <FiStar className="h-4 w-4 text-amber-600" aria-hidden="true" />
                          {n(r.total_reviews) > 0 ? `${n(r.avg_staff_rating).toFixed(1)} out of 5 from ${plural(n(r.total_reviews), "review")}` : "No reviews in this period"}
                        </dd>
                      </div>
                    </dl>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
      <FullPage tab="staff" text="Full page (targets, trainees, charts, reviews)" />
    </div>
  );
};

/* ---------- wallets ---------- */

const WALLET_KIND = { cash: "Cash", bank: "Bank", digital: "Digital", upi: "UPI" };

export const WalletsPhone = () => {
  const scope = useScope();
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    setRows(null);
    // A superadmin has no centre of their own: their address takes the centre
    get(scope.centreId ? `/api/wallet/centre/${scope.centreId}` : "/api/wallet/my-centre-wallets")
      .then((d) => setRows(Array.isArray(d) ? d : [])).catch(() => { setFailed(true); setRows([]); });
  }, [scope.centreId]);
  useEffect(() => { load(); }, [load]);

  // A wallet's status says how it behaves, not whether it is used: "online" is bank-like
  // (SBI, Federal), "offline" is held at the centre (cash, lamination). Every wallet is in use.
  const all = rows || [];
  const isOffline = (w) => String(w.status || "").toLowerCase() === "offline";
  const online = all.filter((w) => !isOffline(w));
  const offline = all.filter(isOffline);
  const sum = (list) => list.reduce((s, w) => s + n(w.balance), 0);
  const total = sum(all);
  const line = (w) => (
    <li key={w.id} className="flex min-h-[60px] items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm">
      <FiCreditCard className="h-5 w-5 shrink-0 text-navy-700" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-semibold text-slate-900">{w.name}</p>
        <p className="text-sm text-slate-700">
          {WALLET_KIND[String(w.wallet_type || "").toLowerCase()] || w.wallet_type || "Wallet"}
          {w.is_shared ? " · shared" : ""}
        </p>
      </div>
      <p className={`shrink-0 text-base font-bold ${n(w.balance) < 0 ? "text-red-800" : "text-slate-900"}`}>{rupees(w.balance)}</p>
    </li>
  );

  return (
    <div className={shell}>
      <Head title="Wallets" />
      {failed && <LoadError text="Couldn't load the wallets." onRetry={load} />}
      {rows === null ? <p className="px-1 text-sm text-slate-700">Loading…</p> : (
        <>
          <div className="rounded-3xl bg-navy-100 p-4 text-navy-950">
            <p className="text-sm">In all wallets</p>
            <p className="text-3xl font-bold">{rupees(total)}</p>
            <p className="mt-1 text-sm">{plural(all.length, "wallet")}</p>
          </div>
          {all.length === 0 && <p className="mt-3 rounded-2xl bg-white/70 p-4 text-sm text-slate-700">No wallets yet.</p>}
          {online.length > 0 && (
            <>
              <SectionTitle>Online wallets · {rupees(sum(online))}</SectionTitle>
              <ul className="space-y-2">{online.map(line)}</ul>
            </>
          )}
          {offline.length > 0 && (
            <>
              <SectionTitle>Offline wallets · {rupees(sum(offline))}</SectionTitle>
              <ul className="space-y-2">{offline.map(line)}</ul>
            </>
          )}
        </>
      )}
      <FullPage tab="wallets" text="Full page (charts, add or edit a wallet)" />
    </div>
  );
};

/* ---------- transactions ---------- */

const words = (s) => String(s || "").replace(/_/g, " ");

export const TransactionsPhone = () => {
  const scope = useScope();
  const today = todayIST();
  const [day, setDay] = useState(today);
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState(null);
  const [total, setTotal] = useState(0);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState(false);

  // search a moment after typing stops
  useEffect(() => {
    const id = setTimeout(() => { setSearch(typed.trim()); setPage(1); }, 400);
    return () => clearTimeout(id);
  }, [typed]);

  const load = useCallback(() => {
    const params = new URLSearchParams({ search, sort_by: "date", sort_order: "desc", page, limit: 50, from: day, to: day });
    if (scope.centreId) params.set("centreId", scope.centreId);
    setFailed(false);
    if (page === 1) setRows(null); else setMore(true);
    let alive = true;
    get(`/api/transaction/transactions/?${params}`)
      .then((d) => {
        if (!alive) return;
        const list = Array.isArray(d.transactions) ? d.transactions : [];
        setRows((prev) => (page === 1 || !prev ? list : [...prev, ...list]));
        setTotal(n(d.total) || list.length);
      })
      .catch(() => { if (alive) { setFailed(true); setRows((prev) => prev || []); } })
      .finally(() => { if (alive) setMore(false); });
    return () => { alive = false; };
  }, [day, search, page, scope.centreId]);
  useEffect(() => load(), [load]);

  const goto = (d) => { setDay(d); setPage(1); };

  return (
    <div className={shell}>
      <Head title="Transactions" />
      <div className="mb-3 flex items-center gap-2">
        <button type="button" onClick={() => goto(addDays(day, -1))} aria-label="Day before" className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white text-slate-900 shadow-sm">
          <FiChevronLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <label htmlFor="tx-day" className="sr-only">Day</label>
        <input id="tx-day" type="date" value={day} max={today} onChange={(e) => e.target.value && goto(e.target.value)} className={`${field} text-center font-semibold`} />
        <button type="button" onClick={() => goto(addDays(day, 1))} disabled={day >= today} aria-label="Day after" className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white text-slate-900 shadow-sm disabled:opacity-40">
          <FiChevronRight className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <div className="relative mb-3">
        <FiSearch className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" aria-hidden="true" />
        <label htmlFor="tx-search" className="sr-only">Search transactions</label>
        <input id="tx-search" type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search name, wallet or note" className={`${field} pl-10`} />
      </div>

      {failed && <LoadError text="Couldn't load the transactions." onRetry={load} />}
      {rows === null ? <p className="px-1 text-sm text-slate-700">Loading…</p> : rows.length === 0 ? (
        <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">{search ? "Nothing matches that search on this day." : "No transactions on this day."}</p>
      ) : (
        <>
          <p className="mb-2 px-1 text-sm text-slate-700">{plural(total, "transaction")}{rows.length < total ? `, showing ${rows.length}` : ""}</p>
          <ul className="space-y-2">
            {rows.map((t) => {
              const route = [t.fromWalletName, t.toWalletName].filter(Boolean).join(" → ");
              return (
                <li key={t.id} className="rounded-2xl bg-white p-4 shadow-sm">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-base font-semibold capitalize text-slate-900">{words(t.category || t.transactionType) || "Transaction"}</p>
                      <p className="text-sm text-slate-700">{t.time}{t.staffName ? ` · ${t.staffName}` : ""}</p>
                    </div>
                    <p className="shrink-0 text-base font-bold text-slate-900">{rupees(t.amount)}</p>
                  </div>
                  {(t.customerName || route) && <p className="mt-1 break-words text-sm text-slate-700">{[t.customerName, route].filter(Boolean).join(" · ")}</p>}
                  {t.description && <p className="mt-1 break-words text-sm text-slate-600">{t.description}</p>}
                  {t.status && String(t.status).toLowerCase() !== "completed" && (
                    <p className="mt-2 inline-block rounded-lg bg-amber-100 px-2 py-0.5 text-xs font-semibold capitalize text-amber-950">{words(t.status)}</p>
                  )}
                </li>
              );
            })}
          </ul>
          {rows.length < total && (
            <button type="button" onClick={() => setPage((p) => p + 1)} disabled={more} className="mt-3 min-h-[48px] w-full rounded-full border border-navy-700 bg-white text-sm font-semibold text-navy-800 disabled:opacity-60">
              {more ? "Loading…" : "Show more"}
            </button>
          )}
        </>
      )}
      <FullPage tab="transactions" text="Full page (date range, sorting, details)" />
    </div>
  );
};

/* ---------- pending payments ---------- */

export const PendingPaymentsPhone = () => {
  const scope = useScope();
  return (
    <div className={shell}>
      <Head title="Pending payments" />
      {/* A superadmin only looks: the centre collects */}
      <PendingPaymentsList key={scope.centreId || "mine"} centreId={scope.centreId} readOnly={!!scope.centreId} summaryText="Still to collect in the centre" />
      <FullPage tab="pendingPayments" text="Full page (reminders, documents, cleared history)" />
    </div>
  );
};

/* ---------- superadmin: every centre ---------- */

const ORDER = { bad: 0, warn: 1, ok: 2 };

/* /dashboard/superadmin/reports on a phone: every centre together for the period, and one
   line per centre (money, still to collect, last night's closing). Tap a centre for its
   reports. Same addresses as the superadmin's phone home: /api/analytics/superadmin/dashboard
   and /api/accounting/nightly-close/all. */
export const AllCentresReports = () => {
  const scope = useScope();
  const [period, setPeriod] = useState("today");
  const [dash, setDash] = useState(null); // { period, data }
  const [closings, setClosings] = useState(null); // { ok, date, rows }
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    let alive = true;
    setLoading(true);
    const { start, end } = periodRange(period);
    const qs = new URLSearchParams({ modules: "stats,financials,leaderboards", timeframe: "custom", customStartDate: start, customEndDate: end });
    Promise.allSettled([
      getJson(`/api/analytics/superadmin/dashboard?${qs}`),
      getJson("/api/accounting/nightly-close/all"), // yesterday's
    ]).then(([d, c]) => {
      if (!alive) return;
      setFailed(d.status === "rejected");
      if (d.status === "fulfilled") setDash({ period, data: d.value });
      setClosings(c.status === "fulfilled" ? { ok: true, date: c.value.date, rows: c.value.rows || [] } : { ok: false, rows: [] });
      setLoading(false);
    });
    return () => { alive = false; };
  }, [period]);
  useEffect(() => load(), [load]);

  const shown = dash?.data;
  const stale = dash && dash.period !== period;
  const periodWord = { today: "today", week: "this week", month: "this month" }[period];
  const totals = shown?.finance?.financials?.totals || {};
  const figures = new Map((shown?.leaderboards?.centres?.fullList || []).map((c) => [String(c.id), c]));
  const closingOf = new Map((closings?.rows || []).map((r) => [String(r.centre_id), closingSummary(r)]));

  // Every centre, even one with no figures yet; ones whose closing needs a look first
  const names = scope.centres.length ? scope.centres : [...figures.values()].map((c) => ({ id: c.id, name: c.name }));
  const lines = names.map((c) => ({ ...c, f: figures.get(String(c.id)), closing: closingOf.get(String(c.id)) }))
    .sort((a, b) => (ORDER[a.closing?.tone] ?? 3) - (ORDER[b.closing?.tone] ?? 3) || String(a.name).localeCompare(String(b.name)));
  const toCollect = [...figures.values()].reduce((sum, c) => sum + n(c.pendingAmount), 0);

  return (
    <div className={shell}>
      <div className="mb-3 flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="px-1 text-2xl font-semibold text-slate-900">Reports</h1>
          <p className="px-1 text-sm text-slate-700">Every centre. Tap one for its reports.</p>
        </div>
        <button type="button" onClick={load} disabled={loading} aria-label="Refresh"
          className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100 disabled:opacity-50">
          <FiRefreshCw className={`h-5 w-5 ${loading ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
        </button>
      </div>
      {failed && <LoadError text="Couldn't load the centres' figures." onRetry={load} />}
      <PeriodChips value={period} onChange={setPeriod} />

      <section aria-label={`All centres ${periodWord}`} aria-busy={loading} className={`rounded-3xl bg-navy-100 p-4 text-navy-950 ${stale ? "opacity-60" : ""}`}>
        <p className="text-sm">Collected {periodWord}, all centres</p>
        <p className="text-3xl font-bold">{shown ? rupees(totals.revenue) : "–"}</p>
        <dl className="mt-3 grid grid-cols-3 gap-2">
          <Figure label="Expenses" value={shown ? rupees(totals.expenses) : "–"} />
          <Figure label="Profit" value={shown ? rupees(totals.profit) : "–"} />
          <Figure label="To collect" value={shown ? rupees(toCollect) : "–"} />
        </dl>
      </section>

      <SectionTitle>Centres{closings?.date ? ` · closing of ${shortDate(closings.date)}` : ""}</SectionTitle>
      {!shown && !failed && lines.length === 0 && <p className="px-1 text-sm text-slate-700">Loading…</p>}
      {lines.length === 0 && (shown || failed) && <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">No centres yet.</p>}
      <ul className={`space-y-2 ${stale ? "opacity-60" : ""}`}>
        {lines.map((c) => (
          <li key={c.id}>
            <Link to={`${scope.base}?centre=${c.id}`} className="block rounded-2xl bg-white px-4 py-3 shadow-sm hover:bg-navy-50">
              <span className="flex items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold text-slate-900">{c.name}</span>
                  <span className="block text-sm text-slate-700">
                    {c.f ? `${rupees(c.f.revenue)} collected · ${plural(n(c.f.servicesCompleted), "service")}` : shown ? "No figures for this period" : "…"}
                    {c.f && n(c.f.pendingAmount) > 0 ? ` · ${rupees(c.f.pendingAmount)} to collect` : ""}
                  </span>
                </span>
                <FiChevronRight className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
              </span>
              {c.closing && <div className="mt-1 border-t border-slate-100"><ClosingLine title="Closing" view={c.closing} /></div>}
              {!c.closing && closings?.ok && <div className="mt-1 text-sm text-slate-600">No closing record</div>}
            </Link>
          </li>
        ))}
      </ul>
      {closings && !closings.ok && <p className="mt-2 px-1 text-sm text-slate-700">Couldn't load the closings.</p>}

      <Link to={`${scope.base}?full=1`} className="mt-5 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 bg-white px-4 text-center text-sm font-semibold text-navy-700">
        Full page (charts, exports)
      </Link>
    </div>
  );
};
