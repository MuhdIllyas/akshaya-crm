import React from "react";
import { useSearchParams } from "react-router-dom";
import StaffAttendance from "./StaffAttendance";
import StaffMobileAttendance from "./StaffMobileAttendance";
import { useIsPhone } from "@/utils/phoneDash";

/* /dashboard/staff/attendance: the phone screen below 768 px, the full page otherwise.
   ?full=1 asks for the full page on a phone (calendar, goal planner, charts). */
const StaffAttendancePage = () => {
  const isPhone = useIsPhone();
  const [params] = useSearchParams();
  return isPhone && params.get("full") !== "1" ? <StaffMobileAttendance /> : <StaffAttendance />;
};

export default StaffAttendancePage;
