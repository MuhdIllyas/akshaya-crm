// Encumbrance certificates and certified copies (Registration Department): "Open on PEARL", read
// by the Sahayi Portal Helper. One status page covers both. It asks for a CAPTCHA on every check,
// so Sahayi never checks it by itself: staff open it from Sahayi, the extension fills in the
// number, staff type the CAPTCHA, and the extension reports the status.
//
// The status page only opens from PEARL's home page, so the link goes there and the extension
// clicks through to it. PEARL gives no date with a status, so an issued certificate always
// messages the customer, however long ago it was issued.

export const label = "PEARL";
export const kind = "link"; // no check(): the CAPTCHA needs a person
export const recheckDays = 3; // not looked at for this long: staff get a reminder task
export const missingNumberDays = 1; // entered this long ago without a usable number: staff get a task
export const numberHint = "PEARL transaction ID (P and 8 digits)";

const PAGE = "https://pearl.registration.kerala.gov.in/";

export const cleanNumber = (n) => String(n || "").trim().toUpperCase().replace(/[\s/-]/g, "");

/** A transaction ID: "P" and 8 digits in every one seen (P40163621), with some room for others. */
export const numberOk = (n) => /^P\d{7,9}$/.test(cleanNumber(n));

export function linkFor(number) {
  const direct = numberOk(number);
  return {
    url: PAGE, direct, certificate: null,
    ...(direct ? { applNo: cleanNumber(number), numberKind: "transaction", numberLabel: "transaction ID" } : {}),
  };
}

// The page shows its own messages where the status goes, such as "Correctly Enter The Characters
// Shown" for a wrong CAPTCHA. Those say nothing about the application, so they are never saved.
const NOT_A_STATUS = /characters\s+(as\s+)?shown|captcha|verification code|^invalid\b|does not exist|retry after|try again|session (has )?(expired|timed? ?out)/i;

/**
 * The page's status → a portal result. Seen on real applications: Accepted in Office, Certificate
 * Generated (nothing to download yet), Certificate Issued (with a download link), Additional
 * Details Required. Only exactly these count; any other wording is shown and changes nothing.
 * The customer is messaged only when the certificate is issued.
 */
export function parseStatus(text) {
  const status = String(text || "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!status) return { ok: false, error: "unexpected", message: "No status on the PEARL page" };
  if (NOT_A_STATUS.test(status)) {
    return { ok: false, error: "not_a_status", message: `PEARL showed "${status}" instead of a status, so nothing was changed. Check it again.` };
  }
  const base = { ok: true, status, stage: null, holder: null, ref: null, since: null, steps: [], closed: false };
  switch (status.toLowerCase()) {
    case "accepted in office":
    case "certificate generated":
      return { ...base, outcome: "running", label: status, movesPending: true, notify: false };
    case "certificate issued":
      return { ...base, outcome: "approved", closed: true, label: status };
    case "additional details required":
      return {
        ...base, outcome: "returned", label: status, notify: false,
        taskTitle: "More details needed on PEARL",
        taskNote: "Contact the Sub Registrar Office to find out what is missing, then tell the customer.",
      };
    default: // also "Certificate Issued (no download yet)", which the extension adds when PEARL has no link
      return { ...base, outcome: "running", label: status, unknown: true, notify: false };
  }
}
