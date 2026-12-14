// Reading passport emails from passport.admin@passportindia.gov.in.
// Pure functions only (no database, no network) so they can be tested on sample text.
//
// Emails we know:
//   - "Acknowledgement Slip": the body only says "Dear Recipient" and gives the file number;
//     the attached Acknowledgement_Slip.pdf has the name, PSK, submission (visit) date,
//     service type and whether documents must be resubmitted.
//   - "Initiation of Police Verification Request(s) for your Passport Application File (No. …)"
//   - "Passport Dispatch Intimation": passport number and Speed Post number.
// Anything else from the sender is kept as "other": matched by file number, status unchanged.

export const PASSPORT_SENDERS = ["passport.admin@passportindia.gov.in"];

// File numbers look like KO5067783741726: two letters (the passport office) + digits
const FILE_NO = /\b([A-Z]{2}\d{10,14})\b/;
const FILE_NO_LABELLED = /File\s*(?:No\.?|Number)\s*[:.]?\s*\(?\s*(?:No\.?\s*)?([A-Z]{2}\d{10,14})\b/i;
const PASSPORT_NO = /Passport\s*(?:No\.?|Number)\s*(?:is)?\s*[:.\-]?\s*([A-Z]\d{7})\b/i;
const SPEED_POST = /\b([A-Z]{2}\d{9}IN)\b/;

/** Which kind of passport email this is, from its subject (and body as a fallback). */
export function classifyPassportEmail(subject = "", text = "") {
  const s = String(subject);
  if (/acknowledg/i.test(s)) return "ack";
  if (/police\s+verification/i.test(s) && /initiat|request/i.test(s)) return "police";
  if (/dispatch/i.test(s)) return "dispatch";
  if (/print/i.test(s)) return "printed";
  if (/grant/i.test(s)) return "granted";
  // Subject didn't say: look at the start of the body
  const b = String(text).slice(0, 600);
  if (/speed\s*post|dispatched/i.test(b)) return "dispatch";
  if (/police\s+verification/i.test(b) && /initiat/i.test(b)) return "police";
  return "other";
}

const clean = (v, max = 120) => {
  const t = String(v ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

const looksLikeName = (v) => {
  const t = clean(v, 100);
  if (!t || t.length < 3) return null;
  if (!/^[A-Za-z][A-Za-z .'-]+$/.test(t)) return null;
  if (/^(recipient|applicant|sir|madam|sir\/madam|user|citizen)$/i.test(t)) return null;
  return t.toUpperCase();
};

/** DD/MM/YYYY → YYYY-MM-DD, or null. */
const ymdFromDmy = (d, m, y) => {
  const dd = Number(d), mm = Number(m), yy = Number(y);
  if (!(dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12 && yy >= 2000 && yy <= 2100)) return null;
  return `${yy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
};

/** The text of the Acknowledgement_Slip.pdf. */
export function parseAckSlip(pdfText) {
  const t = String(pdfText || "").replace(/\r/g, "");
  const lines = t.split("\n").map((l) => l.trim()).filter(Boolean);
  const out = {};

  out.file_number = (t.match(FILE_NO_LABELLED) || t.match(FILE_NO))?.[1]?.toUpperCase() || null;

  const sub = t.match(/Submission\s+Date\s*:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i);
  out.visit_date = sub ? ymdFromDmy(sub[1], sub[2], sub[3]) : null;

  // "Passport Seva Kendra: Malappuram II" (the next line, "Passport Seva Kendra ,Muallim…", is the address)
  out.psk = clean(t.match(/Passport\s+Seva\s+Kendra\s*:\s*([^\n]+)/i)?.[1], 80);

  // "FRESH PASSPORT-Normal Acknowledgement Letter File No.: KO…", then the applicant's name
  const i = lines.findIndex((l) => /Acknowledgement\s+Letter/i.test(l));
  if (i >= 0) {
    out.service_type = clean(lines[i].split(/Acknowledgement\s+Letter/i)[0], 60);
    out.applicant_name = looksLikeName(lines[i + 1]);
  }

  // "Documents Requiring Re-Submission/ Additional Document(s) Required" then "No" or a list
  const r = t.match(/Additional\s+Document\(s\)\s+Required\s*\n\s*([^\n]+)/i);
  out.resubmit = r ? !/^no\b/i.test(r[1].trim()) : null;

  out.police_mode = clean(t.match(/Police\s+Verification\s+Mode\s*\**\s*\n\s*([^\n]+)/i)?.[1], 40);

  // "On Hold Remarks By Granting Officer : HOLD FOR …" (may run over several lines)
  const hold = t.match(/On\s+Hold\s+Remarks[^:\n]*:\s*([\s\S]*?)(?=\n\s*(?:Next\s+Appointment|Reporting|\*|\d{8,}\s*\n)|$)/i);
  out.hold_remarks = clean(hold?.[1], 300);

  // "Next Appointment Date and Time : 03/12/2026 , 09:15 AM Reporting Time : 09:00 AM"
  const next = t.match(/Next\s+Appointment\s+Date(?:\s+and\s+Time)?\s*:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s*,?\s*(\d{1,2}):(\d{2})\s*([AP]M))?/i);
  out.next_appointment = null;
  if (next) {
    const date = ymdFromDmy(next[1], next[2], next[3]);
    if (date) {
      let time = "";
      if (next[4]) {
        let h = Number(next[4]) % 12;
        if (/pm/i.test(next[6])) h += 12;
        time = ` ${String(h).padStart(2, "0")}:${next[5]}`;
      }
      out.next_appointment = `${date}${time}`; // "YYYY-MM-DD HH:MM", India time
    }
  }
  return out;
}

/** Subject + body text of any passport email (the acknowledgement's PDF is read separately). */
export function parseMailText(subject = "", text = "") {
  const all = `${subject}\n${String(text || "").replace(/\r/g, "")}`;
  const out = {};
  out.file_number = (all.match(FILE_NO_LABELLED) || all.match(FILE_NO))?.[1]?.toUpperCase() || null;
  out.passport_number = all.match(PASSPORT_NO)?.[1]?.toUpperCase() || null;
  out.speed_post_number = all.match(SPEED_POST)?.[1]?.toUpperCase() || null;
  out.police_station = clean(all.match(/Police\s+Station\s*[:\-]\s*([A-Za-z][A-Za-z .()-]{2,60})/i)?.[1], 60);
  out.applicant_name =
    looksLikeName(all.match(/Applicant(?:'s)?\s+Name\s*[:\-]\s*([^\n,]+)/i)?.[1]) ||
    looksLikeName(all.match(/\bDear\s+(?:Mr\.?|Ms\.?|Mrs\.?|Shri|Smt\.?)?\s*([A-Za-z][A-Za-z .]{2,60}?)\s*[,\n]/i)?.[1]) ||
    looksLikeName(all.match(/in\s+the\s+name\s+of\s+([A-Za-z][A-Za-z .]{2,60}?)\s*(?:[,.\n]|has|is|with)/i)?.[1]) ||
    null;
  return out;
}

// ── Matching names ────────────────────────────────────────────────────────────

const tokens = (s) => String(s || "").toUpperCase().replace(/[^A-Z ]+/g, " ").split(/\s+/).filter(Boolean);

function lev1(a, b) {
  // true when a and b differ by at most one edit
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function tokenScore(t, u) {
  if (t === u) return 1;
  if (t.length === 1 || u.length === 1) return t[0] === u[0] ? 0.8 : 0; // initials: "P V" for "PARAMB VEETTIL"
  if (t.length >= 4 && u.length >= 4 && lev1(t, u)) return 0.9; // one typo
  if (t.length >= 3 && u.length >= 3 && (t.startsWith(u) || u.startsWith(t))) return 0.7;
  return 0;
}

/**
 * How alike two names are, 0–1. Every word of the shorter name is paired with its best
 * unused word of the longer one; words missing from the shorter name cost a little.
 * "Navaf" vs "NAVAF PARAMB VEETTIL" ≈ 0.8, "Navaf P V" ≈ 0.87, the full name = 1.
 */
export function nameScore(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.length || !B.length) return 0;
  const [short, long] = A.length <= B.length ? [A, B] : [B, A];
  const used = new Set();
  let sum = 0;
  for (const t of short) {
    let best = 0, bj = -1;
    long.forEach((u, j) => {
      if (used.has(j)) return;
      const s = tokenScore(t, u);
      if (s > best) { best = s; bj = j; }
    });
    if (bj >= 0) used.add(bj);
    sum += best;
  }
  return Math.round((0.7 * (sum / short.length) + 0.3 * (sum / long.length)) * 100) / 100;
}

/**
 * Does the slip's service type ("FRESH PASSPORT-Normal", "RE-ISSUE PASSPORT-Tatkaal",
 * "POLICE CLEARANCE CERTIFICATE") fit the application's sub-category name?
 * 1 = fits, -1 = clearly another kind, 0 = can't tell.
 */
export function serviceTypeFit(serviceType, subName) {
  const st = String(serviceType || "").toLowerCase();
  const sub = String(subName || "").toLowerCase();
  if (!st || !sub) return 0;
  const kind = (s) =>
    /police\s*clearance|\bpcc\b/.test(s) ? "pcc"
      : /re-?issue|renew/.test(s) ? "renew"
      : /fresh|\bnew\b/.test(s) ? "fresh"
      : null;
  const a = kind(st), b = kind(sub);
  const tatkalA = /tatka/.test(st), tatkalB = /tatka/.test(sub);
  if (b === null && !tatkalB) return 0; // e.g. "Minor Passport": no opinion
  if (tatkalB && !tatkalA) return -1;
  if (a && b && a !== b) return -1;
  return 1;
}

// Which status of the service's list each email moves the application to
export const STATUS_FOR_KIND = {
  ack: "psk_visited",
  police: "police_verification",
  printed: "printed",
  granted: "granted",
  dispatch: "dispatched",
};

export const KIND_LABELS = {
  ack: "Acknowledgement slip",
  police: "Police verification started",
  printed: "Passport printed",
  granted: "Passport granted",
  dispatch: "Passport dispatched",
  other: "Other passport email",
};
