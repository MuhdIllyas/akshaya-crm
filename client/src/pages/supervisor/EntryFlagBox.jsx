import React, { useState } from "react";
import { toast } from "react-toastify";
import { FiFlag, FiCheck } from "react-icons/fi";
import { flagEntry, resolveFlag } from "/src/services/entryFlags";

/* In the supervisor's entry panel: send this entry back to its staff member with a
   reason, see their reply, and close the flag. `flag` is the entry's unresolved
   flag, if any. Not shown for the supervisor's own entries (they just edit those). */

export const FlagTag = ({ flag }) =>
  !flag ? null : (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${
      flag.status === "answered" ? "bg-sky-50 text-sky-800 ring-1 ring-sky-200" : "bg-red-50 text-red-800 ring-1 ring-red-200"
    }`}>
      <FiFlag className="h-3 w-3" aria-hidden="true" />
      {flag.status === "answered" ? "Staff replied" : "Sent back"}
    </span>
  );

const EntryFlagBox = ({ entry, flag, onChanged }) => {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const send = async () => {
    if (!reason.trim()) { setError("Say what needs checking."); return; }
    setBusy(true);
    setError("");
    try {
      await flagEntry(entry.id, reason.trim());
      toast.success(`Sent back to ${entry.staffName || "the staff member"}`);
      setReason("");
      onChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const close = async () => {
    setBusy(true);
    try {
      await resolveFlag(flag.id);
      toast.success("Flag closed");
      onChanged?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (flag) {
    const answered = flag.status === "answered";
    return (
      <section aria-label="Sent back to staff" className={`mt-5 rounded-xl border p-3 ${answered ? "border-sky-200 bg-sky-50" : "border-red-200 bg-red-50"}`}>
        <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
          <FiFlag className="h-4 w-4" aria-hidden="true" />
          {answered ? `${flag.staff_name || "Staff"} replied` : `Waiting for ${flag.staff_name || "the staff member"}`}
        </p>
        <p className="mt-1.5 text-sm text-slate-800"><span className="font-semibold">You asked:</span> {flag.reason}</p>
        {answered && <p className="mt-1 text-sm text-slate-800"><span className="font-semibold">Reply:</span> {flag.reply}</p>}
        <button type="button" onClick={close} disabled={busy}
          className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-navy-700 hover:bg-slate-50 disabled:opacity-50">
          <FiCheck className="h-4 w-4" aria-hidden="true" /> {answered ? "Looks right, close" : "Close without waiting"}
        </button>
      </section>
    );
  }

  return (
    <section aria-label="Send back to staff" className="mt-5 rounded-xl border border-slate-200 p-3">
      <label htmlFor="ef-reason" className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
        <FiFlag className="h-4 w-4" aria-hidden="true" /> Send back to {entry.staffName || "the staff member"}
      </label>
      <p className="mt-0.5 text-sm text-slate-600">They get a notification, fix the entry on their phone and reply.</p>
      <textarea
        id="ef-reason"
        rows={2}
        maxLength={500}
        value={reason}
        onChange={(e) => { setReason(e.target.value); setError(""); }}
        placeholder="For example: UPI shows ₹500 for this customer but the entry says cash."
        aria-invalid={!!error}
        aria-describedby={error ? "ef-reason-err" : undefined}
        className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base focus:border-navy-500 focus:outline-none focus:ring-2 focus:ring-navy-500/30"
      />
      {error && <p id="ef-reason-err" className="mt-1 text-sm text-red-700">{error}</p>}
      <button type="button" onClick={send} disabled={busy}
        className="mt-2 min-h-[44px] rounded-xl border border-red-200 bg-white px-3 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">
        {busy ? "Sending…" : "Send back"}
      </button>
    </section>
  );
};

export default EntryFlagBox;
