import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import StaffDashboard from "../StaffDashboard";
import StaffMobileHome from "./StaffMobileHome";

/* /dashboard/staff: the phone home below 768 px, the desktop dashboard otherwise.
   ?full=1 asks for the desktop dashboard on a phone (tokens, online queue). */

const PHONE = "(max-width: 767px)";

const useIsPhone = () => {
  const [isPhone, setIsPhone] = useState(() => !!window.matchMedia && window.matchMedia(PHONE).matches);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia(PHONE);
    const onChange = (e) => setIsPhone(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isPhone;
};

const StaffHome = () => {
  const isPhone = useIsPhone();
  const [params] = useSearchParams();
  return isPhone && !params.get("full") ? <StaffMobileHome /> : <StaffDashboard />;
};

export default StaffHome;
