import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "react-toastify";
import {
  FiLogIn, FiLogOut, FiCoffee, FiMapPin, FiRefreshCw, FiChevronLeft, FiChevronRight, FiDownload, FiPlus, FiClock,
} from "react-icons/fi";
import {
  getStaffList, getAllAttendance, getSalaryData, getLeaves, submitLeave, postAttendance, postBreak, getAttendanceLocation,
} from "/src/services/salaryService";
import { getBestPosition, distanceMetres, passesRule, markLocationAllowed } from "/src/utils/attendanceLocation";
import useWarmLocation from "/src/hooks/useWarmLocation";
import { buildPayslip, targetHours } from "/src/utils/payslipPdf";
import { LoadError, SectionTitle, Figure } from "@/components/phone/PhoneParts";
import AttendancePhoneCard from "@/components/phone/AttendancePhoneCard";
import { rupees, plural } from "@/utils/phoneDash";

/* /dashboard/staff/attendance on a phone: punch in and out (with the centre's GPS rule),
   breaks, the month's days, leave applications and payslips. It uses the same API calls
   as the computer page (StaffAttendance.jsx), which stays behind ?full=1 for the
   calendar, the goal planner and the charts. */

const IST = "Asia/Kolkata";
const ymd = (v) => {
  if (!v) return "";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-CA", { timeZone: IST });
};
const todayYmd = () => ymd(new Date());
const nowHM = () => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: IST });
const utc = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d || 1)); };
const dayText = (v, opts = { weekday: "short", day: "numeric", month: "short" }) => {
  const s = ymd(v);
  return s ? utc(s).toLocaleDateString("en-IN", { ...opts, timeZone: "UTC" }) : "";
};
const monthText = (m) => utc(`${m}-01`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const addMonths = (m, n) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const hm = (t) => (t ? String(t).slice(0, 5) : "");
const toMinutes = (t) => { const [h, m] = String(t || "").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const hoursText = (h) => { const mins = Math.round((Number(h) || 0) * 60); return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`; };
const toList = (res) => (Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : []);
const words = (s) => (s ? String(s).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : "");
const isLeave = (s) => typeof s === "string" && s.includes("leave");
const errText = (err, fallback) => err?.response?.data?.error || err?.message || fallback;

const TABS = [["today", "Today"], ["month", "Month"], ["leave", "Leave"], ["payslips", "Payslips"]];
const LEAVE_TYPES = [
  ["casual_leave", "Casual leave"], ["sick_leave", "Sick leave"], ["earned_leave", "Earned leave"],
  ["maternity_leave", "Maternity leave"], ["paternity_leave", "Paternity leave"], ["emergency_leave", "Emergency leave"],
];
const NEW_LEAVE = { type: "casual_leave", leave_duration: "full", leave_time: "", from_date: "", to_date: "", reason: "" };

const TONE = {
  good: "bg-emerald-100 text-emerald-900",
  warn: "bg-amber-100 text-amber-950",
  bad: "bg-red-100 text-red-900",
  plain: "bg-slate-200 text-slate-800",
};
const Pill = ({ tone = "plain", children }) => (
  <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[13px] font-semibold ${TONE[tone]}`}>{children}</span>
);
const dayStatus = (s) => {
  if (s === "present") return ["good", "Present"];
  if (s === "absent" || !s) return ["bad", "Absent"];
  if (isLeave(s)) return ["warn", words(s)];
  return ["plain", words(s)];
};
const leaveStatus = (s) => (s === "approved" ? ["good", "Approved"] : s === "rejected" ? ["bad", "Rejected"] : ["warn", "Waiting"]);

const input = "min-h-[48px] w-full rounded-lg border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30";
const bigBtn = "inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full text-base font-semibold disabled:opacity-60";
const softBtn = "inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full border border-navy-600 text-sm font-semibold text-navy-800 disabled:opacity-60";
const label = "mb-1 block text-sm font-semibold text-slate-800";

const StaffMobileAttendance = () => {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([id]) => id === params.get("tab")) ? params.get("tab") : "today";
  const setTab = (id) => setParams({ tab: id }, { replace: true });

  const today = todayYmd();
  const curMonth = today.slice(0, 7);
  const [month, setMonth] = useState(curMonth); // for the Month and Leave tabs

  const [monthData, setMonthData] = useState({}); // "YYYY-MM" -> attendance rows
  const [loadFailed, setLoadFailed] = useState(false);
  const [staff, setStaff] = useState(null);
  const [salaries, setSalaries] = useState(null); // null while loading
  const [leaves, setLeaves] = useState(null);
  const [rule, setRule] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [action, setAction] = useState(null); // in | out | break | leave
  const [breakFrom, setBreakFrom] = useState("");
  const [breakTo, setBreakTo] = useState("");
  const [leave, setLeave] = useState(NEW_LEAVE);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(null);
  const [where, setWhere] = useState({ status: "idle" }); // idle | locating | ready | error
  const locateRun = useRef(0);
  const monthReq = useRef({});
  const leaveReq = useRef(0);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const loadMonth = async (m) => {
    const id = (monthReq.current[m] || 0) + 1;
    monthReq.current[m] = id;
    try {
      const rows = toList(await getAllAttendance(m));
      if (monthReq.current[m] !== id) return;
      setMonthData((p) => ({ ...p, [m]: rows }));
      setLoadFailed(false);
    } catch {
      if (monthReq.current[m] === id) setLoadFailed(true);
    }
  };
  useEffect(() => { loadMonth(month); }, [month]); // starts on this month, so today's rows come with it

  useEffect(() => {
    getStaffList().then((r) => setStaff(toList(r)[0] || null)).catch(() => setStaff(null));
    getSalaryData().then((r) => setSalaries(toList(r))).catch(() => setSalaries([]));
    getAttendanceLocation().then(setRule).catch(() => setRule(null));
  }, []);

  useEffect(() => {
    if (tab !== "leave") return;
    const id = ++leaveReq.current;
    setLeaves(null);
    getLeaves(month)
      .then((r) => { if (id === leaveReq.current) setLeaves(toList(r)); })
      .catch(() => { if (id === leaveReq.current) setLeaves([]); });
  }, [tab, month]);

  // ---- today ----
  const todays = useMemo(
    () => (monthData[curMonth] || []).filter((a) => ymd(a.date) === today).sort((a, b) => toMinutes(a.punch_in) - toMinutes(b.punch_in)),
    [monthData, curMonth, today]
  );
  const open = todays.find((r) => r.punch_in && !r.punch_out);
  const lastOut = todays.filter((r) => r.punch_out).sort((a, b) => toMinutes(a.punch_out) - toMinutes(b.punch_out)).pop();
  const openMinutes = open ? Math.max(0, Math.floor((nowMs - new Date(`${today}T${hm(open.punch_in)}:00+05:30`).getTime()) / 60000)) : 0;
  const doneHours = todays.reduce((s, r) => s + (Number(r.hours) || 0), 0);
  const shift = staff?.schedules?.[0];

  // ---- GPS rule ----
  const gps = !!rule?.required;
  const withDistance = (r) => ({ ...r, distance: distanceMetres(r.lat, r.lng, rule.lat, rule.lng) });
  const locate = async () => {
    const run = ++locateRun.current;
    setWhere({ status: "locating" });
    try {
      const r = await getBestPosition({
        enough: (p) => passesRule(p, rule), // plainly inside: a sharper reading changes nothing
        onProgress: (p) => run === locateRun.current && setWhere({ status: "locating", reading: withDistance(p) }),
      });
      markLocationAllowed();
      if (run === locateRun.current) setWhere({ status: "ready", reading: withDistance(r) });
    } catch (err) {
      if (run === locateRun.current) setWhere({ status: "error", message: err.message });
    }
  };
  const punching = action === "in" || action === "out";
  useWarmLocation(tab === "today");
  useEffect(() => {
    if (punching && gps) locate();
    else { locateRun.current += 1; setWhere({ status: "idle" }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [punching, gps]);
  const reading = where.reading;
  const tooVague = !!reading && reading.accuracy > (rule?.max_accuracy_m ?? 20);
  const tooFar = !!reading && !tooVague && reading.distance > (rule?.radius_m ?? 10);
  const inside = where.status === "ready" && !tooVague && !tooFar;

  // a message about the form goes away once the form is changed
  useEffect(() => { setFormError(""); }, [leave, breakFrom, breakTo]);

  const start = (a) => { setFormError(""); setBreakFrom(""); setBreakTo(""); setAction(a); };
  const cancel = () => { if (!saving) { setAction(null); setFormError(""); } };

  // "13:00-14:00", "" when left empty, or null (with the reason shown) when it is wrong
  const breakValue = (needed) => {
    if (!breakFrom && !breakTo) {
      if (needed) setFormError("Enter when the break started and ended.");
      return needed ? null : "";
    }
    if (!breakFrom || !breakTo) { setFormError("Enter both the start and the end of the break."); return null; }
    if (toMinutes(breakFrom) >= toMinutes(breakTo)) { setFormError("The break must end after it starts."); return null; }
    return `${breakFrom}-${breakTo}`;
  };

  const savePunch = async () => {
    if (saving) return;
    setFormError("");
    const breaks = action === "out" ? breakValue(false) : "";
    if (breaks === null) return;
    setSaving(true);
    try {
      const location = gps && reading ? { lat: reading.lat, lng: reading.lng, accuracy: reading.accuracy, taken_at: reading.taken_at } : undefined;
      const row = await postAttendance({ punch_type: action, time: nowHM(), date: today, breaks, location });
      setMonthData((p) => {
        const list = p[curMonth] || [];
        const known = row?.id !== undefined && list.some((r) => r.id === row.id);
        return { ...p, [curMonth]: known ? list.map((r) => (r.id === row.id ? row : r)) : [row, ...list] };
      });
      toast.success(action === "in" ? "Punched in" : "Punched out");
      setAction(null);
    } catch (err) {
      setFormError(errText(err, "Couldn't record the punch."));
    } finally {
      setSaving(false);
    }
  };

  const saveBreak = async () => {
    if (saving || !open) return;
    setFormError("");
    const value = breakValue(true);
    if (value === null) return;
    setSaving(true);
    try {
      const row = await postBreak({ attendance_id: open.id || `${open.staff_id}-${open.date}`, break_time: value });
      setMonthData((p) => ({ ...p, [curMonth]: (p[curMonth] || []).map((r) => (r.id === row.id ? row : r)) }));
      toast.success("Break added");
      setAction(null);
    } catch (err) {
      setFormError(errText(err, "Couldn't add the break."));
    } finally {
      setSaving(false);
    }
  };

  const saveLeave = async () => {
    if (saving) return;
    if (!leave.from_date || !leave.to_date) { setFormError("Choose the first and the last day of the leave."); return; }
    if (leave.to_date < leave.from_date) { setFormError("The last day can't be before the first day."); return; }
    if (leave.leave_duration === "half" && !leave.leave_time) { setFormError("Choose morning or afternoon for a half day."); return; }
    if (!leave.reason.trim()) { setFormError("Write the reason for the leave."); return; }
    setFormError("");
    setSaving(true);
    try {
      const saved = await submitLeave({ ...leave, reason: leave.reason.trim() });
      const m = ymd(saved.from_date).slice(0, 7) || month;
      if (m === month) setLeaves((p) => [saved, ...(p || [])]);
      else setMonth(m);
      toast.success("Leave application sent");
      setLeave(NEW_LEAVE);
      setAction(null);
    } catch (err) {
      setFormError(errText(err, "Couldn't send the leave application."));
    } finally {
      setSaving(false);
    }
  };

  const download = async (s) => {
    setDownloading(s.id ?? s.month);
    try {
      // Inside the app, the app itself says where the file went and opens it.
      if ((await buildPayslip(s)) !== "app") toast.success("Payslip downloaded. Look in your Downloads.");
    } catch {
      toast.error("Couldn't make the payslip.");
    } finally {
      setDownloading(null);
    }
  };

  // ---- pieces ----
  const errorBox = formError && <p role="alert" className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-900">{formError}</p>;

  const breakFields = (legend) => (
    <fieldset className="mt-3">
      <legend className={label}>{legend}</legend>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor="ma-bf" className="mb-1 block text-sm text-slate-700">From</label>
          <input id="ma-bf" type="time" value={breakFrom} onChange={(e) => setBreakFrom(e.target.value)} className={input} />
        </div>
        <div>
          <label htmlFor="ma-bt" className="mb-1 block text-sm text-slate-700">To</label>
          <input id="ma-bt" type="time" value={breakTo} onChange={(e) => setBreakTo(e.target.value)} className={input} />
        </div>
      </div>
    </fieldset>
  );

  const gpsBox = gps && (
    <div role="status" className={`mt-3 flex gap-2 rounded-lg px-3 py-2.5 text-sm ${inside ? "bg-emerald-100 text-emerald-900" : where.status === "locating" ? "bg-slate-100 text-slate-800" : "bg-amber-100 text-amber-950"}`}>
      {where.status === "locating"
        ? <FiRefreshCw className="mt-0.5 h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
        : <FiMapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
      <div className="min-w-0 flex-1">
        {where.status === "locating" && <p>Finding your location…{reading ? ` accurate to ±${Math.round(reading.accuracy)} m so far` : ""}</p>}
        {where.status === "error" && <p>{where.message}</p>}
        {inside && <p><b>You're inside the centre.</b> {Math.round(reading.distance)} m from the centre point, accurate to ±{Math.round(reading.accuracy)} m.</p>}
        {where.status === "ready" && tooVague && <p>Your phone's location is only accurate to ±{Math.round(reading.accuracy)} m. Move near a door or window and try again.</p>}
        {where.status === "ready" && tooFar && <p>You are about {Math.round(reading.distance)} m from the centre. Attendance can only be marked within {rule.radius_m} m.</p>}
        {(where.status === "error" || (where.status === "ready" && !inside)) && (
          <button type="button" onClick={locate} className="mt-1 min-h-[44px] font-semibold underline underline-offset-2">Try again</button>
        )}
      </div>
    </div>
  );

  const monthStepper = (
    <div className="mb-3 flex items-center justify-between rounded-full bg-white p-1 shadow-sm">
      <button type="button" onClick={() => setMonth(addMonths(month, -1))} disabled={month <= addMonths(curMonth, -12)} aria-label="Earlier month"
        className="grid h-11 w-11 place-items-center rounded-full text-slate-800 disabled:opacity-40"><FiChevronLeft className="h-5 w-5" aria-hidden="true" /></button>
      <p className="text-base font-semibold text-slate-900" aria-live="polite">{monthText(month)}</p>
      <button type="button" onClick={() => setMonth(addMonths(month, 1))} disabled={month >= addMonths(curMonth, 3)} aria-label="Later month"
        className="grid h-11 w-11 place-items-center rounded-full text-slate-800 disabled:opacity-40"><FiChevronRight className="h-5 w-5" aria-hidden="true" /></button>
    </div>
  );

  // ---- tabs ----
  const todayTab = () => {
    const title = open ? "Punched in" : lastOut ? "Punched out" : "Not punched in";
    const sub = open
      ? `Since ${hm(open.punch_in)} · ${Math.floor(openMinutes / 60)}h ${String(openMinutes % 60).padStart(2, "0")}m so far`
      : lastOut ? `Out at ${hm(lastOut.punch_out)} · ${hoursText(doneHours)} worked today` : "No punch recorded today";
    return (
      <>
        <div className="rounded-3xl bg-navy-100 p-5 text-navy-900">
          <p className="text-sm text-navy-800">{dayText(today, { weekday: "long", day: "numeric", month: "long" })}</p>
          <p className="mt-1 text-2xl font-semibold">{title}</p>
          <p className="mt-0.5 text-[15px] text-navy-800">{sub}</p>
          {shift && (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-navy-800">
              <FiClock className="h-4 w-4" aria-hidden="true" /> Your shift: {hm(shift.start_time)} to {hm(shift.end_time)}
            </p>
          )}

          {!action && (
            <>
              <button type="button" onClick={() => start(open ? "out" : "in")}
                className={`${bigBtn} mt-4 ${open ? "bg-red-700 text-white" : "bg-navy-700 text-white"}`}>
                {open ? <FiLogOut className="h-5 w-5" aria-hidden="true" /> : <FiLogIn className="h-5 w-5" aria-hidden="true" />}
                {open ? "Punch out" : "Punch in"}
              </button>
              {open && (
                <button type="button" onClick={() => start("break")} className={`${softBtn} mt-2`}>
                  <FiCoffee className="h-5 w-5" aria-hidden="true" /> Add a break
                </button>
              )}
            </>
          )}

          {punching && (
            <div className="mt-4 rounded-2xl bg-white p-4 text-slate-900">
              <p className="text-base font-semibold">{action === "in" ? "Punch in" : "Punch out"} at {nowHM()}</p>
              <p className="text-sm text-slate-700">The time is taken when you confirm.</p>
              {action === "out" && breakFields("Break you took (optional)")}
              {gpsBox}
              {errorBox}
              <button type="button" onClick={savePunch} disabled={saving || (gps && !inside)}
                className={`${bigBtn} mt-4 ${action === "out" ? "bg-red-700" : "bg-navy-700"} text-white`}>
                {saving ? "Saving…" : action === "in" ? "Confirm punch in" : "Confirm punch out"}
              </button>
              <button type="button" onClick={cancel} disabled={saving} className={`${softBtn} mt-2`}>Cancel</button>
            </div>
          )}

          {action === "break" && (
            <div className="mt-4 rounded-2xl bg-white p-4 text-slate-900">
              <p className="text-base font-semibold">Add a break</p>
              {breakFields("When was the break?")}
              {errorBox}
              <button type="button" onClick={saveBreak} disabled={saving} className={`${bigBtn} mt-4 bg-navy-700 text-white`}>{saving ? "Saving…" : "Save the break"}</button>
              <button type="button" onClick={cancel} disabled={saving} className={`${softBtn} mt-2`}>Cancel</button>
            </div>
          )}
        </div>

        {todays.length > 0 && (
          <>
            <SectionTitle>Today's record</SectionTitle>
            <ul className="divide-y divide-slate-200 rounded-2xl bg-white shadow-sm">
              {todays.map((r, i) => (
                <li key={r.id ?? i} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[15px] font-semibold text-slate-900">{hm(r.punch_in) || "—"} to {hm(r.punch_out) || "now"}</p>
                    <p className="text-[15px] font-semibold text-slate-900">{r.punch_out ? hoursText(r.hours) : "Working"}</p>
                  </div>
                  {r.breaks && <p className="mt-0.5 text-sm text-slate-700">Break: {String(r.breaks)}</p>}
                </li>
              ))}
            </ul>
          </>
        )}
      </>
    );
  };

  const monthTab = () => {
    const rows = monthData[month];
    const days = (pred) => new Set((rows || []).filter(pred).map((a) => ymd(a.date))).size;
    const hours = (rows || []).reduce((s, a) => s + (Number(a.hours) || 0), 0);
    const sorted = (rows || []).slice().sort((a, b) => ymd(b.date).localeCompare(ymd(a.date)) || toMinutes(b.punch_in) - toMinutes(a.punch_in));
    return (
      <>
        {monthStepper}
        {rows === undefined ? (
          <p role="status" className="px-1 py-6 text-center text-[15px] text-slate-700">Loading…</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-2">
              <Figure label="Days present" value={days((a) => a.status === "present")} />
              <Figure label="Hours worked" value={hoursText(hours)} />
              <Figure label="Leave days" value={days((a) => isLeave(a.status))} />
              <Figure label="Days absent" value={days((a) => a.status === "absent")} />
            </dl>
            <SectionTitle>Days</SectionTitle>
            {sorted.length === 0 ? (
              <p className="rounded-2xl bg-white px-4 py-6 text-center text-[15px] text-slate-700 shadow-sm">No attendance recorded in {monthText(month)}.</p>
            ) : (
              <ul className="divide-y divide-slate-200 rounded-2xl bg-white shadow-sm">
                {sorted.map((r, i) => {
                  const [tone, text] = dayStatus(r.status);
                  return (
                    <li key={r.id ?? `${r.date}-${i}`} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <p className="text-[15px] font-semibold text-slate-900">{dayText(r.date)}</p>
                        <p className="text-sm text-slate-700">
                          {r.punch_in ? `${hm(r.punch_in)} to ${hm(r.punch_out) || "…"}` : isLeave(r.status) ? "On leave" : "No punch"}
                          {Number(r.hours) > 0 ? ` · ${hoursText(r.hours)}` : ""}
                        </p>
                      </div>
                      <Pill tone={tone}>{text}</Pill>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </>
    );
  };

  const leaveTab = () => {
    if (action === "leave") {
      const set = (k) => (e) => setLeave((p) => ({ ...p, [k]: e.target.value }));
      return (
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">Apply for leave</h2>
          <div className="mt-3 space-y-3">
            <div>
              <label htmlFor="ml-type" className={label}>Kind of leave</label>
              <select id="ml-type" value={leave.type} onChange={set("type")} className={input}>
                {LEAVE_TYPES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
            </div>
            <fieldset>
              <legend className={label}>How long each day?</legend>
              <div className="flex flex-wrap gap-2">
                {[["full", "", "Full day"], ["half", "Morning", "Morning only"], ["half", "Afternoon", "Afternoon only"]].map(([dur, time, text]) => (
                  <label key={text} className="cursor-pointer">
                    <input type="radio" name="ml-dur" className="peer sr-only" checked={leave.leave_duration === dur && leave.leave_time === time}
                      onChange={() => setLeave((p) => ({ ...p, leave_duration: dur, leave_time: time }))} />
                    <span className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-400 bg-white px-3.5 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2">{text}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="ml-from" className={label}>First day</label>
                <input id="ml-from" type="date" value={leave.from_date}
                  onChange={(e) => setLeave((p) => ({ ...p, from_date: e.target.value, to_date: p.to_date && p.to_date >= e.target.value ? p.to_date : e.target.value }))} className={input} />
              </div>
              <div>
                <label htmlFor="ml-to" className={label}>Last day</label>
                <input id="ml-to" type="date" min={leave.from_date || undefined} value={leave.to_date} onChange={set("to_date")} className={input} />
              </div>
            </div>
            <div>
              <label htmlFor="ml-reason" className={label}>Reason</label>
              <textarea id="ml-reason" rows={3} value={leave.reason} onChange={set("reason")} className={`${input} py-2`} />
            </div>
          </div>
          {errorBox}
          <button type="button" onClick={saveLeave} disabled={saving} className={`${bigBtn} mt-4 bg-navy-700 text-white`}>{saving ? "Sending…" : "Send application"}</button>
          <button type="button" onClick={cancel} disabled={saving} className={`${softBtn} mt-2`}>Cancel</button>
        </div>
      );
    }
    return (
      <>
        <button type="button" onClick={() => start("leave")} className={`${bigBtn} mb-4 bg-navy-700 text-white`}>
          <FiPlus className="h-5 w-5" aria-hidden="true" /> Apply for leave
        </button>
        {monthStepper}
        {leaves === null ? (
          <p role="status" className="px-1 py-6 text-center text-[15px] text-slate-700">Loading…</p>
        ) : leaves.length === 0 ? (
          <p className="rounded-2xl bg-white px-4 py-6 text-center text-[15px] text-slate-700 shadow-sm">No leave applications in {monthText(month)}.</p>
        ) : (
          <ul className="divide-y divide-slate-200 rounded-2xl bg-white shadow-sm">
            {leaves.map((a, i) => {
              const [tone, text] = leaveStatus(a.status);
              const from = dayText(a.from_date, { day: "numeric", month: "short" }), to = dayText(a.to_date, { day: "numeric", month: "short" });
              return (
                <li key={a.id ?? i} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[15px] font-semibold text-slate-900">{words(a.type)}</p>
                      <p className="text-sm text-slate-700">
                        {from === to ? from : `${from} to ${to}`} · {a.leave_duration === "half" ? `Half day${a.leave_time ? ` (${String(a.leave_time).toLowerCase()})` : ""}` : "Full day"}
                      </p>
                    </div>
                    <Pill tone={tone}>{text}</Pill>
                  </div>
                  {a.reason && <p className="mt-1 text-sm text-slate-700">{a.reason}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </>
    );
  };

  const payslipsTab = () => {
    if (salaries === null) return <p role="status" className="px-1 py-6 text-center text-[15px] text-slate-700">Loading…</p>;
    const published = salaries.filter((s) => ["sent", "viewed"].includes(s?.status)).sort((a, b) => String(b.month).localeCompare(String(a.month)));
    if (published.length === 0) {
      return <p className="rounded-2xl bg-white px-4 py-6 text-center text-[15px] text-slate-700 shadow-sm">No payslips yet. A payslip appears here when your salary for a month is sent to you.</p>;
    }
    const [latest, ...older] = published;
    const dl = (s, cls, text) => (
      <button type="button" onClick={() => download(s)} disabled={downloading !== null} className={cls} aria-label={`Download the payslip for ${monthText(s.month)}`}>
        {downloading === (s.id ?? s.month) ? <FiRefreshCw className="h-5 w-5 animate-spin" aria-hidden="true" /> : <FiDownload className="h-5 w-5" aria-hidden="true" />} {text}
      </button>
    );
    const lines = [
      ["Basic pay (hours worked)", latest.basic], ["Off-day pay", latest.offday_pay], ["Travel allowance", latest.ta],
      ["Food allowance", latest.fa], ["Service charge bonus", latest.bonus],
    ];
    return (
      <>
        <div className="rounded-3xl bg-navy-100 p-5 text-navy-900">
          <p className="text-sm text-navy-800">{monthText(latest.month)}</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums">{rupees(latest.net_salary)}</p>
          <p className="mt-0.5 text-[15px] text-navy-800">Net salary · {Number(latest.total_worked_hours || 0).toFixed(1)} of {targetHours(latest).toFixed(1)} hours worked</p>
          <dl className="mt-4 divide-y divide-slate-200 rounded-2xl bg-white px-4 text-slate-900">
            {lines.map(([name, value]) => (
              <div key={name} className="flex justify-between gap-3 py-2.5 text-[15px]">
                <dt className="text-slate-700">{name}</dt><dd className="font-semibold tabular-nums">{rupees(value)}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-3 py-2.5 text-[15px]">
              <dt className="text-slate-700">Deductions and advances</dt><dd className="font-semibold tabular-nums text-red-800">{rupees(-Math.abs(Number(latest.deductions) || 0))}</dd>
            </div>
          </dl>
          {dl(latest, `${bigBtn} mt-4 bg-navy-700 text-white`, "Download payslip (PDF)")}
        </div>
        {older.length > 0 && (
          <>
            <SectionTitle>Earlier months</SectionTitle>
            <ul className="divide-y divide-slate-200 rounded-2xl bg-white shadow-sm">
              {older.map((s) => (
                <li key={s.id ?? s.month} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold text-slate-900">{monthText(s.month)}</p>
                    <p className="text-sm tabular-nums text-slate-700">{rupees(s.net_salary)} · {Number(s.total_worked_hours || 0).toFixed(1)} h</p>
                  </div>
                  {dl(s, "inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-navy-600 px-4 text-sm font-semibold text-navy-800 disabled:opacity-60", "PDF")}
                </li>
              ))}
            </ul>
          </>
        )}
      </>
    );
  };

  const monthSoFar = monthData[curMonth];
  return (
    <div className="-m-3 min-h-full bg-navy-50 p-4 pb-6 md:rounded-2xl">
      <div role="tablist" aria-label="Attendance and salary" className="mb-4 grid grid-cols-4 gap-1 rounded-full bg-white p-1 shadow-sm">
        {TABS.map(([id, text]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => { setTab(id); cancel(); }}
            className={`min-h-[44px] rounded-full text-sm font-semibold ${tab === id ? "bg-navy-700 text-white" : "text-slate-800"}`}>
            {text}
          </button>
        ))}
      </div>

      {loadFailed && <LoadError text="Couldn't load your attendance." onRetry={() => loadMonth(tab === "month" ? month : curMonth)} />}

      {tab === "today" && todayTab()}
      {tab === "today" && <AttendancePhoneCard refreshKey={(monthData[curMonth] || []).length} />}
      {tab === "month" && monthTab()}
      {tab === "leave" && leaveTab()}
      {tab === "payslips" && payslipsTab()}

      {tab === "today" && monthSoFar && (
        <p className="mt-4 px-1 text-sm text-slate-700">
          This month so far: {plural(new Set(monthSoFar.filter((a) => a.status === "present").map((a) => ymd(a.date))).size, "day")} present,{" "}
          {hoursText(monthSoFar.reduce((s, a) => s + (Number(a.hours) || 0), 0))} worked.
        </p>
      )}
      <Link to="?full=1" className="mt-4 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 text-sm font-semibold text-navy-700">
        Full page (calendar, goal planner, charts)
      </Link>
    </div>
  );
};

export default StaffMobileAttendance;
