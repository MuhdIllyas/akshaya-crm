import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { passportMail, PASSPORT_EMAILS_PATH } from "@/utils/passportMailApi";
import { useIsPhone } from "@/utils/phoneDash";

const MY_CHECKS_PATH = "/dashboard/staff/track_service/my-checks";

/**
 * Applications | My checks | Passport emails, above Service Tracking. My checks is for people with
 * their own applications (staff, supervisors), on a computer: on a phone it is under More. Passport
 * emails shows only when a passport Gmail is connected for this person's centre.
 * toLink, waiting: the numbers the page itself already knows.
 */
export default function TrackingTabs({ active, toLink, waiting, className = "" }) {
  const [info, setInfo] = useState(null);
  const [due, setDue] = useState(0);
  const isPhone = useIsPhone();
  const checks = !isPhone && ["staff", "supervisor"].includes(localStorage.getItem("role"));
  useEffect(() => {
    if (!checks || active === "checks") return undefined; // that page counts them itself
    let alive = true;
    axios.get(`${import.meta.env.VITE_API_URL}/api/portal-agents/my-summary`, {
      headers: { Authorization: `Bearer ${localStorage.getItem("token")?.trim()}` },
    }).then((r) => alive && setDue(Object.values(r.data.counts).reduce((a, b) => a + b, 0))).catch(() => {});
    return () => { alive = false; };
  }, [checks, active]);
  useEffect(() => {
    let alive = true;
    passportMail.get("/summary").then((r) => alive && setInfo(r.data)).catch(() => {});
    return () => { alive = false; };
  }, []);
  const emails = info?.connected || active === "emails";
  if (!emails && !checks) return null;

  const n = toLink ?? info?.toLink ?? 0;
  const mine = waiting ?? due;
  const count = (on) => `rounded-full px-1.5 text-xs font-bold ${on ? "bg-white text-navy-800" : "bg-navy-100 text-navy-900"}`;
  const tab = (on) => `inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-4 text-sm font-semibold ${
    on ? "border-navy-700 bg-navy-700 text-white" : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"}`;
  return (
    <nav aria-label="Service Tracking" className={`flex flex-wrap gap-2 ${className}`}>
      <Link to="/dashboard/staff/track_service" aria-current={active === "applications" ? "page" : undefined} className={tab(active === "applications")}>
        Applications
      </Link>
      {checks && (
        <Link to={MY_CHECKS_PATH} aria-current={active === "checks" ? "page" : undefined} className={tab(active === "checks")}>
          My checks
          {mine > 0 && <span className={count(active === "checks")}>{mine}</span>}
        </Link>
      )}
      {emails && (
        <Link to={PASSPORT_EMAILS_PATH} aria-current={active === "emails" ? "page" : undefined} className={tab(active === "emails")}>
          Passport emails
          {n > 0 && <span className={count(active === "emails")}>{n}</span>}
        </Link>
      )}
    </nav>
  );
}
