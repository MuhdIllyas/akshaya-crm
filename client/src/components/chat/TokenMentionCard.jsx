import React, { useEffect, useState } from "react";
import { FiHash, FiPhone, FiBriefcase, FiUser, FiChevronRight, FiLock, FiAward } from "react-icons/fi";
import StaffName from "@/components/staff/StaffName";
import CustomerPhone from "@/components/contact/CustomerPhone";

const API_BASE_URL = import.meta.env.VITE_API_URL;

const tokensPath = (token) => {
  const role = localStorage.getItem("role")?.trim()?.toLowerCase();
  if (role === "admin" || role === "superadmin") return "/dashboard/admin/token";
  if (token?.type === "campaign") return "/dashboard/staff/campaigns";
  return "/dashboard/staff/token";
};

const STATUS = {
  pending: "bg-amber-100 text-amber-800",
  processed: "bg-emerald-100 text-emerald-800",
  completed: "bg-sky-100 text-sky-800",
  cancelled: "bg-rose-100 text-rose-700",
};

/**
 * Token card for a "token" mention in a chat message. The server applies the
 * same centre rule as the tokens list: anyone at that centre can see it, a
 * superadmin can see any.
 */
// bare: no border/shadow of its own, for when it sits inside a joined message block
const TokenMentionCard = ({ entityId, displayText, bare = false }) => {
  const [state, setState] = useState({ loading: true, data: null, status: 0 });

  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE_URL}/api/chat/mentions/token/${entityId}`, {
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
        <FiLock className="shrink-0" size={13} /> You don't have access to this token
      </div>
    );
  }
  if (!state.data) return <span className="font-medium line-through opacity-70" title="Token not found">{displayText}</span>;

  const t = state.data;
  const statusClass = STATUS[t.status] || "bg-slate-100 text-slate-600";

  return (
    <div
      onClick={(e) => { e.stopPropagation(); window.open(tokensPath(t), "_blank"); }}
      className={`${shell} cursor-pointer select-none transition hover:ring-blue-300`}
    >
      <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-navy-700">
          <FiHash size={12} /> Token
        </span>
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold capitalize ${statusClass}`}>{t.status}</span>
      </div>
      <div className="space-y-1.5 p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate font-mono text-sm font-semibold leading-tight">{t.token_id}</p>
          {t.campaign_name && (
            <span className="flex shrink-0 items-center gap-1 rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">
              <FiAward size={10} /> {t.campaign_name}
            </span>
          )}
        </div>
        {t.customer_name && <p className="text-[13px] text-slate-600">{t.customer_name}</p>}
        {t.phone && (
          <p className="flex items-center gap-2 text-[13px] text-slate-600">
            <FiPhone className="shrink-0 text-slate-400" size={13} /> <CustomerPhone phone={t.phone} name={t.customer_name} className="hover:text-navy-700 hover:underline" />
          </p>
        )}
        {t.service_name && (
          <p className="flex items-center gap-2 truncate text-[13px] text-slate-600">
            <FiBriefcase className="shrink-0 text-slate-400" size={13} /> {t.service_name}{t.subcategory_name ? ` · ${t.subcategory_name}` : ""}
          </p>
        )}
        <p className="flex items-center gap-2 text-[12px] text-slate-500">
          <FiUser className="shrink-0 text-slate-400" size={12} />
          {t.staff_id ? <StaffName id={t.staff_id} name={t.staff_name} showDot={false} fallback="Staff" /> : "Unassigned"}
        </p>
      </div>
      <div className="flex justify-end border-t border-slate-100 px-3 py-2">
        <span className="flex items-center gap-0.5 text-xs font-medium text-navy-700">
          Open tokens <FiChevronRight size={12} />
        </span>
      </div>
    </div>
  );
};

export default TokenMentionCard;
