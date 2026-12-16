// Food licences and registrations (FSSAI's FoSCoS site): "Open on FSSAI", read by the Sahayi
// Portal Helper. The Track Application page opens directly but asks for a CAPTCHA on every check,
// so Sahayi never checks it by itself: staff open it from Sahayi, the extension fills in the
// reference number, staff type the CAPTCHA, and the extension reports the status and the Last
// Updated Date. Never the company's name or address, which are on that page too.

export const label = "FSSAI";
export const kind = "link"; // no check(): the CAPTCHA needs a person
export const recheckDays = 3; // not looked at for this long: staff get a reminder task (a query has a deadline)
export const missingNumberDays = 1; // entered this long ago without a usable number: staff get a task
export const numberHint = "17-digit FSSAI Application Reference No. (the licence number on a certificate has 14)";
export const quietWhenOld = true; // a certificate found days later doesn't message the customer

const PAGE = "https://foscos.fssai.gov.in/view-application";

export const cleanNumber = (n) => String(n || "").trim().replace(/[\s/-]/g, "");

/** An Application Reference No.: 17 digits (30261207128414719). A licence or registration number has 14. */
export const numberOk = (n) => /^\d{17}$/.test(cleanNumber(n));

/** Annual returns and training have no application to track. */
export const appliesTo = (subcategoryName) => !/annual\s*return|training|fostac/i.test(String(subcategoryName || ""));

export function linkFor(number) {
  const direct = numberOk(number);
  return {
    url: PAGE, direct, certificate: null,
    ...(direct ? { applNo: cleanNumber(number), numberKind: "reference", numberLabel: "Application Reference No." } : {}),
  };
}

/** "15-12-2026" or "15/12/2026" → "2026-12-15T00:00:00" */
function toIso(d) {
  const m = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(String(d || "").trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}T00:00:00` : null;
}

// Messages about the check itself, never about the application
const NOT_A_STATUS = /captcha|^invalid\b|no (record|data|application)s? (found|available)|not found|does not exist|try again|session (has )?(expired|timed? ?out)/i;

/**
 * The page's "Status of Application" → a portal result.
 * Seen on real applications (2026-12-16): Registration Certificate issued, License Issued,
 * "Stage 1: Processing to be initiated", "Stage 2: Document Scrutinization", "Approval pending by
 * initial Authority for change of Authority". The page's own code also has "Stage 3: Inspection",
 * followed by how far the inspection is in square brackets. The others come from the centre's list of FoSCoS
 * statuses, so they are matched by their main word. Anything else is shown and changes nothing.
 * extra.date is the Last Updated Date. The customer is messaged only when the certificate is issued.
 */
export function parseStatus(text, extra = {}) {
  const status = String(text || "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!status) return { ok: false, error: "unexpected", message: "No status on the FSSAI page" };
  if (NOT_A_STATUS.test(status)) {
    return { ok: false, error: "not_a_status", message: `FSSAI showed "${status}" instead of a status, so nothing was changed. Check it again.` };
  }
  const s = status.toLowerCase();
  const since = toIso(extra.date);
  const updated = since ? `FSSAI last updated it on ${extra.date.trim().replace(/\//g, "-")}. ` : "";
  const base = { ok: true, status, label: status, stage: null, holder: null, ref: null, since, steps: [], closed: false };
  const running = { ...base, outcome: "running", movesPending: true, notify: false };

  // The whole wording, so "to be issued" or "not issued" never counts
  if (/^((central|state) )?(licen[sc]e|registration)( certificate)? issued\.?$/.test(s)) {
    return { ...base, outcome: "approved", closed: true };
  }
  // The customer's reply to a query is back with the officer ("Resubmitted Application")
  if (/\bre-?submitted\b/.test(s)) return running;
  if (/\breverted\b/.test(s)) {
    return {
      ...base, outcome: "returned", notify: false,
      taskTitle: "FSSAI sent the application back",
      taskNote: `${updated}Log in to FoSCoS to see what is missing, get it from the customer and reply within 30 days of the query. `
        + "Without a reply FSSAI can reject the application automatically.",
    };
  }
  if (/\brejected\b/.test(s)) {
    return {
      ...base, outcome: "closed", stage: "rejected", closed: true,
      taskTitle: "FSSAI application rejected",
      taskNote: `${updated}Check the remarks on FoSCoS and tell the customer. A new application may be needed; `
        + "if it was rejected automatically for not replying in time, an appeal may be possible within 15 days. "
        + "Then update the application in Sahayi.",
    };
  }
  if (/\bincomplete\b/.test(s)) {
    return {
      ...base, outcome: "closed", stage: "incomplete", // not closed: it can still be submitted
      taskTitle: "FSSAI application not submitted yet",
      taskNote: "The form is still a draft or the fee is not paid. Complete it on FoSCoS and pay the fee, or FSSAI won't look at it.",
    };
  }
  if (/\binspection\b/.test(s)) {
    // "Stage 3: Inspection [Inspection report submitted]": the visit is over. Not "report not submitted".
    if (/\b(report|submitted|completed|done)\b/.test(s) && !/\b(not|yet|pending|to be|awaited)\b/.test(s)) return running;
    return {
      ...running,
      inform: {
        key: "inspection", title: "FSSAI inspection coming",
        note: "Tell the customer that a Food Safety Officer will visit, and to keep the premises and documents ready.",
      },
    };
  }
  if (/^stage \d+\b|\bprocessing\b.*\binitiated\b|\bunder (document )?(scrutin|process)|\bscrutin|\bapproval pending\b|\bpending (for )?approval\b/.test(s)) {
    return running;
  }
  return { ...base, outcome: "running", unknown: true, notify: false };
}
