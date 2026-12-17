// UIDAI (Aadhaar enrolment and updates): "Open on UIDAI", read by the Sahayi Portal Helper.
// UIDAI's "Check Enrolment / Update Status" page asks for a CAPTCHA on every check, so Sahayi
// never checks it by itself. Staff open it from Sahayi; the extension fills in the number, staff
// type the CAPTCHA, and the extension reads UIDAI's reply (its code, message and the date the
// request finished) and reports it back. No names or Aadhaar numbers are kept.
//
// Numbers seen in Sahayi, all accepted by UIDAI's page:
//   SID  "S" + 27 digits (acknowledgement slip at an enrolment / update centre): most of them
//   SRN  "S" + 13 digits (online update request)
//   URN  8 digits (mAadhaar update request)
//   EID  14-digit enrolment number, or the 28-digit EID (enrolment number + date and time)

export const label = "UIDAI";
export const numberHint = "SID or SRN (S and 27 or 13 digits), URN (8 digits) or enrolment number (14 or 28 digits)";
export const kind = "link"; // no check(): the CAPTCHA needs a person

const PAGE = "https://myaadhaarbeta.uidai.gov.in/CheckAadhaarStatus/en";

const clean = (n) => String(n || "").trim().toUpperCase().replace(/[\s/-]/g, "");

/** Which of UIDAI's numbers this is: sid | srn | urn | eid14 | eid28, or null. */
export function numberKind(n) {
  const s = clean(n);
  if (/^S\d{27}$/.test(s)) return "sid";
  if (/^S\d{13}$/.test(s)) return "srn";
  if (/^\d{28}$/.test(s)) return "eid28";
  if (/^\d{14}$/.test(s)) return "eid14";
  if (/^\d{8}$/.test(s)) return "urn";
  return null;
}

export const numberOk = (n) => !!numberKind(n);

const KIND_LABEL = { sid: "SID", srn: "SRN", urn: "URN", eid14: "enrolment number", eid28: "EID" };

export function linkFor(number) {
  const k = numberKind(number);
  return { url: PAGE, direct: !!k, applNo: k ? clean(number) : null, numberKind: k, certificate: null, numberLabel: k ? KIND_LABEL[k] : null };
}

/** "11/12/2026 22:39:21" (India time) → "2026-12-11T22:39:21" */
function toIso(d) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(d || ""));
  return m ? `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6] || "00"}` : null;
}

/**
 * UIDAI's reply → a portal result. `text` is its English message; extra.code its message code
 * (UID_RES_ACTIVE, UID_RES_GENERATED_DISPATCH_PENDING, ASC_NET_UNK_INF_001…), extra.date the date
 * the request was completed or rejected.
 */
export function parseStatus(text, extra = {}) {
  const message = String(text || "").replace(/\s+/g, " ").replace(/\s*-\s*UIDAI\s*$/i, "").trim().slice(0, 200);
  const code = String(extra.code || "").trim().slice(0, 60);
  const all = `${code} ${message}`.toLowerCase();
  if (!message && !code) return { ok: false, error: "unexpected", message: "No status on the UIDAI page" };
  if (/invalid|not found|incorrect|does not exist|not valid|no record|enter (a )?valid/.test(all)) {
    return { ok: false, error: "not_found", message: `UIDAI didn't find this number: ${message || code}` };
  }
  const since = toIso(extra.date);
  const base = { ok: true, status: code || message, stage: code || null, holder: null, ref: null, since, steps: [] };
  if (/reject|re-?apply/.test(all)) {
    return { ...base, outcome: "returned", closed: true, label: message.replace(/\.+$/, "") || "Rejected by UIDAI" };
  }
  // Only what has happened: "will be generated" or "once updated" is not finished
  if (/uid_res_active|uid_res_generated|(has|have) been (successfully )?(generated|updated|dispatched|delivered)/.test(all)) {
    return { ...base, outcome: "approved", closed: true, label: /generated/.test(all) ? "Aadhaar generated" : "Aadhaar updated" };
  }
  // While UIDAI works on it the page says "Your enrolment / update request is in progress", and
  // the reply only what it is doing: "We're currently reviewing your application…", "We're
  // currently doing a quality check of your submitted documents…", each ending "Please log in
  // after a few days…". Any such step counts, unless it says something went wrong.
  const trouble = /could not|couldn.t|cannot|can.t|unable|fail|declin|cancel|not (be )?(processed|accepted)/.test(all);
  if (!trouble && /under process|in progress|being processed|under review|will be|check again|\b(we.re|we are) currently\b|after (a )?few days/.test(all)) {
    return { ...base, outcome: "running", closed: false, label: "Under process at UIDAI", movesPending: true };
  }
  // Something new: keep it and change nothing
  return { ...base, outcome: "running", closed: false, label: (message || code).replace(/\.$/, "") };
}

/** The number as UIDAI's page takes it: capitals, no spaces or slashes. */
export const cleanNumber = clean;
