import { createContext } from "react";

/* Which centre the phone report screens show (pages/admin/AdminMobileReports.jsx).
   An admin: their own centre (centreId null). A superadmin: the ?centre= they picked,
   with every centre in `centres` for the picker. */
export const ReportScope = createContext({ base: "/dashboard/admin/reports", centreId: null, centres: [] });
