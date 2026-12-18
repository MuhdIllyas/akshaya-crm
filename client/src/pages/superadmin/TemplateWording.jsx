// The exact wording of the bill reminder template in both languages, to copy when it is submitted for
// approval. The server sends the values in this order, so the wording has to be the same.

import { useState } from "react";
import axios from "axios";
import { FiCheck, FiCopy } from "react-icons/fi";
import { LANGUAGES } from "@/utils/bills";

export default function TemplateWording() {
  const [open, setOpen] = useState(false);
  const [wording, setWording] = useState(null); // { text: { ml, en }, samples: { ml, en } }
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");

  const toggle = async () => {
    setOpen((o) => !o);
    if (open || wording) return;
    setError("");
    try {
      const { data } = await axios.get(`${import.meta.env.VITE_API_URL}/api/communication/bill-reminder-wording`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      setWording(data);
    } catch {
      setError("Couldn't load the wording. Close it and try again.");
    }
  };
  const copy = async (lang) => {
    try {
      await navigator.clipboard.writeText(wording.text[lang]);
      setCopied(lang);
    } catch {
      setError("Couldn't copy. Select the text and copy it.");
    }
  };

  return (
    <div className="mt-1 md:max-w-xl">
      <button type="button" onClick={toggle} aria-expanded={open} className="min-h-[44px] text-sm font-medium text-navy-700 hover:underline">
        {open ? "Hide the wording" : "Wording to submit for approval"}
      </button>
      {open && error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {open && wording && (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Create one template with two languages, Malayalam (ml) and English (en), both with the same name. Choose Image as the header and add the picture above. Type the centre&apos;s name as the footer. Add no buttons, and don&apos;t change the wording.
          </p>
          {LANGUAGES.map(([lang, name]) => (
            <section key={lang} aria-label={name}>
              <div className="flex items-center justify-between gap-3">
                <h4 className="text-sm font-semibold text-slate-900">{name}</h4>
                <button type="button" onClick={() => copy(lang)} className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-navy-700 hover:underline">
                  {copied === lang ? <FiCheck aria-hidden="true" /> : <FiCopy aria-hidden="true" />} {copied === lang ? "Copied" : "Copy"}
                </button>
              </div>
              <p lang={lang} className="whitespace-pre-line rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm leading-relaxed text-slate-900">{wording.text[lang]}</p>
              <p className="mt-2 text-sm text-slate-600">Examples to enter: {wording.samples[lang].map((s, i) => `{{${i + 1}}} ${s}`).join(" · ")}</p>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
