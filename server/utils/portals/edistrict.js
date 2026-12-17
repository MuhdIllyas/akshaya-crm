// eDistrict Kerala (revenue certificates): an "Open on eDistrict" link, not an automatic check.
// Its public Track Application page needs only the application number and certificate type,
// but the site sits behind a bot filter that turns away anything but a real browser, so Sahayi
// can't read it from the server. Instead staff open the status in their own browser with one
// click: the link carries the number and the certificate type, worked out from the sub-category.
// With the Sahayi Portal Helper extension (extensions/sahayi-portal-helper), the status shown
// there is read in their browser and reported back (parseStatus, POST /api/portal-agents/report).

export const label = "eDistrict";
export const numberHint = "eDistrict application number (6 to 15 digits)";
export const kind = "link"; // no check(): staff open the status page and update Sahayi themselves

const TRACK_PAGE = "https://edistrict.kerala.gov.in/openSearch.do?openStat=openSearch&lang=en";
const RESULT_PAGE = "https://edistrict.kerala.gov.in/openSearch.do";

// eDistrict's certificate type codes (Track Application → Certificate Services)
export const CERTIFICATES = [
  { code: 2, name: "Caste" },
  { code: 1, name: "Community" },
  { code: 30, name: "Conversion" },
  { code: 20, name: "Dependency" },
  { code: 21, name: "Destitute" },
  { code: 11, name: "Domicile" },
  { code: 22, name: "Family Membership" },
  { code: 5, name: "Identification" },
  { code: 4, name: "Income" },
  { code: 23, name: "Inter-Caste Marriage" },
  { code: 37, name: "Land" },
  { code: 10, name: "Legal Heir" },
  { code: 24, name: "Life" },
  { code: 12, name: "Location" },
  { code: 93, name: "Minority" },
  { code: 6, name: "Nativity" },
  { code: 36, name: "Non-Creamy Layer" },
  { code: 25, name: "Non-Remarriage" },
  { code: 26, name: "One and the Same" },
  { code: 13, name: "Possession" },
  { code: 27, name: "Possession and Non-Attachment" },
  { code: 8, name: "Relationship" },
  { code: 9, name: "Residence" },
  { code: 7, name: "Solvency" },
  { code: 28, name: "Valuation" },
  { code: 29, name: "Widow-Widower" },
];

const squash = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");

// Checked in this order, so the longer names win ("non attachment" before "possession",
// "non creamy" before anything else). Keys are squashed sub-category names.
const MATCHERS = [
  [/nonattach|possessionandnon|posessionandnon/, 27],
  [/creamy/, 36],
  [/remarri/, 25],
  [/intercaste/, 23],
  [/oneandthesame|onesame/, 26],
  [/legalheir|heirship/, 10],
  [/familymember/, 22],
  [/widow/, 29],
  [/poss?ess?ion/, 13],
  [/income/, 4],
  [/community/, 1],
  [/caste/, 2],
  [/nativity/, 6],
  [/domicile/, 11],
  [/relationship/, 8],
  [/dependen/, 20],
  [/destitute/, 21],
  [/conversion/, 30],
  [/identification|identity/, 5],
  [/minority/, 93],
  [/solvency/, 7],
  [/valuation/, 28],
  [/residen/, 9],
  [/location/, 12],
  [/^life|lifecert/, 24],
  [/^land|landcert/, 37],
];

/** The certificate type for a Sahayi sub-category name, or null. */
export function certificateFor(subcategoryName) {
  const s = squash(subcategoryName);
  if (!s) return null;
  const hit = MATCHERS.find(([re]) => re.test(s));
  return hit ? CERTIFICATES.find((c) => c.code === hit[1]) || null : null;
}

/**
 * The "Application Status" text from eDistrict's result page (read by the Sahayi browser
 * extension when staff open it) → a portal result like an automatic check's.
 * Seen so far: "Processing", "Approved", "Resubmitted with new application number".
 */
export function parseStatus(text) {
  const status = String(text || "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!status) return { ok: false, error: "unexpected", message: "No status on the eDistrict page" };
  const s = status.toLowerCase();
  const base = { ok: true, status, stage: null, label: status, holder: null, ref: null, since: null, steps: [] };
  if (/new application number|new appl/.test(s)) {
    return { ...base, outcome: "closed", closed: true,
      taskNote: "It was resubmitted under a new application number: put the new number on this application in Sahayi." };
  }
  if (/reject/.test(s)) return { ...base, outcome: "closed", closed: true };
  if (/cancel|withdraw|closed/.test(s)) return { ...base, outcome: "closed", closed: true };
  if (/approv|issued|signed|generated/.test(s)) return { ...base, outcome: "approved", closed: true };
  if (/return|resubmi|correction|defect|clarif|sent back/.test(s)) return { ...base, outcome: "returned", closed: false };
  return { ...base, outcome: "running", closed: false, movesPending: true };
}

/** eDistrict application numbers are all digits (118047416). */
export function numberOk(n) {
  return /^\d{6,15}$/.test(String(n || "").trim());
}

/**
 * Where "Open on eDistrict" goes: straight to the status when the number and certificate type
 * are known, else the Track Application page to fill in by hand.
 */
export function linkFor(number, subcategoryName) {
  const cert = certificateFor(subcategoryName);
  const n = String(number || "").trim();
  if (!numberOk(n) || !cert) return { url: TRACK_PAGE, direct: false, certificate: cert?.name || null };
  const q = new URLSearchParams({ searchService: "publicSearch", applNo: n, serviceCode: String(cert.code), hiddenServiceType: "RC" });
  return { url: `${RESULT_PAGE}?${q}`, direct: true, certificate: cert.name, applNo: n };
}
