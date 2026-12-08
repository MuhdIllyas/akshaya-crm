import React, { useCallback, useEffect, useRef, useState } from "react";
import { FiBell, FiBellOff } from "react-icons/fi";
import { pushState, pushOn, pushOff, pushTest } from "@/utils/pushClient";

/* "Show notifications on this phone": switches the notification bar on or off for the
   phone or browser in hand. Only the title of a notification is shown there. */

const WHY = {
  app: "Notifications in the phone's notification bar are not in the Android app yet. They will come with a later version of the app.",
  "ios-install": "On an iPhone, first add Sahayi to the Home Screen (Share, then Add to Home Screen) and open it from there. Then you can switch notifications on here.",
  unsupported: "This browser can't show notifications in the notification bar.",
};

const PushCard = () => {
  const [state, setState] = useState(null); // { blocker, available, on, denied }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const lock = useRef(false);

  const read = useCallback(async () => {
    try { setState(await pushState()); } catch { setState({ blocker: "", available: false, on: false, denied: false, failed: true }); }
  }, []);
  useEffect(() => { read(); }, [read]);

  const run = async (work, done) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setError(""); setNote("");
    try { await work(); setNote(done); await read(); } catch (err) { setError(err.message || "That didn't work. Try again."); }
    finally { lock.current = false; setBusy(false); }
  };

  if (!state) return null;
  // Not set up on the server: say nothing rather than offer a switch that can't work
  if (!state.blocker && !state.available && !state.failed) return null;

  const button = "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold disabled:opacity-60";
  return (
    <section aria-labelledby="push-title" className="mb-3 rounded-2xl bg-white p-4 shadow-sm">
      <h2 id="push-title" className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
        {state.on ? <FiBell className="h-5 w-5 shrink-0 text-navy-700" aria-hidden="true" /> : <FiBellOff className="h-5 w-5 shrink-0 text-slate-600" aria-hidden="true" />}
        {state.on ? "Notifications are on for this phone" : "Show notifications on this phone"}
      </h2>

      {state.blocker ? <p className="mt-1 text-sm text-slate-700">{WHY[state.blocker]}</p> : state.failed ? (
        <>
          <p className="mt-1 text-sm text-slate-700">Couldn't check the notification setting.</p>
          <button type="button" onClick={read} className={`${button} mt-2 border border-slate-400 text-navy-800`}>Try again</button>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-slate-700">
            {state.on
              ? "New notifications show in the notification bar even when Sahayi is closed. Only the title is shown there."
              : "See new tasks, messages and approvals in the notification bar even when Sahayi is closed. Only the title is shown there."}
          </p>
          {state.denied && !state.on && <p className="mt-2 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">Notifications are blocked for Sahayi on this phone. Allow them in the phone's settings first.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {state.on ? (
              <>
                <button type="button" disabled={busy} onClick={() => run(pushTest, "Test sent. It should appear in a moment.")} className={`${button} bg-navy-700 text-white`}>Send a test</button>
                <button type="button" disabled={busy} onClick={() => run(pushOff, "Switched off for this phone.")} className={`${button} border border-slate-400 text-navy-800`}>Switch off</button>
              </>
            ) : (
              <button type="button" disabled={busy} onClick={() => run(pushOn, "Switched on for this phone.")} className={`${button} bg-navy-700 text-white`}>{busy ? "Switching on…" : "Switch on"}</button>
            )}
          </div>
        </>
      )}
      <div aria-live="polite">
        {note && <p role="status" className="mt-2 text-sm font-medium text-emerald-900">{note}</p>}
        {error && <p role="alert" className="mt-2 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-950">{error}</p>}
      </div>
    </section>
  );
};

export default PushCard;
