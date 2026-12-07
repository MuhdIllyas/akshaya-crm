import React from "react";
import { useSearchParams } from "react-router-dom";
import AllEntries from "../AllEntries";
import StaffMobileEntries from "./StaffMobileEntries";
import { useIsPhone } from "@/utils/phoneDash";

/* /dashboard/staff/all-entries: the phone list below 768 px, the full Entries page
   otherwise. ?full=1 asks for the full page on a phone (edit, export). */
const StaffEntries = () => {
  const isPhone = useIsPhone();
  const [params] = useSearchParams();
  return isPhone && params.get("full") !== "1" ? <StaffMobileEntries /> : <AllEntries />;
};

export default StaffEntries;
