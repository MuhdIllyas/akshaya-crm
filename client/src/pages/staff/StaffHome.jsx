import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FiFlag } from "react-icons/fi";
import { getMyFlags } from "/src/services/entryFlags";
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

/* Above the desktop dashboard: entries the supervisor sent back to me */
const FlaggedBanner = () => {
  const [flags, setFlags] = useState([]);
  useEffect(() => { getMyFlags().then(setFlags).catch(() => {}); }, []);
  if (flags.length === 0) return null;
  return (
    <section aria-label="Entries sent back to you" className="mb-4 space-y-2">
      {flags.map((f) => (
        <Link key={f.id} to={`/dashboard/staff/flagged/${f.id}`} className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-950 hover:bg-red-100">
          <FiFlag className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-sm">
            <span className="font-semibold">Entry #{f.entry_id} sent back{f.customer_name ? ` · ${f.customer_name}` : ""}.</span> {f.reason}
          </span>
          <span className="shrink-0 text-sm font-semibold underline">Fix it</span>
        </Link>
      ))}
    </section>
  );
};

const StaffHome = () => {
  const isPhone = useIsPhone();
  const [params] = useSearchParams();
  return isPhone && !params.get("full") ? <StaffMobileHome /> : <><FlaggedBanner /><StaffDashboard /></>;
};

export default StaffHome;
