import React from "react";
import { KINDS } from "@/utils/passportMailApi";

/** The emails of one passport file as small labels: Slip, Police, Dispatched. */
export default function EmailKinds({ emails }) {
  const kinds = [...new Set(emails.map((e) => e.kind))];
  return (
    <span className="flex flex-wrap gap-1.5">
      {kinds.map((k) => (
        <span key={k} className={`rounded-full px-2 py-0.5 text-xs font-semibold ${(KINDS[k] || KINDS.other).tone}`}>{(KINDS[k] || KINDS.other).short}</span>
      ))}
    </span>
  );
}
