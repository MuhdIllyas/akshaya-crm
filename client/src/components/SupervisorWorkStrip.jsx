import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FiArrowRight, FiShield } from "react-icons/fi";
import { fetchCloseTime, isEvening, to12h } from "../utils/supervisorHome";

/* Shown inside the welcome banner of a supervisor's My Work page: a way back
   to the centre accounts dashboard, and a nudge once the evening close starts. */
const SupervisorWorkStrip = () => {
  const [closeTime, setCloseTime] = useState(null);
  const [now, setNow] = useState(new Date());

  // the centre's wallets below zero (refreshed with the clock)
  const [negative, setNegative] = useState([]);
  useEffect(() => {
    const load = () =>
      fetch(`${import.meta.env.VITE_API_URL}/api/wallet/my-centre-wallets`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } })
        .then((r) => (r.ok ? r.json() : []))
        .then((rows) => setNegative((Array.isArray(rows) ? rows : []).filter((w) => Number(w.balance) < 0)))
        .catch(() => {});
    load();
    const t = setInterval(load, 5 * 60000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    fetchCloseTime().then(setCloseTime);
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  const evening = closeTime && isEvening(closeTime, now);
  const money = (n) => `−₹${Math.abs(Number(n) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

  return (
    <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl bg-white/10 p-3 ring-1 ring-white/20">
      {negative.length > 0 && (
        <Link to="/dashboard/supervisor/accounts" role="alert"
          className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-900 ring-1 ring-rose-200 hover:bg-rose-100">
          Below zero: {negative.map((w) => `${w.name} ${money(w.balance)}`).join(" · ")}. Record the transfer or the missing credit.
        </Link>
      )}
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold tracking-wide text-amber-900 ring-1 ring-amber-200">
        <FiShield className="h-3.5 w-3.5" aria-hidden="true" /> SUPERVISOR
      </span>
      <span className="text-sm text-white/90">
        {!closeTime
          ? "Centre accounts"
          : evening
            ? "It's evening close time: the centre accounts are waiting."
            : `Your work first. Evening close from ${to12h(closeTime)}.`}
      </span>
      <Link
        to="/dashboard/supervisor"
        className={`ml-auto inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-sm font-semibold ${
          evening ? "bg-white text-navy-700 hover:bg-slate-100" : "bg-white/15 text-white hover:bg-white/25"
        }`}
      >
        Centre accounts <FiArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </div>
  );
};

export default SupervisorWorkStrip;
