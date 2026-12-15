import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { passportMail, PASSPORT_EMAILS_PATH } from "@/utils/passportMailApi";

/**
 * Applications | Passport emails, above Service Tracking. Shown only when a passport Gmail is
 * connected for this person's centre. toLink: the number the page itself already knows.
 */
export default function TrackingTabs({ active, toLink, className = "" }) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    let alive = true;
    passportMail.get("/summary").then((r) => alive && setInfo(r.data)).catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!info?.connected && active !== "emails") return null;

  const n = toLink ?? info?.toLink ?? 0;
  const tab = (on) => `inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-4 text-sm font-semibold ${
    on ? "border-navy-700 bg-navy-700 text-white" : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"}`;
  return (
    <nav aria-label="Service Tracking" className={`flex flex-wrap gap-2 ${className}`}>
      <Link to="/dashboard/staff/track_service" aria-current={active === "applications" ? "page" : undefined} className={tab(active === "applications")}>
        Applications
      </Link>
      <Link to={PASSPORT_EMAILS_PATH} aria-current={active === "emails" ? "page" : undefined} className={tab(active === "emails")}>
        Passport emails
        {n > 0 && <span className={`rounded-full px-1.5 text-xs font-bold ${active === "emails" ? "bg-white text-navy-800" : "bg-navy-100 text-navy-900"}`}>{n}</span>}
      </Link>
    </nav>
  );
}
