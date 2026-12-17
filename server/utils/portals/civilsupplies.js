// Ration cards (Civil Supplies): "Open on Civil Supplies", read by the Sahayi Portal Helper.
// The department's Application Status page asks for a CAPTCHA on every check, so Sahayi never
// checks it by itself. Staff open it from Sahayi; the extension fills in the number, staff type
// the CAPTCHA, and the extension reads the status and the approved date and reports them back.
// Never the ration card number, which is on that page too.
//
// The page has two kinds of application, "E Service" and "Card Conversion". The result page of a
// card conversion hasn't been seen yet, so those only get a link: staff change the status by hand.

export const label = "Civil Supplies";
export const numberHint = "Civil Supplies application number (usually 8 digits)";
export const kind = "link"; // no check(): the CAPTCHA needs a person
export const recheckDays = 7; // not looked at for this long: staff get a reminder task
export const quietWhenOld = true; // an approval found days later doesn't message the customer

const PAGE = "https://etso.civilsupplieskerala.gov.in/index.php/c_check_appl_status";

export const cleanNumber = (n) => String(n || "").trim().replace(/[\s/-]/g, "");

/** An application number: 8 digits in every one seen (18777577), with some room for others. */
export const numberOk = (n) => /^\d{7,10}$/.test(cleanNumber(n));

export const isConversion = (subcategoryName) => /conver(sion|t)/i.test(String(subcategoryName || ""));

/** Can the extension read this application's result? */
export const readable = (subcategoryName) => !isConversion(subcategoryName);

export function linkFor(number, subcategoryName) {
  const direct = numberOk(number) && !isConversion(subcategoryName);
  return {
    url: PAGE, direct, certificate: null, conversion: isConversion(subcategoryName),
    ...(direct ? { applNo: cleanNumber(number), numberKind: "eservice", numberLabel: "application number" } : {}),
  };
}

/** "15-12-2026" or "15/12/2026" → "2026-12-15T00:00:00" */
function toIso(d) {
  const m = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(String(d || "").trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}T00:00:00` : null;
}

/**
 * The page's status word → a portal result. Seen on real applications: Received, Pending
 * for Approval, Returned, Rejected, Approved. Only exactly these count; any other wording is shown and changes nothing.
 * extra.date is the Approved Date, the only date the page gives for a status.
 */
export function parseStatus(text, extra = {}) {
  const status = String(text || "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!status) return { ok: false, error: "unexpected", message: "No status on the Civil Supplies page" };
  const base = { ok: true, status, stage: null, holder: null, ref: null, since: null, steps: [], closed: false };
  switch (status.toLowerCase()) {
    case "received":
    case "pending for approval":
      return { ...base, outcome: "running", label: status, movesPending: true };
    case "returned":
      return { ...base, outcome: "returned", label: "Returned" };
    case "rejected":
      return {
        ...base, outcome: "returned", rejected: true, closed: true, label: "Rejected",
        taskTitle: "Ration card application rejected",
        taskNote: "The page doesn't say why: ask the Taluk Supply Office, tell the customer, and apply again if it can be corrected.",
      };
    case "approved":
      return { ...base, outcome: "approved", closed: true, label: "Approved", since: toIso(extra.date) };
    default:
      return { ...base, outcome: "running", label: status, unknown: true };
  }
}
