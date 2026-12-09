import React from "react";
import { useSearchParams } from "react-router-dom";
import AdminDashboard from "../AdminDashboard";
import AdminMobileHome from "./AdminMobileHome";
import { useIsPhone } from "@/utils/phoneDash";

/* /dashboard/admin: the phone home below 768 px, the desktop dashboard otherwise.
   ?full=1 asks for the desktop dashboard on a phone. */
const AdminHome = () => {
  const isPhone = useIsPhone();
  const [params] = useSearchParams();
  return isPhone && !params.get("full") ? <AdminMobileHome /> : <AdminDashboard />;
};

export default AdminHome;
