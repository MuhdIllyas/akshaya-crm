import React from "react";
import { Link } from "react-router-dom";
import {
  FiMessageSquare, FiCheckSquare, FiCalendar, FiEdit3, FiCreditCard, FiTrendingUp, FiDollarSign,
  FiClock, FiSearch, FiUsers, FiBookOpen, FiTag, FiTarget, FiBell, FiUser, FiVolume2, FiPlusCircle,
  FiChevronRight, FiBook, FiCheckCircle, FiList, FiBriefcase, FiSettings, FiCamera, FiInbox, FiSmartphone,
  FiPenTool, FiImage, FiUploadCloud, FiClipboard, FiRepeat,
} from "react-icons/fi";
import { useNotifications } from "../../context/NotificationContext";
import MyAvatar from "@/components/phone/MyAvatar";
import useBillsAccess from "@/hooks/useBillsAccess";

/* "More" in the phone bottom bar: every staff page as a grid, so nothing is more
   than two taps away without opening the side menu. Keep the list in step with the
   staff menu in layouts/DashboardLayout.jsx. */

const ITEMS = [
  { to: "/dashboard/staff/messenger", label: "Messenger", icon: FiMessageSquare },
  { to: "/dashboard/staff/tasks", label: "My tasks", icon: FiCheckSquare },
  { to: "/dashboard/staff/calendar", label: "Calendar", icon: FiCalendar },
  { to: "/dashboard/staff/notes", label: "Notes", icon: FiEdit3 },
  { to: "/dashboard/staff/service_entry", label: "Service entry", icon: FiPlusCircle },
  { to: "/dashboard/staff/scan", label: "Scan to desk", icon: FiCamera },
  { to: "/dashboard/staff/sign", label: "Signature", icon: FiPenTool },
  { to: "/dashboard/staff/photo", label: "Passport photo", icon: FiImage },
  { to: "/dashboard/staff/customer-upload", label: "Customer upload", icon: FiUploadCloud },
  { to: "/dashboard/staff/scans", label: "Phone ↔ Desk", icon: FiInbox },
  { to: "/dashboard/staff/expense_entry", label: "Expense entry", icon: FiDollarSign },
  { to: "/dashboard/staff/pending_payments", label: "Pending payments", icon: FiClock },
  { to: "/dashboard/staff/performance", label: "Performance", icon: FiTrendingUp },
  { to: "/dashboard/staff/track_service", label: "Track service", icon: FiSearch },
  { to: "/dashboard/staff/track_service/my-checks", label: "My checks", icon: FiClipboard },
  { to: "/dashboard/staff/bills", label: "Bills & renewals", icon: FiRepeat, bills: true },
  { to: "/dashboard/staff/customers", label: "Customers", icon: FiUser },
  { to: "/dashboard/staff/token", label: "Token generator", icon: FiTag },
  { to: "/dashboard/staff/leads", label: "Leads", icon: FiTarget },
  { to: "/dashboard/staff/teams", label: "My team", icon: FiUsers },
  { to: "/dashboard/staff/operationshub", label: "Knowledge Hub", icon: FiBookOpen },
  { to: "/dashboard/staff/campaigns", label: "Campaigns", icon: FiVolume2 },
  { to: "/dashboard/staff/notifications", label: "Notifications", icon: FiBell, badge: "notifications" },
];

// Supervisors also get their centre pages (the supervisor menu in DashboardLayout)
const CENTRE_ITEMS = [
  { to: "/dashboard/supervisor/accounts", label: "Accounts", icon: FiBook },
  { to: "/dashboard/supervisor/expenses", label: "Expense approvals", icon: FiCheckCircle },
  { to: "/dashboard/supervisor/entries", label: "Today's entries", icon: FiList },
  { to: "/dashboard/supervisor/agent-summary", label: "Agent summary", icon: FiClipboard },
  { to: "/dashboard/supervisor/mywork", label: "My work", icon: FiBriefcase },
  { to: "/dashboard/supervisor/staff-phones", label: "Attendance phones", icon: FiSmartphone },
  { to: "/dashboard/supervisor/settings", label: "Settings", icon: FiSettings },
];

const StaffMore = () => {
  const name = localStorage.getItem("name") || "";
  const role = localStorage.getItem("role") || "staff";
  const { unreadCount: notifications } = useNotifications();
  const badges = { notifications };
  const billsAllowed = useBillsAccess(); // only for the staff who do that work

  return (
    <div className="-m-3 min-h-full bg-navy-50 md:rounded-2xl p-4 pb-6 sm:-m-5 md:m-0 md:max-w-2xl">
      <header className="mb-4 flex items-center gap-3">
        <MyAvatar name={name} />
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold text-slate-900">{name}</h1>
          <p className="text-sm capitalize text-slate-600">{role}</p>
        </div>
      </header>

      <Link to="/dashboard/staff/attendance" className="flex items-center gap-3 rounded-3xl bg-navy-100 p-4 text-navy-900">
        <FiCreditCard className="h-6 w-6 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold">Salary, payslips and attendance</p>
          <p className="text-sm text-navy-800">Download a payslip, apply for leave, see your hours</p>
        </div>
        <FiChevronRight className="h-5 w-5" aria-hidden="true" />
      </Link>

      {role === "supervisor" && (
        <>
          <h2 className="mb-2 mt-4 px-1 text-sm font-semibold text-slate-700">Centre</h2>
          <nav aria-label="Centre pages" className="grid grid-cols-3 gap-2">
            {CENTRE_ITEMS.map(({ to, label, icon: Icon }) => (
              <Link key={to} to={to} className="flex min-h-[88px] flex-col items-center justify-center gap-1.5 rounded-2xl bg-white px-1 text-center shadow-sm">
                <Icon className="h-6 w-6 text-navy-700" aria-hidden="true" />
                <span className="text-xs font-medium leading-tight text-slate-900">{label}</span>
              </Link>
            ))}
          </nav>
          <h2 className="mb-2 mt-4 px-1 text-sm font-semibold text-slate-700">My work</h2>
        </>
      )}

      <nav aria-label="All pages" className={`${role === "supervisor" ? "" : "mt-4 "}grid grid-cols-3 gap-2`}>
        {ITEMS.filter((i) => billsAllowed || !i.bills).map(({ to, label, icon: Icon, badge }) => {
          const count = badge ? badges[badge] : 0;
          return (
            <Link key={to} to={to} className="relative flex min-h-[88px] flex-col items-center justify-center gap-1.5 rounded-2xl bg-white px-1 text-center shadow-sm">
              <Icon className="h-6 w-6 text-navy-700" aria-hidden="true" />
              <span className="text-xs font-medium leading-tight text-slate-900">{label}</span>
              {count > 0 && (
                <span className="absolute right-2 top-2 min-w-[20px] rounded-full bg-red-600 px-1 text-center text-[11px] font-bold leading-5 text-white">
                  {count > 99 ? "99+" : count}
                  <span className="sr-only"> unread</span>
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <button type="button" onClick={() => window.dispatchEvent(new Event("sahayi:open-menu"))}
        className="mt-4 flex min-h-[52px] w-full items-center justify-center rounded-full border border-slate-300 bg-white text-sm font-semibold text-navy-700">
        Full menu, colour theme and sign out
      </button>

      <p className="mt-5 px-1 text-sm text-slate-600">
        Colours follow the theme you chose in Sahayi.
      </p>
    </div>
  );
};

export default StaffMore;
