import React, { useEffect, useState } from "react";
import { FiDollarSign, FiCalendar, FiUser, FiChevronRight, FiLock, FiArrowRight } from "react-icons/fi";
import StaffName from "@/components/staff/StaffName";

const API_BASE_URL = import.meta.env.VITE_API_URL;

const transactionsPath = () => {
  const role = localStorage.getItem("role")?.trim()?.toLowerCase();
  if (role === "superadmin") return "/dashboard/superadmin/reports";
  if (role === "supervisor") return "/dashboard/supervisor/accounts";
  return "/dashboard/admin/reports";
};

const fmtAmount = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

/**
 * Wallet transaction card for a "transaction" mention in a chat message.
 * The server applies the same centre + manager rule as the Transactions report.
 */
// bare: no border/shadow of its own, for when it sits inside a joined message block
const TransactionMentionCard = ({ entityId, displayText, bare = false }) => {
  const [state, setState] = useState({ loading: true, data: null, status: 0 });

  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE_URL}/api/chat/mentions/transaction/${entityId}`, {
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
        <FiLock className="shrink-0" size={13} /> You don't have access to this transaction
      </div>
    );
  }
  if (!state.data) return <span className="font-medium line-through opacity-70" title="Transaction not found">{displayText}</span>;

  const t = state.data;
  const isTransfer = t.transaction_type === "transfer";
  const amountClass = isTransfer ? "text-slate-700" : t.transaction_type === "debit" ? "text-rose-600" : "text-emerald-600";
  const sign = isTransfer ? "" : t.transaction_type === "debit" ? "-" : "+";

  return (
    <div
      onClick={(e) => { e.stopPropagation(); window.open(transactionsPath(), "_blank"); }}
      className={`${shell} cursor-pointer select-none transition hover:ring-blue-300`}
    >
      <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-navy-700">
          <FiDollarSign size={12} /> Transaction
        </span>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold capitalize text-slate-600">{t.category}</span>
      </div>
      <div className="space-y-1.5 p-3">
        <div className="flex items-start justify-between gap-2">
          {isTransfer ? (
            <p className="flex min-w-0 items-center gap-1.5 truncate text-sm font-semibold leading-tight">
              {t.from_wallet_name || "?"} <FiArrowRight className="shrink-0 text-slate-400" size={12} /> {t.to_wallet_name || "?"}
            </p>
          ) : (
            <p className="truncate text-sm font-semibold leading-tight">{t.description || "Transaction"}</p>
          )}
          <p className={`shrink-0 text-sm font-bold tabular-nums ${amountClass}`}>{sign}{fmtAmount(t.amount)}</p>
        </div>
        {t.customer_name && <p className="text-[12px] text-slate-500">{t.customer_name}</p>}
        {t.created_at && (
          <p className="flex items-center gap-2 text-[12px] text-slate-500">
            <FiCalendar className="shrink-0 text-slate-400" size={12} /> {fmtDate(t.created_at)}
          </p>
        )}
        {t.staff_id && (
          <p className="flex items-center gap-2 text-[12px] text-slate-500">
            <FiUser className="shrink-0 text-slate-400" size={12} />
            <StaffName id={t.staff_id} name={t.staff_name} showDot={false} fallback="Staff" />
          </p>
        )}
      </div>
      <div className="flex justify-end border-t border-slate-100 px-3 py-2">
        <span className="flex items-center gap-0.5 text-xs font-medium text-navy-700">
          Open transactions <FiChevronRight size={12} />
        </span>
      </div>
    </div>
  );
};

export default TransactionMentionCard;
