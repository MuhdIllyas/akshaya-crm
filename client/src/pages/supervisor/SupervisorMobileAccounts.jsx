import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { FiRefreshCw, FiCheckSquare, FiClock, FiFileText, FiMonitor, FiChevronRight } from "react-icons/fi";
import { closingSummary, getJson, plural, rupees, shortDate } from "@/utils/phoneDash";
import { inr2 } from "@/utils/closeDay";
import { todayIST, addDays } from "@/utils/dates";
import { LoadError, SectionTitle, Row, ClosingLine } from "@/components/phone/PhoneParts";

/* Accounts on a phone, for the supervisor and the admin: where the centre's money stands
   right now. Shown below 768 px instead of the supervisor's Accounts page
   (SupervisorAccounts.jsx) and the admin's Reports → Accounting (AdminReportsPage.jsx).
   It only reads: the day's money in and out, the closing, every wallet's balance and
   who still owes. Closing the day has its own phone screen; collecting a payment, the
   ledger, reconciliation and bank statements stay on the full page (the link at the bottom). */

// Where each role's own pages are
const PATHS = {
  supervisor: {
    full: "/dashboard/supervisor/accounts?full=1", pending: "/dashboard/staff/pending_payments?scope=centre",
    closeDay: "/dashboard/supervisor/close-day", expenses: "/dashboard/supervisor/expenses",
  },
  admin: {
    full: "/dashboard/admin/reports?tab=accounting&full=1", pending: "/dashboard/admin/reports?tab=pendingPayments",
    closeDay: "/dashboard/admin/close-day", expenses: "/dashboard/admin/expensemanagement",
  },
};
const WALLET_ORDER = ["cash", "bank", "digital"];
const WALLET_WORD = { cash: "Cash", bank: "Bank", digital: "Digital" };

/* centreId + paths: a superadmin looking at one centre (pages/admin/AdminPhonePages.jsx).
   A superadmin does not close a centre's day, so paths.closeDay is left out for them. */
