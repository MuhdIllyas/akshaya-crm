// K-SMART (Kerala local bodies) public file tracking.
// The public "File Tracking" page asks this API; no login, no CAPTCHA:
//   GET https://api.ksmart.lsgkerala.gov.in/file-management-services/files/v2/file-tracker?applicationNumber=…
// It answers with the file's status (RUNNING / CLOSED), its stage (APPLIED, ENQUIRY,
// RETURN_TO_CITIZEN, APPROVED…), the seat holding it and a log of every move.
// We keep only what staff need: no names (applicant, officers) are kept.

const API = "https://api.ksmart.lsgkerala.gov.in/file-management-services/files/v2/file-tracker";
const TIMEOUT_MS = 25_000;

export const label = "K-SMART";
export const numberHint = "K-SMART application number (like CRBC-00607006-2026)";

const STAGE_LABELS = {
  APPLIED: "Applied",
  INITIATED: "Being processed",
  INITIATED_FOR_DISPOSAL: "Being processed",
  VERIFIED: "Verified",
  ENQUIRY: "Field enquiry",
  RETURNED: "Back from enquiry",
  RETURN_TO_CUSTODIAN: "Being processed",
  RETURNED_FOR_DISPOSAL: "Being processed",
  ROUTE_CHANGE: "Moved to another section",
  RECOMMENDED_FOR_AUTHORIZER: "Recommended for approval",
  PERMISSION_GRANTED: "Permission granted",
  RETURN_TO_CITIZEN: "Returned to the applicant",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CLOSED: "Closed",
};

export const stageLabel = (stage) =>
  STAGE_LABELS[stage] || String(stage || "").toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) || "Unknown";

/** A number worth asking K-SMART about (inward / application number like CRBC-00607006-2026 or 7666629-2026). */
export function numberOk(n) {
  const s = String(n || "").trim();
  return /^[A-Za-z0-9][A-Za-z0-9-]{4,39}$/.test(s) && /\d{4,}/.test(s) && !/^n\/?a$/i.test(s);
}

/**
 * @returns {Promise<{ok: true, outcome, status, stage, label, closed, holder, ref, since, steps}
 *                  | {ok: false, error: 'not_found'|'unreachable'|'unexpected', message}>}
 */
export async function check(number) {
  const n = String(number).trim();
  let res, text;
  try {
    res = await fetch(`${API}?applicationNumber=${encodeURIComponent(n)}`, {
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; AkshayaSahayi/1.0)" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    text = await res.text();
  } catch (err) {
    return { ok: false, error: "unreachable", message: "Could not reach K-SMART. Will try again." };
  }

  let j = null;
  try { j = JSON.parse(text); } catch { /* not JSON */ }

  if (!res.ok) {
    const msg = JSON.stringify(j || text || "").slice(0, 300);
    if (res.status === 400 && /invalid/i.test(msg)) {
      return { ok: false, error: "not_found", message: `K-SMART doesn't know application number ${n}. Check the number.` };
    }
    return { ok: false, error: "unreachable", message: `K-SMART answered with an error (${res.status}). Will try again.` };
  }
  if (!j || typeof j !== "object" || !j.status) {
    return { ok: false, error: "unexpected", message: "K-SMART's answer looked different from usual. Check it on K-SMART." };
  }

  const status = String(j.status).toUpperCase(); // RUNNING | CLOSED
  const stage = String(j.stage || "").toUpperCase();
  const logs = Array.isArray(j.fileActionLogs) ? j.fileActionLogs : [];
  const closed = status === "CLOSED";
  const outcome = closed
    ? (stage === "APPROVED" ? "approved" : "closed")
    : (stage === "RETURN_TO_CITIZEN" ? "returned" : "running");

  // When the file reached its current stage (the last move into it)
  let since = null;
  for (let i = logs.length - 1; i >= 0; i--) {
    if (String(logs[i]?.stage || "").toUpperCase() !== stage) break;
    since = logs[i]?.actionTakenDate || logs[i]?.fileReceivedDate || since;
  }
  since = since || j.currentUserFileReceivedAt || j.fileDate || null;

  return {
    ok: true,
    outcome,
    status,
    stage,
    label: closed && stage === "APPROVED" ? "Approved" : stageLabel(stage),
    closed,
    holder: closed ? null : (String(j.currentUser?.designation || "").trim() || null), // the seat, e.g. "Senior Clerk" (no names)
    ref: j.fileNo || null,                                           // K-SMART's own file number
    since: since ? String(since).slice(0, 19) : null,
    steps: logs.slice(-12).map((l) => ({
      stage: String(l?.stage || "").toUpperCase(),
      label: stageLabel(String(l?.stage || "").toUpperCase()),
      at: l?.actionTakenDate ? String(l.actionTakenDate).slice(0, 19) : null,
      role: l?.fileReceivedDesignation || null,
    })),
  };
}
