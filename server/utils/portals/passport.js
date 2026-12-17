// Passport Seva: the public "Track Application Status" page (no login, no CAPTCHA) asks this API:
//   POST https://api1.passportindia.gov.in/v1/online/trackStatusForFileNo
//   { requestResponseMap: { fileNo, applDob: "dd/mm/yyyy", optStatus: "Application_Status" } }
// It needs the file number (given at the PSK visit; the acknowledgement email or staff fill it in)
// and the date of birth, both from the application's tracking details.
//
// The answer also holds the applicant's name and passport number: neither is kept.
//
// Each status has a message key. Seen so far: "trackstatus.dispatch.msg" ("Passport … has been
// dispatched on dd/mm/yyyy via Speed Post Tracking Number …"). The other stages are recognised by
// their wording; anything unfamiliar is shown to staff and changes nothing.

const API = "https://api1.passportindia.gov.in/v1/online/trackStatusForFileNo";
const TIMEOUT_MS = 25_000;
const DISPATCH_WATCH_DAYS = 30; // keep checking this long after dispatch, in case it comes back

export const label = "Passport Seva";

const cleanNumber = (n) => String(n || "").trim().toUpperCase().replace(/[\s/-]/g, "");
/** A passport file number, like KO2067817500426. */
export const numberOk = (n) => /^[A-Z]{1,4}\d{10,14}$/.test(cleanNumber(n));

/** "2003-08-15" (or "15/08/2003", "15-08-2003") → "15/08/2003", else null. */
function portalDate(value) {
  const s = String(value || "").trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const dmy = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(s);
  return dmy ? `${dmy[1]}/${dmy[2]}/${dmy[3]}` : null;
}

/** The number this portal knows the application by: the file number, not the ARN. */
export const numberFor = (row) => cleanNumber(row.tracking_values?.file_number);

/** What is still needed before it can be checked, in words for staff; null when ready. */
export function missingFor(row) {
  const n = numberFor(row);
  if (!n) return "Add the file number to check it. It comes by email after the PSK visit, and is on the acknowledgement slip.";
  if (!numberOk(n)) return "This file number doesn't look right. It is letters and digits, like KO2067817500426.";
  if (!portalDate(row.tracking_values?.date_of_birth)) return "Add the date of birth to check it: Passport Seva asks for it.";
  return null;
}

/** SQL: applications (st) that have what a check needs. */
export const READY_SQL = `COALESCE(st.tracking_values->>'file_number', '') <> '' AND COALESCE(st.tracking_values->>'date_of_birth', '') <> ''`;

export async function check(number, row) {
  const dob = portalDate(row?.tracking_values?.date_of_birth);
  let res, j;
  try {
    res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ requestResponseMap: { fileNo: cleanNumber(number), applDob: dob, optStatus: "Application_Status" } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    j = await res.json().catch(() => null);
  } catch {
    return { ok: false, error: "unreachable", message: "Could not reach Passport Seva. Will try again." };
  }
  if (!res.ok) return { ok: false, error: "unreachable", message: `Passport Seva answered with an error (${res.status}). Will try again.` };
  return parseAnswer(j, number);
}

export function parseAnswer(j, number) {
  const unexpected = { ok: false, error: "unexpected", message: "Passport Seva's answer looked different from usual. Check it on their site." };
  if (!j || typeof j !== "object") return unexpected;
  const map = j.requestResponseMap || {};
  const app = (Array.isArray(map.applicationStatus) ? map.applicationStatus : []).find((a) => a?.STATUS_MESSAGE) || null;

  if (j.strReturnString !== "success" || !app) {
    const said = [].concat(j.actionErrors || []).join(" ").replace(/<[^>]*>/g, " ");
    if (/date of birth/i.test(said)) {
      return { ok: false, error: "not_found", message: "Passport Seva found nothing for this file number and date of birth together. Check both." };
    }
    if (/not available|no status/i.test(said)) {
      return { ok: false, error: "not_found", message: "Passport Seva doesn't know this file number. Check it." };
    }
    return unexpected;
  }
  if (app.FILE_NO && cleanNumber(app.FILE_NO) !== cleanNumber(number)) return unexpected; // another file: never apply it

  return parseStatus(app.TXT_MSG_KEY, app.STATUS_MESSAGE, app.MSG_ARGUMENT, [app.APPL_GIVEN_NAME, app.APPL_SURNAME]);
}

const dmyToIso = (d) => {
  const m = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(String(d || ""));
  return m ? `${m[3]}-${m[2]}-${m[1]}T00:00:00` : null;
};

