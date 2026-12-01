import React, { useEffect, useState } from "react";
import { FiDollarSign, FiCalendar, FiUser, FiChevronRight, FiLock } from "react-icons/fi";
import StaffName from "@/components/staff/StaffName";

const API_BASE_URL = import.meta.env.VITE_API_URL;

const expensesPath = () => {
  const role = localStorage.getItem("role")?.trim()?.toLowerCase();
  if (role === "superadmin") return "/dashboard/superadmin/expensemanagement";
  if (role === "admin") return "/dashboard/admin/expensemanagement";
  if (role === "supervisor") return "/dashboard/supervisor/expenses";
  return "/dashboard/staff/expense_entry";
};

const STATUS = {
  pending: ["Pending", "bg-amber-100 text-amber-800"],
  approved: ["Approved", "bg-emerald-100 text-emerald-800"],
  auto_approved: ["Auto approved", "bg-violet-100 text-violet-800"],
  paid: ["Paid", "bg-sky-100 text-sky-800"],
  rejected: ["Rejected", "bg-rose-100 text-rose-700"],
};

const fmtAmount = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

/**
 * Expense card for an "expense" mention in a chat message. The server applies
 * the same centre rule as the expense list, plus lets the expense's own staff
 * member see it, so someone outside that can't see the card's details.
 */
// bare: no border/shadow of its own, for when it sits inside a joined message block
const ExpenseMentionCard = ({ entityId, displayText, bare = false }) => {
  const [state, setState] = useState({ loading: true, data: null, status: 0 });

  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE_URL}/api/chat/mentions/expense/${entityId}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
    })
      .then(async (r) => ({ status: r.status, data: r.ok ? await r.json() : null }))
      .catch(() => ({ status: 0, data: null }))
      .then((res) => alive && setState({ loading: false, ...res }));
    return () => { alive = false; };
  }, [entityId]);

  const shell = bare ? "block w-full overflow-hidden bg-white text-left text-slate-800" : "block w-72 max-w-full overflow-hidden rounded-xl bg-white text-left text-slate-800 shadow-sm ring-1 ring-slate-200";

  if (state.loading) return <span className="animate-pulse font-medium opacity-70">{displayText}</span>;
  if (state.status === 403) {
    return (
      <div className={`${shell} flex items-center gap-2 px-3 py-2.5 text-xs text-slate-500`}>
        <FiLock className="shrink-0" size={13} /> You don't have access to this expense
      </div>
    );
  }
  if (!state.data) return <span className="font-medium line-through opacity-70" title="Expense not found">{displayText}</span>;

  const e = state.data;
  const [statusLabel, statusClass] = STATUS[e.status] || STATUS.pending;

  return (
    <div
      onClick={(ev) => { ev.stopPropagation(); window.open(expensesPath(), "_blank"); }}
      className={`${shell} cursor-pointer select-none transition hover:ring-blue-300`}
    >
      <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-navy-700">
          <FiDollarSign size={12} /> Expense
        </span>
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${statusClass}`}>{statusLabel}</span>
      </div>
      <div className="space-y-1.5 p-3">
        <div className="flex items-start justify-between gap-2">
          <p className="truncate text-sm font-semibold leading-tight">{e.description || e.category || "Expense"}</p>
          <p className="shrink-0 text-sm font-bold tabular-nums text-slate-900">{fmtAmount(e.amount)}</p>
        </div>
        {e.category && <p className="text-[12px] text-slate-500">{e.category}{e.wallet_name ? ` · ${e.wallet_name}` : ""}</p>}
        {e.expense_date && (
          <p className="flex items-center gap-2 text-[12px] text-slate-500">
            <FiCalendar className="shrink-0 text-slate-400" size={12} /> {fmtDate(e.expense_date)}
          </p>
        )}
        <p className="flex items-center gap-2 text-[12px] text-slate-500">
          <FiUser className="shrink-0 text-slate-400" size={12} />
          <StaffName id={e.staff_id} name={e.staff_name} showDot={false} fallback="Staff" />
        </p>
      </div>
      <div className="flex justify-end border-t border-slate-100 px-3 py-2">
        <span className="flex items-center gap-0.5 text-xs font-medium text-navy-700">
          Open expenses <FiChevronRight size={12} />
        </span>
      </div>
    </div>
  );
};

export default ExpenseMentionCard;
