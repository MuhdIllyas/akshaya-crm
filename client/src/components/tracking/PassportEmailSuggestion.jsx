import React, { useEffect, useRef, useState } from "react";
import { toast } from "react-toastify";
import { FiMail } from "react-icons/fi";
import { passportMail, mailError, personLine } from "@/utils/passportMailApi";
import EmailKinds from "./EmailKinds";

/**
 * "Passport email for this customer?" on a passport application without a file number.
 * Yes links every email of that passport file; No hides it for this application only.
 * onLinked: the application changed (file number, status). variant: 'desk' | 'phone'.
 */
export default function PassportEmailSuggestion({ trackingId, serviceName, fileNumber, onLinked, variant = "desk" }) {
  const [found, setFound] = useState(null); // { trackingId, person }
  const [busy, setBusy] = useState(null);
  const asks = /passport/i.test(serviceName || "") && !String(fileNumber || "").trim();
  const showing = useRef(trackingId);
  showing.current = trackingId;

  useEffect(() => {
    if (!asks || !trackingId) return undefined;
    let alive = true;
    passportMail.get(`/suggestion/${trackingId}`)
      .then((r) => alive && setFound({ trackingId, person: r.data.suggestion }))
      .catch(() => alive && setFound(null));
    return () => { alive = false; };
  }, [asks, trackingId]);

  const person = asks && found?.trackingId === trackingId ? found.person : null;
  if (!person) return null;

  const act = async (what) => {
    const id = trackingId;
    setBusy(what);
    try {
      if (what === "yes") {
        await passportMail.post(`/emails/${person.id}/match`, { trackingId: id });
        toast.success("Passport email linked. File number added.");
        if (showing.current === id) setFound(null);
        onLinked?.();
      } else {
        const { data } = await passportMail.post(`/suggestion/${id}/no`, { emailId: person.id });
        if (showing.current === id) setFound({ trackingId: id, person: data.suggestion });
      }
    } catch (err) {
      toast.error(mailError(err, "That didn't work. Please try again."));
      if (err?.response?.status === 409 && showing.current === id) { setFound(null); onLinked?.(); }
    } finally {
      setBusy(null);
    }
  };

  const phone = variant === "phone";
  const btn = `min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:opacity-60 ${phone ? "flex-1" : ""}`;
  return (
    <section aria-labelledby={`pe-${trackingId}`} className={`border border-amber-300 bg-white p-4 ${phone ? "rounded-2xl shadow-sm" : "rounded-xl"}`}>
      <h3 id={`pe-${trackingId}`} className={`flex items-center gap-2 font-bold text-gray-900 ${phone ? "text-base" : "text-sm"}`}>
        <FiMail className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" /> Passport email for this customer?
      </h3>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="break-words text-sm font-semibold text-gray-900">{person.name}</p>
          <p className="break-words text-xs text-gray-600">{personLine(person)}</p>
          <EmailKinds emails={person.emails} />
        </div>
        <div className={`flex gap-2 ${phone ? "w-full" : ""}`}>
          <button type="button" disabled={!!busy} onClick={() => act("no")} className={`${btn} border border-slate-300 bg-white text-slate-800 hover:bg-slate-50`}>
            {busy === "no" ? "Wait…" : "No"}
          </button>
          <button type="button" disabled={!!busy} onClick={() => act("yes")} className={`${btn} bg-navy-700 text-white hover:bg-navy-800`}>
            {busy === "yes" ? "Linking…" : "Yes, link it"}
          </button>
        </div>
      </div>
      <p className="mt-2 text-xs text-gray-600">
        Adds file number {person.fileNumber}{person.status ? ` and sets the status to ${person.status}` : ""}.
      </p>
    </section>
  );
}