const SupervisorMobileAccounts = ({ centreId = null, paths: givenPaths = null, head = null }) => {
  const paths = givenPaths || PATHS[localStorage.getItem("role")] || PATHS.supervisor;
  const [d, setD] = useState(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    const today = todayIST();
    const yesterday = addDays(today, -1);
    const me = Number(localStorage.getItem("id"));
    const c = centreId ? `&centreId=${centreId}` : "";
    const r = await Promise.allSettled([
      getJson(`/api/accounting/daily-summary?date=${today}${c}`),
      getJson(`/api/accounting/closing-status?date=${today}${c}`),
      getJson(`/api/accounting/closing-status?date=${yesterday}${c}`),
      getJson(centreId ? `/api/wallet/centre/${centreId}` : `/api/wallet/my-centre-wallets`),
      getJson(centreId ? `/api/servicemanagement/pending-payments?centreId=${centreId}` : `/api/servicemanagement/pending-payments?scope=centre`),
      getJson(centreId ? `/api/expense?centreId=${centreId}` : `/api/expense`),
    ]);
    if (mine !== request.current) return;
    const ok = (i) => r[i].status === "fulfilled";
    const v = (i) => (ok(i) ? r[i].value : null);
    setFailed(r.every((x) => x.status === "rejected"));
    setD({
      today, yesterday,
      // null = that request failed: the screen then says so instead of showing ₹0
      day: v(0)?.derived || null,
      tClose: ok(1) ? { row: v(1) } : null,
      yClose: ok(2) ? { row: v(2) } : null,
      wallets: Array.isArray(v(3)) ? v(3).filter((w) => w.status !== "inactive") : null,
      pending: Array.isArray(v(4)) ? v(4) : null,
      toApprove: Array.isArray(v(5)) ? v(5).filter((e) => e.status === "pending" && Number(e.staff_id) !== me) : null,
    });
    setLoading(false);
  }, [centreId]);

  useEffect(() => { load(); }, [load]);

  const n = (x) => Number(x) || 0;
  const day = d?.day;
  const lines = day ? [
    ["Cash", n(day.cashInflow), n(day.cashOutflow)],
    ["Bank", n(day.bankInflow), n(day.bankOutflow)],
    ["Digital", n(day.digitalInflow), n(day.digitalOutflow)],
  ] : [];
  const moneyIn = lines.reduce((s, l) => s + l[1], 0);
  const moneyOut = lines.reduce((s, l) => s + l[2], 0);

  const tView = d?.tClose ? closingSummary(d.tClose.row) : null;
  const yView = d?.yClose ? closingSummary(d.yClose.row) : null;
  const todayOpen = tView && (tView.kind === "not_closed" || tView.kind === "incomplete");

  const wallets = d?.wallets || [];
  const walletTotal = wallets.reduce((s, w) => s + n(w.balance), 0);
  const groups = WALLET_ORDER
    .map((type) => ({ type, list: wallets.filter((w) => w.wallet_type === type) }))
    .concat([{ type: "other", list: wallets.filter((w) => !WALLET_ORDER.includes(w.wallet_type)) }])
    .filter((g) => g.list.length > 0);

  const pending = d?.pending || [];
  const pendingDue = pending.reduce((s, p) => s + n(p.pending_amount), 0);
  const biggest = [...pending].sort((a, b) => n(b.pending_amount) - n(a.pending_amount)).slice(0, 5);
  const toApprove = d?.toApprove || [];

  return (
    <div className="-m-3 min-h-full bg-navy-50 p-4 pb-6 md:rounded-2xl">
      {head}
      <header className={`mb-3 flex items-center gap-2 ${head ? "sr-only" : ""}`}>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold text-slate-900">Accounts</h1>
          <p className="text-sm text-slate-600">{d ? `Today, ${shortDate(d.today)}` : "Today"}</p>
        </div>
        <button type="button" onClick={load} disabled={loading} aria-label="Refresh"
          className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100 disabled:opacity-50">
          <FiRefreshCw className={`h-5 w-5 ${loading ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
        </button>
      </header>
      {failed && <LoadError text="Couldn't load the accounts." onRetry={load} />}

      {/* Money today */}
      <section aria-label="Money today" aria-busy={loading} className="rounded-3xl bg-navy-100 p-4 text-navy-900">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <p className="text-sm text-navy-800">Came in today</p>
            <p className="text-2xl font-bold">{day ? inr2(moneyIn) : "–"}</p>
          </div>
          <div>
            <p className="text-sm text-navy-800">Went out today</p>
            <p className="text-2xl font-bold">{day ? inr2(moneyOut) : "–"}</p>
          </div>
        </div>
        {day && (
          <table className="mt-3 w-full text-sm">
            <caption className="sr-only">Today's money by kind of wallet</caption>
            <thead>
              <tr className="text-left text-xs text-navy-800">
                <th scope="col" className="py-1 font-medium">Wallets</th>
                <th scope="col" className="py-1 text-right font-medium">In</th>
                <th scope="col" className="py-1 text-right font-medium">Out</th>
              </tr>
            </thead>
            <tbody>
              {lines.map(([name, cameIn, wentOut]) => (
                <tr key={name} className="border-t border-navy-200">
                  <th scope="row" className="py-2 text-left font-medium">{name}</th>
                  <td className="py-2 text-right font-semibold">{inr2(cameIn)}</td>
                  <td className="py-2 text-right font-semibold">{inr2(wentOut)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {d && !day && !failed && <p className="mt-2 text-sm">Couldn't load today's money.</p>}
        <p className="mt-2 text-xs text-navy-800">Transfers between your own wallets are not counted.</p>
      </section>

      {/* Closing */}
      <SectionTitle>Daily closing</SectionTitle>
      <section className="rounded-2xl bg-white px-4 py-1 shadow-sm">
        {!d && <p className="py-3 text-sm text-slate-600">Loading…</p>}
        {d && (
          <div className="divide-y divide-slate-200">
            {tView
              ? <ClosingLine title="Today" view={tView.kind === "not_closed" ? { ...tView, tone: "warn", label: "Not closed yet", detail: "Close it when the counter shuts" } : tView} />
              : <p className="py-2.5 text-sm text-slate-600">Couldn't check today's closing.</p>}
            {yView
              ? <ClosingLine title={`Yesterday, ${shortDate(d.yesterday)}`} view={yView} />
              : <p className="py-2.5 text-sm text-slate-600">Couldn't check yesterday's closing.</p>}
          </div>
        )}
        {paths.closeDay ? (
          <Link to={paths.closeDay}
            className={`my-3 flex min-h-[52px] items-center justify-center gap-2 rounded-full text-base font-semibold ${todayOpen || !tView ? "bg-navy-700 text-white" : "border border-slate-300 text-navy-700"}`}>
            <FiCheckSquare className="h-5 w-5" aria-hidden="true" /> {todayOpen || !tView ? "Count cash and close the day" : "Open the close-day screen"}
          </Link>
        ) : <div className="h-2" />}
      </section>

      {/* Waiting */}
      {(toApprove.length > 0 || pending.length > 0) && (
        <>
          <SectionTitle>{paths.lookOnly ? "Waiting at the centre" : "Waiting on you"}</SectionTitle>
          <div className="space-y-2">
            {toApprove.length > 0 && (
              <Row to={paths.expenses} icon={FiFileText}
                title={`${plural(toApprove.length, "expense")} to approve`}
                sub={rupees(toApprove.reduce((s, e) => s + n(e.amount), 0))} />
            )}
            {pending.length > 0 && (
              <Row to={paths.pending} icon={FiClock}
                title={`${plural(pending.length, "payment")} still to collect`} sub={`${inr2(pendingDue)} in all`} />
            )}
          </div>
        </>
      )}

      {/* Wallets */}
      <SectionTitle>Wallets now</SectionTitle>
      <section className="rounded-2xl bg-white p-4 shadow-sm">
        {!d && <p className="text-sm text-slate-600">Loading…</p>}
        {d && !d.wallets && <p className="text-sm text-slate-600">Couldn't load the wallets.</p>}
        {d?.wallets && wallets.length === 0 && <p className="text-sm text-slate-600">This centre has no wallets yet.</p>}
        {wallets.length > 0 && (
          <>
            <p className="text-sm text-slate-600">In all wallets</p>
            <p className="text-2xl font-bold text-slate-900">{inr2(walletTotal)}</p>
            {groups.map(({ type, list }) => (
              <div key={type} className="mt-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">{WALLET_WORD[type] || "Other"}</h3>
                <ul className="divide-y divide-slate-200">
                  {list.map((w) => (
                    <li key={w.id} className="flex items-center justify-between gap-3 py-2.5">
                      <span className="min-w-0 truncate text-[15px] text-slate-900">{w.name}</span>
                      <span className={`shrink-0 text-[15px] font-semibold ${n(w.balance) < 0 ? "text-red-800" : "text-slate-900"}`}>
                        {inr2(w.balance)}{n(w.balance) < 0 && <span className="ml-1 text-xs font-medium">below zero</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </>
        )}
      </section>

      {/* Who still owes */}
      {biggest.length > 0 && (
        <>
          <SectionTitle>Biggest payments still to collect</SectionTitle>
          <section className="rounded-2xl bg-white px-4 py-1 shadow-sm">
            <ul className="divide-y divide-slate-200">
              {biggest.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-medium text-slate-900">{p.customer_name || "Customer"}</span>
                    <span className="block truncate text-sm text-slate-600">
                      {[p.service_name, p.staff_name && `by ${p.staff_name}`, p.created_at && shortDate(p.created_at)].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="shrink-0 text-[15px] font-bold text-slate-900">{inr2(p.pending_amount)}</span>
                </li>
              ))}
            </ul>
            <Link to={paths.pending} state={{ tab: "pending" }} className="flex min-h-[48px] items-center justify-between border-t border-slate-200 text-sm font-semibold text-navy-700">
              {paths.lookOnly ? "See all" : "See all and collect a payment"} <FiChevronRight className="h-5 w-5" aria-hidden="true" />
            </Link>
          </section>
        </>
      )}

      <Link to={paths.full} className="mt-5 flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-slate-300 px-4 text-center text-sm font-semibold text-navy-700">
        <FiMonitor className="h-4 w-4 shrink-0" aria-hidden="true" /> Full accounts (ledger, reconciliation, bank statements)
      </Link>
    </div>
  );
};

export default SupervisorMobileAccounts;
