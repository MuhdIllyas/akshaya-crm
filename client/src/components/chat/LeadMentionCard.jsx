import React, { useEffect, useState } from "react";
import { FiUserPlus, FiPhone, FiBriefcase, FiUser, FiChevronRight, FiLock } from "react-icons/fi";
import StaffName from "@/components/staff/StaffName";
import CustomerPhone from "@/components/contact/CustomerPhone";

const API_BASE_URL = import.meta.env.VITE_API_URL;

const leadsPath = () => {
  const role = localStorage.getItem("role")?.trim()?.toLowerCase();
  if (role === "superadmin") return "/dashboard/superadmin/leads";
  if (role === "admin") return "/dashboard/admin/leads";
  return "/dashboard/staff/leads";
};

const STATUS = {
  new: ["New", "bg-blue-100 text-blue-700"],
  contacted: ["Contacted", "bg-violet-100 text-violet-700"],
  follow_up: ["Follow-up", "bg-amber-100 text-amber-800"],
  converted: ["Converted", "bg-green-100 text-green-800"],
  lost: ["Lost", "bg-red-100 text-red-800"],
};

// Same name rule as leadName() in Leads.jsx: leads have no single "name"
// column, just free-text customer_details (and sometimes a WhatsApp name).
const tidy = (s) => String(s || "").replace(/\s*(?:\\n|\r?\n)+\s*/g, ", ").trim();
const leadName = (l) => tidy(l.customer_details).split(",")[0]?.trim() || l.whatsapp_name || "Unknown";
const fmtPhone = (p) => (p && p.length === 10 ? `+91 ${p.slice(0, 5)} ${p.slice(5)}` : p || "");

/**
 * Lead card for a "lead" mention in a chat message. The server applies the
 * leads list's own visibility rule (same centre, or no centre, or superadmin),
 * so someone who couldn't see the lead on their own Leads page gets a locked card.
 */
// bare: no border/shadow of its own, for when it sits inside a joined message block
const LeadMentionCard = ({ entityId, displayText, bare = false }) => {
  const [state, setState] = useState({ loading: true, data: null, status: 0 });

  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE_URL}/api/chat/mentions/lead/${entityId}`, {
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
        <FiLock className="shrink-0" size={13} /> You don't have access to this lead
      </div>
    );
  }
  if (!state.data) return <span className="font-medium line-through opacity-70" title="Lead not found">{displayText}</span>;

  const l = state.data;
  const [statusLabel, statusClass] = STATUS[l.status] || STATUS.new;

  return (
    <div
      onClick={(e) => { e.stopPropagation(); window.open(leadsPath(), "_blank"); }}
      className={`${shell} cursor-pointer select-none transition hover:ring-blue-300`}
    >
      <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-navy-700">
          <FiUserPlus size={12} /> Lead
        </span>
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${statusClass}`}>{statusLabel}</span>
      </div>
      <div className="space-y-1.5 p-3">
        <p className="text-sm font-semibold leading-tight">{leadName(l)}</p>
        {l.phone && (
          <p className="flex items-center gap-2 text-[13px] text-slate-600">
            <FiPhone className="shrink-0 text-slate-400" size={13} /> <CustomerPhone phone={l.phone} name={leadName(l)} className="hover:text-navy-700 hover:underline">{fmtPhone(l.phone)}</CustomerPhone>
          </p>
        )}
        {l.service_needed && (
          <p className="flex items-center gap-2 truncate text-[13px] text-slate-600">
            <FiBriefcase className="shrink-0 text-slate-400" size={13} /> {l.service_needed}
          </p>
        )}
        <p className="flex items-center gap-2 text-[12px] text-slate-500">
          <FiUser className="shrink-0 text-slate-400" size={12} />
          {l.assigned_to ? <StaffName id={l.assigned_to} name={l.assigned_to_name} showDot={false} fallback="Staff" /> : "Unassigned"}
        </p>
      </div>
      <div className="flex justify-end border-t border-slate-100 px-3 py-2">
        <span className="flex items-center gap-0.5 text-xs font-medium text-navy-700">
          Open leads <FiChevronRight size={12} />
        </span>
      </div>
    </div>
  );
};

export default LeadMentionCard;
