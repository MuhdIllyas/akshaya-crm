import React, { useEffect, useState } from "react";
import { FiCalendar, FiUser, FiChevronRight, FiLock } from "react-icons/fi";
import StaffName from "@/components/staff/StaffName";

const API_BASE_URL = import.meta.env.VITE_API_URL;

const attendancePath = () => {
  const role = localStorage.getItem("role")?.trim()?.toLowerCase();
  if (role === "superadmin") return "/dashboard/superadmin/attendance";
  if (role === "admin") return "/dashboard/admin/attendancemanagement";
  return "/dashboard/staff/attendance";
};

const STATUS = {
  pending: "bg-amber-100 text-amber-800",
  approved: "bg-emerald-100 text-emerald-800",
  rejected: "bg-rose-100 text-rose-700",
};

const titleCase = (s) => (s ? String(s).split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") : "Leave");
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

/**
 * Leave request card for a "leave" mention in a chat message. The server
 * applies the same rule as the leave list: the leave's own staff member sees
 * it, or an admin/superadmin sees any leave in their centre.
 */
// bare: no border/shadow of its own, for when it sits inside a joined message block
const LeaveMentionCard = ({ entityId, displayText, bare = false }) => {
  const [state, setState] = useState({ loading: true, data: null, status: 0 });

  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE_URL}/api/chat/mentions/leave/${entityId}`, {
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
        <FiLock className="shrink-0" size={13} /> You don't have access to this leave request
      </div>
    );
  }
  if (!state.data) return <span className="font-medium line-through opacity-70" title="Leave request not found">{displayText}</span>;

  const l = state.data;

  return (
    <div
      onClick={(e) => { e.stopPropagation(); window.open(attendancePath(), "_blank"); }}
      className={`${shell} cursor-pointer select-none transition hover:ring-blue-300`}
    >
      <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-navy-700">
          <FiCalendar size={12} /> Leave request
        </span>
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold capitalize ${STATUS[l.status] || STATUS.pending}`}>{l.status}</span>
      </div>
      <div className="space-y-1.5 p-3">
        <p className="text-sm font-semibold leading-tight">{titleCase(l.type)}</p>
        <p className="text-[13px] text-slate-600">
          {fmtDate(l.from_date)}{l.to_date && l.to_date !== l.from_date ? ` – ${fmtDate(l.to_date)}` : ""}
          {l.leave_duration === "half" ? ` · Half day${l.leave_time ? ` (${l.leave_time})` : ""}` : ""}
        </p>
        {l.reason && <p className="line-clamp-2 text-[13px] text-slate-600">{l.reason}</p>}
        <p className="flex items-center gap-2 text-[12px] text-slate-500">
          <FiUser className="shrink-0 text-slate-400" size={12} />
          <StaffName id={l.staff_id} name={l.staff_name} showDot={false} fallback="Staff" />
          {l.department && <span className="text-slate-400">· {l.department}</span>}
        </p>
      </div>
      <div className="flex justify-end border-t border-slate-100 px-3 py-2">
        <span className="flex items-center gap-0.5 text-xs font-medium text-navy-700">
          Open attendance <FiChevronRight size={12} />
        </span>
      </div>
    </div>
  );
};

export default LeaveMentionCard;
