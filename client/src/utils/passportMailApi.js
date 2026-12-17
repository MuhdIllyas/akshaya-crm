import axios from "axios";

// /api/passport-mail, with the words and colours its screens share.
export const passportMail = axios.create({ baseURL: `${import.meta.env.VITE_API_URL}/api/passport-mail` });
passportMail.interceptors.request.use((config) => {
  const token = localStorage.getItem("token")?.trim();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

export const mailError = (e, fallback) => e?.response?.data?.error || fallback;
export const PASSPORT_EMAILS_PATH = "/dashboard/staff/track_service/passport-emails";

export const KINDS = {
  ack: { short: "Slip", tone: "bg-sky-100 text-sky-900" },
  police: { short: "Police", tone: "bg-violet-100 text-violet-900" },
  granted: { short: "Granted", tone: "bg-teal-100 text-teal-900" },
  printed: { short: "Printed", tone: "bg-teal-100 text-teal-900" },
  dispatch: { short: "Dispatched", tone: "bg-emerald-100 text-emerald-900" },
  other: { short: "Other", tone: "bg-slate-200 text-slate-800" },
};

// "2026-12-02" is a calendar day; anything longer is a moment, shown in India time
export const mailDay = (v, year = false) => {
  if (!v) return "";
  const d = new Date(String(v).length === 10 ? `${v}T12:00:00+05:30` : v);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-IN", {
    day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "Asia/Kolkata",
  });
};

/** "Fresh passport · visited 2 Dec · Malappuram II" */
export const personLine = (p) => [
  p.serviceType,
  p.visitDate ? `visited ${mailDay(p.visitDate)}` : `email of ${mailDay(p.emails[0]?.receivedAt)}`,
  p.psk,
].filter(Boolean).join(" · ");
