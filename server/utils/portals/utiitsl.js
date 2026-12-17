// PAN cards (UTIITSL): "Open on UTIITSL", read by the Sahayi Portal Helper.
// UTIITSL's "Track PAN card" page needs the coupon number, the date of birth and a CAPTCHA on
// every check, so Sahayi never checks it by itself. Staff open it from Sahayi; the extension fills
// in the number and date, staff type the CAPTCHA, and the extension reads the status sentence and
// reports it back. Never the name, the PAN or the (masked) email address on that page.
//
// PAN applications made through Protean (formerly NSDL) have a 15-digit acknowledgement number
// instead: for those the button opens Protean's page, and staff change the status by hand.

export const label = "UTIITSL";
export const numberHint = "UTIITSL coupon number (a letter and 9 digits) or Protean number (15 digits)";
/** A number staff may rightly save, though only coupon numbers can be opened on UTIITSL. */
export const numberLooksOk = (n) => numberOk(n) || isProtean(n);
export const kind = "link"; // no check(): the CAPTCHA needs a person

const PAGE = "https://www.trackpan.utiitsl.com/PANONLINE/forms/TrackPan/trackApp";
const PROTEAN_PAGE = "https://tin.tin.proteantech.in/pantan/StatusTrack.html";

/** The coupon number as the page takes it. Its result page shows "U -U123456789": drop the "U -". */
export function cleanNumber(n) {
  const s = String(n || "").trim().toUpperCase().replace(/[\s/-]/g, "");
  return /^U[A-Z]\d{9}$/.test(s) ? s.slice(1) : s;
}

/** A UTIITSL coupon number: a letter and 9 digits. */
export const numberOk = (n) => /^[A-Z]\d{9}$/.test(cleanNumber(n));
const isProtean = (n) => /^\d{15}$/.test(cleanNumber(n));

/** An Instant PAN comes from the Income Tax site: neither page knows it. */
export const appliesTo = (subcategoryName) => !/instant/i.test(String(subcategoryName || ""));

/** "1990-05-23" (or "23/05/1990", "23-05-1990") → "23/05/1990", as the page takes it; else null. */
function pageDate(value) {
  const s = String(value || "").trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const dmy = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(s);
  return dmy ? `${dmy[1]}/${dmy[2]}/${dmy[3]}` : null;
}

export function linkFor(number, _subcategoryName, values = {}) {
  if (isProtean(number)) return { url: PROTEAN_PAGE, direct: false, site: "Protean", certificate: null };
  const ok = numberOk(number);
  const dob = pageDate(values?.date_of_birth);
  return {
    url: PAGE, direct: ok && !!dob, certificate: null, missing: ok && !dob ? "date_of_birth" : null,
    ...(ok && dob ? { applNo: cleanNumber(number), numberKind: "coupon", numberLabel: "coupon number and date of birth", dob } : {}),
  };
}

const dmyToIso = (d) => {
  const m = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(d || "");
  return m ? `${m[3]}-${m[2]}-${m[1]}T00:00:00` : null;
};

/**
 * UTIITSL's status sentence → a portal result. Seen so far:
 *   "YOUR APPLICATION IS PROCESSED SUCCESSFULLY PAN CARD DISPATCHED THROUGH REGISTERED POST VIDE
 *    CONSIGNMENT NO … ON dd/mm/yyyy . YOUR E-PAN CARD HAS BEEN SENT SUCCESSFULLY TO …"
 * Anything not recognised is kept and shown, and changes nothing.
 */
export function parseStatus(text) {
  const message = String(text || "").replace(/\S+@\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!message) return { ok: false, error: "unexpected", message: "No status on the UTIITSL page" };
  const s = message.toLowerCase();
  const base = { ok: true, status: message, stage: null, holder: null, ref: null, since: null, steps: [] };
  if (/\bno (matching |such )?(records?|data|details?)\b|not found|invalid (coupon|application|date|pan)/.test(s)) {
    return { ok: false, error: "not_found", message: "UTIITSL didn't find this application. Check the coupon number and date of birth. A new application may not be in their system yet." };
  }
  // The card came back from the post office: the application itself is fine
  if (/undeliver|not delivered|returned (back )?(by|from) (the )?(post|courier)|\brto\b/.test(s)) {
    return { ...base, outcome: "closed", closed: false, label: "PAN card came back undelivered",
      taskTitle: "PAN card came back undelivered",
      taskNote: "The post office returned the PAN card. Check the address with the customer and ask UTIITSL to send it again." };
  }
  // "On hold" / "Withheld from processing": documents missing or details that don't match
  if (/objection|discrepan|mismatch|reject|re-?submit|deficien|incomplete|\bhold\b|withheld|returned/.test(s)) {
    return { ...base, outcome: "returned", closed: false, label: short(message) };
  }
  // Only what has happened: "will be dispatched" or "not yet dispatched" is not finished
  const happened = s.replace(/\b(will|shall|to|yet|not)( yet| shortly)?( be| been)?( shortly)? (dispatched|delivered|printed|allotted|generated|sent)/g, "");
  if (/dispatched|delivered/.test(happened)) {
    const no = (/consignment (?:no|number)\.?\s*:?\s*([a-z0-9]{8,20})/i.exec(message) || [])[1] || null;
    const on = (/(?:dispatched|delivered).*?\bon (\d{2}[/-]\d{2}[/-]\d{4})/i.exec(message) || [])[1] || null;
    return { ...base, outcome: "approved", closed: true, ref: no, since: dmyToIso(on),
      label: `PAN card ${/delivered/.test(happened) ? "delivered" : "dispatched"}${no ? `, post tracking no. ${no}` : ""}` };
  }
  // Printed (or allotted, or the e-PAN sent) counts as completed too: the PAN exists by then
  // (the centre's decision, 2026-12-15). Not closed: the card is still on its way.
  const made = /\bprinted\b/.test(happened) ? "PAN card printed, not dispatched yet"
    : /\b(allotted|generated)\b/.test(happened) ? "PAN generated"
    : /e-?pan\b.*\bsent\b/.test(happened) ? "e-PAN sent" : null;
  if (made) return { ...base, outcome: "approved", closed: false, label: made };
  if (/under process|in process|in progress|being processed|under (verification|scrutiny|printing)|received|inward|pending|will be|sent to (the )?(itd|income tax)/.test(s)) {
    return { ...base, outcome: "running", closed: false, label: "Under process at UTIITSL", movesPending: true };
  }
  return { ...base, outcome: "running", closed: false, label: short(message), unknown: true };
}

/** A long capital-letters sentence → something readable on a card. */
function short(message) {
  const t = message.replace(/[.\s]+$/, "");
  const calm = t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase().replace(/\bpan\b/gi, "PAN") : t;
  return calm.length > 120 ? `${calm.slice(0, 117)}…` : calm;
}
