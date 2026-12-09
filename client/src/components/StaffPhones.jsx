import React, { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import { FiSmartphone, FiRefreshCw } from "react-icons/fi";
import { getAttendancePhones, answerPhoneRequest, removeAttendancePhone } from "/src/services/attendancePhoneService";

/* One phone per staff member: the centre's staff with their attendance phones.
   A supervisor or admin approves a change of phone here, or removes a phone so that
   the person's next punch registers the phone they use. `centreId` only for a superadmin. */

const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

const StaffPhones = ({ centreId, refreshKey }) => {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(null); // "a12" approve, "r12" reject, "d7" remove
  const [confirm, setConfirm] = useState(null); // staff id whose phone is about to be removed

  const load = useCallback(() => {
    setFailed(false);
    getAttendancePhones(centreId).then(setData).catch(() => setFailed(true));
  }, [centreId]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const run = async (key, work, done) => {
    if (busy) return;
    setBusy(key);
    try {
      await work();
      toast.success(done);
      setConfirm(null);
      load();
    } catch (err) {
      toast.error(err.response?.data?.error || "Couldn't save. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  if (failed) {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 rounded-2xl bg-red-100 px-4 py-3 text-sm text-red-950">
        <span>Couldn't load the attendance phones.</span>
        <button type="button" onClick={load} className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold"><FiRefreshCw className="h-4 w-4" aria-hidden="true" /> Try again</button>
      </div>
    );
  }
  if (!data) return <p className="text-sm text-slate-600">Loading…</p>;

  const btn = "min-h-[44px] rounded-full px-4 text-sm font-semibold disabled:opacity-60";
  return (
    <div>
      {!data.rule_on && (
        <p className="mb-3 rounded-xl bg-slate-100 px-3 py-2.5 text-sm text-slate-800">
          "One phone per person" is off for this centre, so attendance is taken from any phone. An admin can turn it on in Settings → GPS attendance.
        </p>
      )}
      {data.staff.length === 0 && <p className="text-sm text-slate-600">No staff in this centre.</p>}
      <ul className="space-y-2">
        {data.staff.map((s) => {
          const mine = Number(s.id) === Number(data.my_id);
          return (
            <li key={s.id} className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-start gap-3">
                <FiSmartphone className={`mt-0.5 h-5 w-5 shrink-0 ${s.phone_label ? "text-navy-700" : "text-slate-400"}`} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-base font-semibold text-slate-900">{s.name}{mine ? " (you)" : ""}</p>
                  <p className="text-sm text-slate-700">
                    {s.phone_label
                      ? `${s.phone_label}, registered on ${day(s.registered_at)}${s.last_used_at ? `, last used on ${day(s.last_used_at)}` : ""}`
                      : "No phone yet. Their next punch registers the phone they use."}
                  </p>
                </div>
              </div>

              {s.request_id && (
                <div className="mt-3 rounded-xl bg-amber-100 p-3 text-sm text-amber-950">
                  <p className="font-semibold">Wants to change to: {s.request_label || "a new phone"}</p>
                  <p className="mt-0.5">Asked on {day(s.request_at)}. Reason: {s.request_reason || "none given"}</p>
                  {mine ? (
                    <p className="mt-2">Someone else has to answer your own request.</p>
                  ) : (
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button type="button" disabled={!!busy} onClick={() => run(`r${s.request_id}`, () => answerPhoneRequest(s.request_id, "reject", centreId), "Request rejected")}
                        className={`${btn} border border-slate-500 bg-white text-slate-900`}>{busy === `r${s.request_id}` ? "Saving…" : "Reject"}</button>
                      <button type="button" disabled={!!busy} onClick={() => run(`a${s.request_id}`, () => answerPhoneRequest(s.request_id, "approve", centreId), `${s.name}'s new phone is approved`)}
                        className={`${btn} bg-navy-700 text-white`}>{busy === `a${s.request_id}` ? "Saving…" : "Approve"}</button>
                    </div>
                  )}
                </div>
              )}

              {s.phone_label && !mine && (
                confirm === s.id ? (
                  <div className="mt-3 rounded-xl bg-slate-100 p-3 text-sm text-slate-900">
                    <p>Remove {s.name}'s phone? The next phone they punch from becomes their attendance phone.</p>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => setConfirm(null)} className={`${btn} border border-slate-500 bg-white text-slate-900`}>Keep it</button>
                      <button type="button" disabled={!!busy} onClick={() => run(`d${s.id}`, () => removeAttendancePhone(s.id, centreId), `${s.name}'s phone was removed`)}
                        className={`${btn} bg-red-700 text-white`}>{busy === `d${s.id}` ? "Removing…" : "Remove phone"}</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirm(s.id)} className="mt-2 min-h-[44px] text-sm font-semibold text-navy-700 underline underline-offset-2">Remove this phone</button>
                )
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default StaffPhones;