/** Message key + sentence → a portal result. `targets`: the Sahayi statuses it stands for, best first. */
export function parseStatus(key, text, args = [], names = []) {
  let message = String(text || "").replace(/<[^>]*>/g, " ");
  for (const n of names) {
    if (n && String(n).trim().length > 2) message = message.split(String(n).trim()).join("");
  }
  // Passport numbers (a letter and 7 digits, or two letters and 6) are never kept
  message = message.replace(/\b([A-Z]\d{7}|[A-Z]{2}\d{6})\b\s?/g, "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!message) return { ok: false, error: "unexpected", message: "Passport Seva gave no status. Check it on their site." };
  const k = String(key || "").toLowerCase();
  const s = message.toLowerCase();
  const base = {
    ok: true, status: message, stage: k || null, holder: null, ref: null, since: null, steps: [],
    closed: false, notify: false, // customers are messaged on dispatch only (the centre's decision, 2026-12-15)
  };

  if (/undeliver|not delivered|returned (back )?(by|from|to) (the )?(post|speed|sender|passport office)/.test(s)) {
    return { ...base, outcome: "closed", label: "Passport came back undelivered", taskTitle: "Passport came back undelivered",
      taskNote: "The post office returned the passport. Check the address with the customer and contact the Passport Office." };
  }
  if (k === "trackstatus.dispatch.msg" || /has been dispatched/.test(s)) {
    const post = (/tracking (?:number|no\.?)\s*:?\s*([A-Z]{2}\d{9}[A-Z]{2})/i.exec(message) || [])[1]
      || (args || []).find((a) => /^[A-Z]{2}\d{9}[A-Z]{2}$/.test(String(a || ""))) || null;
    const on = (/dispatched on (\d{2}[/-]\d{2}[/-]\d{4})/i.exec(message) || [])[1]
      || (args || []).find((a) => /^\d{2}\/\d{2}\/\d{4}$/.test(String(a || ""))) || null;
    const since = dmyToIso(on);
    const old = since && Date.now() - new Date(`${since}+05:30`).getTime() > DISPATCH_WATCH_DAYS * 86_400_000;
    return { ...base, outcome: "approved", label: "Dispatched", targets: ["dispatched", "issued"],
      ref: post, refLabel: "Speed Post no.", since, closed: !!old, notify: true,
      customerNote: post ? `Speed Post tracking number: ${post}` : null };
  }

  // Only what has happened: "will be dispatched after printing", "once it is granted" haven't yet
  const happened = s.replace(/\b(will|shall|to|yet|not|once|after|until|before)\b[^.,;]{0,40}?\b(dispatch\w*|print\w*|grant\w*|issued?)\b/g, "");

  if (/\b(refus|reject|cancel|impound)\w*|\b(file|application) (has been |is |was )?closed/.test(happened)) {
    return { ...base, outcome: "closed", label: short(message), taskTitle: "Passport application refused or closed",
      taskNote: "Read the message on Passport Seva, tell the customer and change the status in Sahayi." };
  }
  if (/\bon hold\b|\bkept (in|on) hold\b/.test(s)) {
    return { ...base, outcome: "returned", label: short(message), targets: ["on_hold", "resubmit"], taskTitle: "Passport application on hold" };
  }
  if (/adverse|show cause|objection|discrepan|deficien|incomplete|clarification|re-?submi|documents? (is |are )?(required|pending|awaited|short)|(submit|produce|furnish)\b.{0,40}documents?/.test(s)) {
    return { ...base, outcome: "returned", label: short(message), targets: ["resubmit", "on_hold"], taskTitle: "Passport application needs attention" };
  }
  if (/\bprinted\b/.test(happened)) return { ...base, outcome: "running", label: "Printed", targets: ["printed"], movesPending: true };
  if (/\bgranted\b/.test(happened)) return { ...base, outcome: "running", label: "Granted", targets: ["granted"], movesPending: true };
  if (/police verification|\bpvr\b/.test(s) && !/(no|without) police verification|police verification (is )?not (required|needed)/.test(s)) {
    return { ...base, outcome: "running", label: short(message), targets: ["police_verification"], movesPending: true };
  }
  if (/under (review|process|scrutiny)|being processed|in process|pending (for|at|with)/.test(s)) {
    // A file number exists only after the PSK visit
    return { ...base, outcome: "running", label: short(message), targets: ["psk_visited"], movesPending: true };
  }
  return { ...base, outcome: "running", label: short(message), unknown: true };
}

const short = (m) => (m.length > 140 ? `${m.slice(0, 137)}…` : m.replace(/[.\s]+$/, ""));
