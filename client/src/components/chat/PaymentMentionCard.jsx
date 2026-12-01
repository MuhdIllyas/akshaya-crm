import React, { useEffect, useState } from "react";
import { FiCreditCard, FiPhone, FiBriefcase, FiUser, FiChevronRight, FiLock } from "react-icons/fi";
import StaffName from "@/components/staff/StaffName";
import CustomerPhone from "@/components/contact/CustomerPhone";

const API_BASE_URL = import.meta.env.VITE_API_URL;

const paymentsPath = () => {
  const role = localStorage.getItem("role")?.trim()?.toLowerCase();
  if (role === "superadmin") return "/dashboard/superadmin/reports";
  if (role === "admin") return "/dashboard/admin/reports";
  if (role === "supervisor") return "/dashboard/supervisor/accounts";
  return "/dashboard/staff/pending_payments";
};

const fmtAmount = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

/**
 * Pending-payment card for a "payment" mention in a chat message: the balance
 * still due on a service entry. The server applies the same centre + owner
 * rule as the Pending Payments list.
 */
// bare: no border/shadow of its own, for when it sits inside a joined message block
const PaymentMentionCard = ({ entityId, displayText, bare = false }) => {
  const [state, setState] = useState({ loading: true, data: null, status: 0 });

  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE_URL}/api/chat/mentions/payment/${entityId}`, {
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
        <FiLock className="shrink-0" size={13} /> You don't have access to this payment
      </div>
    );
  }
  if (!state.data) return <span className="font-medium line-through opacity-70" title="Payment not found">{displayText}</span>;

  const p = state.data;
  const due = Number(p.pending_amount || 0);

  return (
    <div
      onClick={(e) => { e.stopPropagation(); window.open(paymentsPath(), "_blank"); }}
      className={`${shell} cursor-pointer select-none transition hover:ring-blue-300`}
    >
      <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-navy-700">
          <FiCreditCard size={12} /> Pending payment
        </span>
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${due > 0 ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-800"}`}>
          {due > 0 ? `${fmtAmount(due)} due` : "Paid in full"}
        </span>
      </div>
      <div className="space-y-1.5 p-3">
        <p className="text-sm font-semibold leading-tight">{p.customer_name || "Customer"}</p>
        {p.customer_phone && (
          <p className="flex items-center gap-2 text-[13px] text-slate-600">
            <FiPhone className="shrink-0 text-slate-400" size={13} /> <CustomerPhone phone={p.customer_phone} name={p.customer_name} className="hover:text-navy-700 hover:underline" />
          </p>
        )}
        {p.service_name && (
          <p className="flex items-center gap-2 truncate text-[13px] text-slate-600">
            <FiBriefcase className="shrink-0 text-slate-400" size={13} /> {p.service_name}{p.subcategory_name ? ` · ${p.subcategory_name}` : ""}
          </p>
        )}
        <p className="text-[12px] text-slate-500">
          Paid {fmtAmount(p.paid_amount)} of {fmtAmount(p.total_charges)}
        </p>
        <p className="flex items-center gap-2 text-[12px] text-slate-500">
          <FiUser className="shrink-0 text-slate-400" size={12} />
          <StaffName id={p.staff_id} name={p.staff_name} showDot={false} fallback="Staff" />
        </p>
      </div>
      <div className="flex justify-end border-t border-slate-100 px-3 py-2">
        <span className="flex items-center gap-0.5 text-xs font-medium text-navy-700">
          Open pending payments <FiChevronRight size={12} />
        </span>
      </div>
    </div>
  );
};

export default PaymentMentionCard;
