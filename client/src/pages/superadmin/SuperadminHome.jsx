import React from "react";
import { useSearchParams } from "react-router-dom";
import SuperadminDashboard from "../SuperadminDashboard";
import SuperadminMobileHome from "./SuperadminMobileHome";
import { useIsPhone } from "@/utils/phoneDash";

/* /dashboard/superadmin: the phone home below 768 px, the desktop dashboard otherwise.
   ?full=1 asks for the desktop dashboard on a phone. */
const SuperadminHome = () => {
  const isPhone = useIsPhone();
  const [params] = useSearchParams();
  return isPhone && !params.get("full") ? <SuperadminMobileHome /> : <SuperadminDashboard />;
};

export default SuperadminHome;
