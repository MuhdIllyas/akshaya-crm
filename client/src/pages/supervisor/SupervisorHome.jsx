import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import SupervisorDashboard from "../SupervisorDashboard";
import SupervisorMobileHome from "./SupervisorMobileHome";

/* /dashboard/supervisor: the phone home below 768 px, the desktop dashboard otherwise.
   ?full=1 asks for the desktop dashboard on a phone. */

const PHONE = "(max-width: 767px)";

const SupervisorHome = () => {
  const [isPhone, setIsPhone] = useState(() => !!window.matchMedia && window.matchMedia(PHONE).matches);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia(PHONE);
    const onChange = (e) => setIsPhone(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const [params] = useSearchParams();
  return isPhone && !params.get("full") ? <SupervisorMobileHome /> : <SupervisorDashboard />;
};

export default SupervisorHome;
