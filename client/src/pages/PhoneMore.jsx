import React from "react";
import { Link } from "react-router-dom";
import {
  FiCalendar, FiEdit3, FiUsers, FiMonitor, FiCreditCard, FiLayers, FiList, FiUser, FiTag, FiDollarSign,
  FiFileText, FiBell, FiTarget, FiMessageSquare, FiBookOpen, FiVolume2, FiBarChart2, FiTrendingUp, FiSettings, FiMapPin, FiSmartphone, FiCheckSquare, FiClipboard, FiRepeat,
} from "react-icons/fi";
import { useNotifications } from "../context/NotificationContext";
import MyAvatar from "@/components/phone/MyAvatar";

/* "More" in the phone bottom bar for admins and superadmins: every page of their
   side menu as a grid. Keep the lists in step with the menus in
   layouts/DashboardLayout.jsx. (Staff and supervisors use pages/staff/StaffMore.jsx.) */

const admin = (p) => `/dashboard/admin/${p}`;
const sa = (p) => `/dashboard/superadmin/${p}`;

const ITEMS = {
  admin: [
    { to: admin("calendar"), label: "Calendar", icon: FiCalendar },
    { to: admin("notes"), label: "Notes", icon: FiEdit3 },
    { to: admin("staff"), label: "Staff", icon: FiUsers },
    { to: admin("livescreens"), label: "Live screens", icon: FiMonitor },
    { to: admin("wallets"), label: "Wallets", icon: FiCreditCard },
    { to: admin("services"), label: "Services", icon: FiLayers },
    { to: admin("servicelogs"), label: "Service logs", icon: FiList },
    { to: admin("agent-summary"), label: "Agent summary", icon: FiClipboard },
    { to: admin("bills"), label: "Bills & renewals", icon: FiRepeat },
    { to: admin("customers"), label: "Customers", icon: FiUser },
    { to: admin("token"), label: "Token generator", icon: FiTag },
    { to: admin("attendancemanagement"), label: "Salary", icon: FiDollarSign },
    { to: admin("expensemanagement"), label: "Expenses", icon: FiFileText },
    { to: admin("notifications"), label: "Notifications", icon: FiBell, badge: true },
    { to: admin("leads"), label: "Leads", icon: FiTarget },
    { to: admin("messenger"), label: "Messenger", icon: FiMessageSquare },
    { to: admin("tasks"), label: "Tasks", icon: FiCheckSquare },
    { to: admin("operationshub"), label: "Knowledge Hub", icon: FiBookOpen },
    { to: admin("teams"), label: "Teams", icon: FiUsers },
    { to: admin("campaigns"), label: "Campaigns", icon: FiVolume2 },
    { to: admin("reports"), label: "Reports", icon: FiBarChart2 },
    { to: admin("analytics"), label: "Analytics", icon: FiTrendingUp },
    { to: admin("staff-phones"), label: "Attendance phones", icon: FiSmartphone },
    { to: admin("settings"), label: "Settings", icon: FiSettings },
  ],
  superadmin: [
    { to: sa("centremanagement"), label: "Centres", icon: FiMapPin },
    { to: sa("calendar"), label: "Calendar", icon: FiCalendar },
    { to: sa("notes"), label: "Notes", icon: FiEdit3 },
    { to: sa("staffmanagement"), label: "Staff", icon: FiUsers },
    { to: sa("livescreens"), label: "Live screens", icon: FiMonitor },
    { to: sa("walletmanagement"), label: "Wallets", icon: FiCreditCard },
    { to: sa("servicemanagement"), label: "Services", icon: FiLayers },
    { to: sa("servicelogs"), label: "Service logs", icon: FiList },
    { to: admin("agent-summary"), label: "Agent summary", icon: FiClipboard },
    { to: sa("customers"), label: "Customers", icon: FiUser },
    { to: sa("attendance"), label: "Salary", icon: FiDollarSign },
    { to: sa("expensemanagement"), label: "Expenses", icon: FiFileText },
    { to: sa("teams"), label: "Teams", icon: FiUsers },
    { to: sa("notifications"), label: "Notifications", icon: FiBell, badge: true },
    { to: sa("leads"), label: "Leads", icon: FiTarget },
    { to: sa("messenger"), label: "Messenger", icon: FiMessageSquare },
    { to: sa("tasks"), label: "Tasks", icon: FiCheckSquare },
    { to: sa("operationshub"), label: "Knowledge Hub", icon: FiBookOpen },
    { to: sa("campaigns"), label: "Campaigns", icon: FiVolume2 },
    { to: sa("reports"), label: "Reports", icon: FiBarChart2 },
    { to: sa("analytics"), label: "Analytics", icon: FiTrendingUp },
    { to: sa("settings"), label: "Settings", icon: FiSettings },
  ],
};

const PhoneMore = () => {
  const name = localStorage.getItem("name") || "";
  const role = localStorage.getItem("role") === "superadmin" ? "superadmin" : "admin";
  const { unreadCount } = useNotifications();

  return (
    <div className="-m-3 min-h-full bg-navy-50 md:rounded-2xl p-4 pb-6 sm:-m-5 md:m-0 md:max-w-2xl">
      <header className="mb-4 flex items-center gap-3">
        <MyAvatar name={name} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold text-slate-900">{name}</h1>
          <p className="text-sm text-slate-600">{role === "superadmin" ? "Superadmin" : "Admin"}</p>
        </div>
        <Link to="/dashboard/my-profile" className="inline-flex min-h-[44px] items-center rounded-full border border-slate-300 px-4 text-sm font-semibold text-navy-700">Profile</Link>
      </header>

      <nav aria-label="All pages" className="grid grid-cols-3 gap-2">
        {ITEMS[role].map(({ to, label, icon: Icon, badge }) => {
          const count = badge ? unreadCount : 0;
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

      <p className="mt-5 px-1 text-sm text-slate-600">Some pages are built for a computer and are easier to use there.</p>
    </div>
  );
};

export default PhoneMore;
