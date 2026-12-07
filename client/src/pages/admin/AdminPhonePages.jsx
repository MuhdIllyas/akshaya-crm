import React from "react";
import { useSearchParams } from "react-router-dom";
import ServiceLogs from "./ServiceLogs";
import AdminReports from "../reports/AdminReports";
import SupervisorEntries from "../supervisor/SupervisorEntries";
import SupervisorMobileAccounts from "../supervisor/SupervisorMobileAccounts";
import { useIsPhone } from "@/utils/phoneDash";

/* The admin's Entries and Accounting on a phone. Below 768 px an admin gets the same
   phone screens the supervisor has (both are about one centre, and the server keeps an
   admin to their own centre). ?full=1 asks for the computer page. Superadmins always get
   the computer pages: theirs cover every centre. */

const usePhoneScreen = () => {
  const isPhone = useIsPhone();
  const [params] = useSearchParams();
  const admin = localStorage.getItem("role") === "admin";
  return { phone: isPhone && admin && params.get("full") !== "1", params };
};

/* /dashboard/admin/servicelogs */
export const AdminEntriesPage = () => {
  const { phone } = usePhoneScreen();
  return phone ? <SupervisorEntries /> : <ServiceLogs />;
};

/* /dashboard/admin/reports: only the Accounting tab has a phone screen */
export const AdminReportsPage = () => {
  const { phone, params } = usePhoneScreen();
  return phone && params.get("tab") === "accounting" ? <SupervisorMobileAccounts /> : <AdminReports />;
};
