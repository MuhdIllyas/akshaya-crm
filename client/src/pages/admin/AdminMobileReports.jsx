import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  FiBook, FiUsers, FiCreditCard, FiList, FiClock, FiChevronLeft, FiChevronRight, FiSearch, FiStar, FiChevronDown,
} from "react-icons/fi";
import { getPendingPayments } from "@/services/serviceService";
import { LoadError, SectionTitle, Figure, Row } from "@/components/phone/PhoneParts";
import { rupees, plural, shortDate } from "@/utils/phoneDash";
import { todayIST, addDays, monthStartIST, yearStartIST } from "@/utils/dates";

/* The admin's Reports on a phone (/dashboard/admin/reports below 768 px): a menu, then
   one read-only screen per tab. They read the same addresses as the computer page
   (pages/reports/AdminReports.jsx), so the figures match. Anything that changes money
   (collecting a pending payment, wallet reconciliation) stays on the full page. */

const API = import.meta.env.VITE_API_URL;
const REPORTS = "/dashboard/admin/reports";

const get = async (path) => {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")?.trim() || ""}` } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

const shell = "-m-3 min-h-full bg-navy-50 p-4 pb-6 sm:-m-5 md:m-0 md:max-w-2xl md:rounded-2xl";
const field = "min-h-[48px] w-full rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/40";
const n = (v) => Number(v) || 0;

const FullPage = ({ tab, text }) => (
  <Link to={`${REPORTS}?tab=${tab}&full=1`} className="mt-5 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 bg-white px-4 text-center text-sm font-semibold text-navy-700">
    {text}
  </Link>
);

// Reports is a bottom-bar page, so the app bar shows no back arrow: each screen has its own.
const Head = ({ title }) => (
  <div className="mb-3 flex items-center gap-1">
    <Link to={REPORTS} aria-label="Back to Reports" className="-ml-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-900 hover:bg-navy-100">
      <FiChevronLeft className="h-6 w-6" aria-hidden="true" />
    </Link>
    <h1 className="min-w-0 text-xl font-semibold text-slate-900">{title}</h1>
  </div>
);

const Chips = ({ name, value, onChange, options }) => (
  <fieldset className="mb-3">
    <legend className="sr-only">{name}</legend>
    <div className="flex gap-2 overflow-x-auto pb-1">
      {options.map(([v, text]) => (
        <label key={v} className="shrink-0 cursor-pointer">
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

export const ReportsMenu = () => (
  <div className={shell}>
    <h1 className="px-1 text-2xl font-semibold text-slate-900">Reports</h1>
    <p className="mb-3 mt-1 px-1 text-sm text-slate-700">Your centre's figures. Tap one to open it.</p>
    <div className="space-y-2">
      <Row to={`${REPORTS}?tab=accounting`} icon={FiBook} title="Accounts" sub="Money in and out today, closing, wallets" />
      <Row to={`${REPORTS}?tab=staff`} icon={FiUsers} title="Staff performance" sub="Who did how much, and what they collected" />
      <Row to={`${REPORTS}?tab=wallets`} icon={FiCreditCard} title="Wallets" sub="Balance of every wallet" />
      <Row to={`${REPORTS}?tab=transactions`} icon={FiList} title="Transactions" sub="Every money movement, day by day" />
      <Row to={`${REPORTS}?tab=pendingPayments`} icon={FiClock} title="Pending payments" sub="Customers who still owe money" />
    </div>
    <FullPage tab="overview" text="Full page (overview charts, exports)" />
  </div>
);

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
  const [period, setPeriod] = useState("month");
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(null);

  const load = useCallback(() => {
    const [from, to] = perfRange(period);
    setFailed(false);
    setRows(null);
    get(`/api/staffreport/staff-performance?from=${from}&to=${to}`)
      .then((d) => setRows(Array.isArray(d) ? d : []))
      .catch(() => { setFailed(true); setRows([]); });
  }, [period]);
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
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    get("/api/wallet/my-centre-wallets").then((d) => setRows(Array.isArray(d) ? d : [])).catch(() => { setFailed(true); setRows([]); });
  }, []);
  useEffect(() => { load(); }, [load]);

  const active = (rows || []).filter((w) => String(w.status || "active").toLowerCase() === "active");
  const others = (rows || []).filter((w) => !active.includes(w));
  const total = active.reduce((s, w) => s + n(w.balance), 0);
  const line = (w) => (
    <li key={w.id} className="flex min-h-[60px] items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm">
      <FiCreditCard className="h-5 w-5 shrink-0 text-navy-700" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-semibold text-slate-900">{w.name}</p>
        <p className="text-sm text-slate-700">
          {WALLET_KIND[String(w.wallet_type || "").toLowerCase()] || w.wallet_type || "Wallet"}
          {w.is_shared ? " · shared" : ""}{String(w.status || "active").toLowerCase() === "active" ? "" : ` · ${w.status}`}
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
            <p className="text-sm">In all active wallets</p>
            <p className="text-3xl font-bold">{rupees(total)}</p>
            <p className="mt-1 text-sm">{plural(active.length, "wallet")}</p>
          </div>
          <SectionTitle>Wallets</SectionTitle>
          {active.length === 0 && <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">No active wallets.</p>}
          <ul className="space-y-2">{active.map(line)}</ul>
          {others.length > 0 && (
            <>
              <SectionTitle>Not in use</SectionTitle>
              <ul className="space-y-2">{others.map(line)}</ul>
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
  }, [day, search, page]);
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

const listOf = (res) => (Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : Array.isArray(res?.payments) ? res.payments : []);
const daysSince = (iso) => {
  const then = new Date(iso).getTime();
  return Number.isFinite(then) ? Math.max(0, Math.floor((Date.now() - then) / 86400000)) : null;
};

export const PendingPaymentsPhone = () => {
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [typed, setTyped] = useState("");
  const [order, setOrder] = useState("due");

  const load = useCallback(() => {
    setFailed(false);
    getPendingPayments({})
      .then((d) => setRows(listOf(d).map((r) => ({
        id: String(r.service_entry_id || r.id),
        name: r.customer_name || "No name",
        phone: r.customer_phone || "",
        service: [r.service_name, r.subcategory_name].filter(Boolean).join(" · ") || "Service",
        staff: r.staff_name || "",
        total: n(r.total_charges), paid: n(r.paid_amount), due: n(r.pending_amount),
        days: daysSince(r.created_at),
      })).filter((r) => r.due > 0)))
      .catch(() => { setFailed(true); setRows([]); });
  }, []);
  useEffect(() => { load(); }, [load]);

  const q = typed.trim().toLowerCase();
  const shown = useMemo(() => {
    const list = (rows || []).filter((r) => !q || `${r.name} ${r.phone} ${r.service} ${r.staff}`.toLowerCase().includes(q));
    return [...list].sort((a, b) => (order === "old" ? (b.days ?? 0) - (a.days ?? 0) : b.due - a.due));
  }, [rows, q, order]);
  const totalDue = (rows || []).reduce((s, r) => s + r.due, 0);

  return (
    <div className={shell}>
      <Head title="Pending payments" />
      {failed && <LoadError text="Couldn't load the pending payments." onRetry={load} />}
      {rows === null ? <p className="px-1 text-sm text-slate-700">Loading…</p> : (
        <>
          <div className="rounded-3xl bg-navy-100 p-4 text-navy-950">
            <p className="text-sm">Still to collect</p>
            <p className="text-3xl font-bold">{rupees(totalDue)}</p>
            <p className="mt-1 text-sm">from {plural(rows.length, "customer entry", "customer entries")}</p>
          </div>

          <div className="relative mb-3 mt-4">
            <FiSearch className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" aria-hidden="true" />
            <label htmlFor="pp-search" className="sr-only">Search pending payments</label>
            <input id="pp-search" type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search customer, phone, service or staff" className={`${field} pl-10`} />
          </div>
          <Chips name="Order" value={order} onChange={setOrder} options={[["due", "Biggest first"], ["old", "Oldest first"]]} />

          {shown.length === 0 ? (
            <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">{q ? "Nothing matches that search." : "Nobody owes anything."}</p>
          ) : (
            <ul className="space-y-2">
              {shown.map((r) => (
                <li key={r.id} className="rounded-2xl bg-white p-4 shadow-sm">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-base font-semibold text-slate-900">{r.name}</p>
                      <p className="break-words text-sm text-slate-700">{r.service}</p>
                    </div>
                    <p className="shrink-0 text-base font-bold text-red-800">{rupees(r.due)}</p>
                  </div>
                  <p className="mt-1 text-sm text-slate-700">
                    {r.paid > 0 ? `${rupees(r.paid)} paid of ${rupees(r.total)}` : `Nothing paid of ${rupees(r.total)}`}
                    {r.days !== null ? ` · ${r.days === 0 ? "today" : plural(r.days, "day")}${r.days === 0 ? "" : " ago"}` : ""}
                  </p>
                  <p className="mt-0.5 break-words text-sm text-slate-600">{[r.phone, r.staff && `Entry by ${r.staff}`].filter(Boolean).join(" · ")}</p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <FullPage tab="pendingPayments" text="Full page (collect a payment, reminders, history)" />
    </div>
  );
};
