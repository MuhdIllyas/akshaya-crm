import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import ServiceLogs from "./ServiceLogs";
import AdminReports from "../reports/AdminReports";
import SupervisorEntries from "../supervisor/SupervisorEntries";
import SupervisorMobileAccounts from "../supervisor/SupervisorMobileAccounts";
import SuperAdminReports from "../reports/SuperAdminReports";
import {
  ReportsMenu, StaffPerformancePhone, WalletsPhone, TransactionsPhone, PendingPaymentsPhone,
  AllCentresReports, Head,
} from "./AdminMobileReports";
import { ReportScope } from "./reportScope";
import { getJson, useIsPhone } from "@/utils/phoneDash";

/* The admin's Entries and Accounting on a phone. Below 768 px an admin gets the same
   phone screens the supervisor has (both are about one centre, and the server keeps an
   admin to their own centre). ?full=1 asks for the computer page. Superadmin Entries stay
   the computer page; superadmin Reports have phone screens of their own (below). */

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

/* /dashboard/admin/reports: on a phone a menu, then one screen per tab (?tab=).
   The key makes the computer page start again when the tab in the address changes. */
const PHONE_REPORTS = {
  accounting: SupervisorMobileAccounts,
  staff: StaffPerformancePhone,
  wallets: WalletsPhone,
  transactions: TransactionsPhone,
  pendingPayments: PendingPaymentsPhone,
};
export const AdminReportsPage = () => {
  const { phone, params } = usePhoneScreen();
  if (!phone) return <AdminReports />;
  const Screen = PHONE_REPORTS[params.get("tab")] || ReportsMenu;
  return <Screen />;
};

/* /dashboard/superadmin/reports: on a phone first every centre (AllCentresReports), then
   ?centre= one centre's menu and ?tab= its screens, the admin's screens pointed at that
   centre. The superadmin only looks: no closing the day, no collecting. ?full=1, or a
   computer, gives the computer page, which opens on the same centre and tab. */
const SUPERADMIN_REPORTS = "/dashboard/superadmin/reports";
const LAST_CENTRE_KEY = "superadmin_reports_centre"; // shared with pages/reports/SuperAdminReports.jsx
const SUPERADMIN_PHONE = {
  staff: StaffPerformancePhone,
  wallets: WalletsPhone,
  transactions: TransactionsPhone,
  pendingPayments: PendingPaymentsPhone,
};

export const SuperadminReportsPage = () => {
  const isPhone = useIsPhone();
  const [params] = useSearchParams();
  const phone = isPhone && params.get("full") !== "1";
  const centreId = params.get("centre");
  const tab = params.get("tab");
  const [centres, setCentres] = useState([]);

  useEffect(() => {
    if (!phone) return;
    getJson("/api/wallet/centres").then((d) => setCentres(Array.isArray(d) ? d : [])).catch(() => {});
  }, [phone]);
  // The computer page opens on the centre last looked at here
  useEffect(() => { if (centreId) localStorage.setItem(LAST_CENTRE_KEY, centreId); }, [centreId]);

  const scope = useMemo(() => ({ base: SUPERADMIN_REPORTS, centreId, centres }), [centreId, centres]);
  if (!phone) return <SuperAdminReports />;

  let screen;
  if (!centreId) screen = <AllCentresReports />;
  else if (tab === "accounting") {
    const here = `${SUPERADMIN_REPORTS}?centre=${centreId}`;
    screen = (
      <SupervisorMobileAccounts key={centreId} centreId={centreId} head={<Head title="Accounts" />}
        paths={{ lookOnly: true, full: `${here}&tab=accounting&full=1`, pending: `${here}&tab=pendingPayments`, expenses: "/dashboard/superadmin/expensemanagement" }} />
    );
  } else {
    const Screen = SUPERADMIN_PHONE[tab] || ReportsMenu;
    screen = <Screen key={`${centreId}-${tab}`} />;
  }
  return <ReportScope.Provider value={scope}>{screen}</ReportScope.Provider>;
};
