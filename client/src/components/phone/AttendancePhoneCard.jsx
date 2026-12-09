import React, { useCallback, useEffect, useState } from "react";
import { FiSmartphone, FiCheckCircle, FiAlertTriangle, FiClock } from "react-icons/fi";
import { getMyAttendancePhone, requestAttendancePhone } from "/src/services/attendancePhoneService";

/* One phone per staff member: tells the person whether the phone in their hand is
   their attendance phone, and lets them ask for approval to change it. Draws nothing
   when the centre has not turned the rule on. `refreshKey` changes after a punch. */

const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

const AttendancePhoneCard = ({ refreshKey }) => {
  const [info, setInfo] = useState(null);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  const load = useCallback(() => {
    getMyAttendancePhone().then(setInfo).catch(() => setInfo(null));
  }, []);
  useEffect(() => { load(); }, [load, refreshKey]);

  if (!info?.rule_on) return null;

  const send = async (e) => {
    e.preventDefault();
    if (sending) return;
    if (!reason.trim()) { setError("Say why you are changing phones."); return; }
    setSending(true);
    setError("");
    try {
      await requestAttendancePhone(reason.trim());
      setAsking(false);
      setReason("");
      load();
    } catch (err) {
      setError(err.response?.data?.error || "Couldn't send the request.");
    } finally {
      setSending(false);
    }
  };

  const shell = "mt-4 rounded-2xl p-4 text-sm";
  const title = "flex items-center gap-2 text-base font-semibold";

  if (info.this_phone === "mine") {
    return (
      <section aria-label="Attendance phone" className={`${shell} bg-white text-slate-800`}>
        <h2 className={`${title} text-slate-900`}><FiCheckCircle className="h-5 w-5 text-emerald-700" aria-hidden="true" /> This is your attendance phone</h2>
        <p className="mt-1">Attendance is only taken from this phone. If you change phones, open Sahayi on the new one and ask for approval here.</p>
      </section>
    );
  }

  if (info.this_phone === "none") {
    return (
      <section aria-label="Attendance phone" className={`${shell} bg-white text-slate-800`}>
        <h2 className={`${title} text-slate-900`}><FiSmartphone className="h-5 w-5 text-navy-700" aria-hidden="true" /> Use your own phone</h2>
        <p className="mt-1">The first time you punch in, this phone becomes your attendance phone. After that, attendance is only taken from it.</p>
      </section>
    );
  }

  if (info.this_phone === "taken") {
    return (
      <section aria-label="Attendance phone" className={`${shell} bg-amber-100 text-amber-950`}>
        <h2 className={title}><FiAlertTriangle className="h-5 w-5" aria-hidden="true" /> This phone belongs to someone else</h2>
        <p className="mt-1">It is registered to another staff member, so you cannot mark attendance from it. Use your own phone.</p>
      </section>
    );
  }

  // Another phone is registered to this person
  const request = info.request?.for_this_phone ? info.request : null;
  const waiting = request?.status === "pending";
  return (
    <section aria-label="Attendance phone" className={`${shell} bg-amber-100 text-amber-950`}>
      <h2 className={title}><FiAlertTriangle className="h-5 w-5" aria-hidden="true" /> This is not your attendance phone</h2>
      <p className="mt-1">
        Your attendance phone is {info.registered?.label || "another phone"}
        {info.registered?.registered_at ? `, registered on ${day(info.registered.registered_at)}` : ""}. Punch in and out from that phone.
      </p>

      {waiting ? (
        <p role="status" className="mt-3 flex items-start gap-2 rounded-lg bg-white/70 px-3 py-2.5">
          <FiClock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>You asked to change to this phone on {day(request.created_at)}. Waiting for your supervisor or admin to approve.</span>
        </p>
      ) : asking ? (
        <form onSubmit={send} className="mt-3">
          <label htmlFor="ap-reason" className="mb-1 block font-semibold">Why are you changing phones?</label>
          <textarea id="ap-reason" rows={2} maxLength={300} value={reason} onChange={(e) => { setReason(e.target.value); setError(""); }}
            className="w-full rounded-xl border border-slate-400 bg-white px-3 py-2 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/40" />
          {error && <p role="alert" className="mt-2 rounded-lg bg-red-100 px-3 py-2 text-red-900">{error}</p>}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => { setAsking(false); setError(""); }} className="min-h-[48px] rounded-full border border-slate-500 bg-white font-semibold text-slate-900">Cancel</button>
            <button type="submit" disabled={sending} className="min-h-[48px] rounded-full bg-navy-700 font-semibold text-white disabled:opacity-60">{sending ? "Sending…" : "Send request"}</button>
          </div>
        </form>
      ) : (
        <>
          {request?.status === "rejected" && <p className="mt-3 rounded-lg bg-white/70 px-3 py-2.5">Your last request for this phone was rejected. Speak to your supervisor before asking again.</p>}
          <button type="button" onClick={() => setAsking(true)} className="mt-3 min-h-[48px] w-full rounded-full bg-navy-700 font-semibold text-white">
            This is my new phone: request approval
          </button>
        </>
      )}
    </section>
  );
};

export default AttendancePhoneCard;
