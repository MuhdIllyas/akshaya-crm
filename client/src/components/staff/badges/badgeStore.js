// Badges for weekly / monthly reports (server: routes/staffBadges.js).
// Cached once per sign-in: the badge list and the latest crowns of every staff
// member, which <StaffName> shows beside names.
import { useEffect, useState } from "react";

const API = import.meta.env.VITE_API_URL;
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` });
const getJson = (path) => fetch(`${API}${path}`, { headers: auth() }).then((r) => (r.ok ? r.json() : Promise.reject(r)));

let token = null;
let catalogue = null;
let names = null;
const resetIfNewUser = () => {
  const t = localStorage.getItem("token");
  if (t !== token) { token = t; catalogue = null; names = null; reports.clear(); }
};

/** Map(key → { key, name, kind, category, rule, types }) */
export const loadBadgeCatalogue = () => {
  resetIfNewUser();
  if (!catalogue) {
    catalogue = getJson("/api/staffbadges/catalogue")
      .then((j) => new Map((j.badges || []).map((b) => [b.key, b])))
      .catch(() => { catalogue = null; return new Map(); });
  }
  return catalogue;
};

/** { week, month, staff: { [id]: [{ key, periodType, periodStart, detail }] } } — crowns only. */
export const loadNameBadges = () => {
  resetIfNewUser();
  if (!names) {
    names = getJson("/api/staffbadges/names").catch(() => { names = null; return { staff: {} }; });
  }
  return names;
};

export const useBadgeCatalogue = () => {
  const [map, setMap] = useState(null);
  useEffect(() => {
    let alive = true;
    loadBadgeCatalogue().then((m) => alive && setMap(m));
    return () => { alive = false; };
  }, []);
  return map;
};

/** The latest weekly / monthly crowns of one staff member (monthly first). */
export const useNameBadges = (staffId) => {
  const [list, setList] = useState([]);
  useEffect(() => {
    if (staffId == null || staffId === "") return undefined;
    let alive = true;
    Promise.all([loadNameBadges(), loadBadgeCatalogue()]).then(([n, cat]) => {
      if (!alive) return;
      setList((n.staff?.[staffId] || []).map((b) => ({ ...b, kind: "crown", name: cat.get(b.key)?.name || b.key })));
    });
    return () => { alive = false; };
  }, [staffId]);
  return list;
};

export const fetchStaffBadges = (staffId) => getJson(`/api/staffbadges/staff/${staffId}`);
export const fetchBadgeCollection = (staffId) =>
  getJson(`/api/staffbadges/collection${staffId ? `?staffId=${staffId}` : ""}`);
// Reports of finished periods don't change, so the dashboard banner and its
// section share one request (kept for 5 minutes).
const reports = new Map();
export const fetchStaffReport = ({ type, start, staffId } = {}) => {
  resetIfNewUser();
  const q = new URLSearchParams({ type: type || "week" });
  if (start) q.set("start", start);
  if (staffId) q.set("staffId", staffId);
  const key = `${token}|${q}`;
  const hit = reports.get(key);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.promise;
  const promise = getJson(`/api/staffbadges/report?${q}`).catch((e) => { reports.delete(key); throw e; });
  reports.set(key, { at: Date.now(), promise });
  return promise;
};

/* ---------------- dates ---------------- */
const fmt = (ymd, opts) => new Date(`${ymd}T00:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", ...opts });
/** "24 – 30 Nov" / "November 2026" */
export const periodLabel = (period) => {
  if (!period) return "";
  if (period.type === "month") return fmt(period.start, { month: "long", year: "numeric" });
  const sameMonth = period.start.slice(0, 7) === period.end.slice(0, 7);
  return `${fmt(period.start, sameMonth ? { day: "numeric" } : { day: "numeric", month: "short" })} – ${fmt(period.end, { day: "numeric", month: "short" })}`;
};
/** "week of 24 Nov" / "November" */
export const periodShort = (periodType, periodStart) =>
  periodType === "month" ? fmt(periodStart, { month: "long" }) : `week of ${fmt(periodStart, { day: "numeric", month: "short" })}`;
