// utils/statusLists.js — the statuses an application can have, per service.
//
// A list lives on services.status_list and can be overridden per subcategory
// (subcategories.status_list, NULL = same as the service; a service with no list
// uses DEFAULT_STATUS_LIST). Each item:
//   { key, label, stage, days?, notify? }
// `stage` is what service_tracking.status stores, so reports keep working:
//   pending | in_progress | resubmit | rejected | completed
// (old rows may still say 'paid'; it counts as completed everywhere).
// service_tracking.status_key is the chosen item, current_step its label.
// client/src/utils/statusLists.js mirrors the helpers for the screens.

export const STAGES = ["pending", "in_progress", "resubmit", "rejected", "completed"];

export const STAGE_LABELS = {
  pending: "Pending",
  in_progress: "In progress",
  resubmit: "Action needed",
  rejected: "Follow-up",
  completed: "Completed",
};

export const DEFAULT_STATUS_LIST = [
  { key: "pending", label: "Pending", stage: "pending" },
  { key: "in_progress", label: "In progress", stage: "in_progress" },
  { key: "resubmit", label: "Resubmit", stage: "resubmit" },
  { key: "delayed", label: "Delayed", stage: "rejected" },
  { key: "completed", label: "Completed", stage: "completed" },
];

const MAX_ITEMS = 30;
const MAX_LABEL = 60;

/** Same stage names everywhere: old 'paid' is completed. */
export function normalizeStage(stage) {
  return stage === "paid" ? "completed" : stage;
}

function slug(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "status";
}

/**
 * Validate a list from a request. Returns a clean array, or null for
 * "not set / use the service's (or the default) list". Throws on bad input.
 */
export function normalizeStatusList(raw) {
  if (raw == null || raw === "" || raw === "inherit") return null;
  if (!Array.isArray(raw)) throw new Error("Statuses: send a list");
  if (raw.length === 0) return null;
  if (raw.length > MAX_ITEMS) throw new Error(`Statuses: at most ${MAX_ITEMS}`);

  const seenKeys = new Set();
  const seenLabels = new Set();
  const list = raw.map((item, i) => {
    const label = String(item?.label ?? "").trim().replace(/\s+/g, " ");
    if (!label) throw new Error(`Statuses: status ${i + 1} needs a name`);
    if (label.length > MAX_LABEL) throw new Error(`Statuses: "${label.slice(0, 20)}…" is longer than ${MAX_LABEL} letters`);
    if (seenLabels.has(label.toLowerCase())) throw new Error(`Statuses: "${label}" is in the list twice`);
    seenLabels.add(label.toLowerCase());

    const stage = normalizeStage(item?.stage);
    if (!STAGES.includes(stage)) throw new Error(`Statuses: choose a stage for "${label}"`);

    // keep the key a status already has, so renaming it doesn't lose saved applications
    let key = item?.key ? slug(item.key) : slug(label);
    let n = 2;
    const base = key;
    while (seenKeys.has(key)) key = `${base}_${n++}`;
    seenKeys.add(key);

    const out = { key, label, stage };
    if (item?.days !== undefined && item.days !== null && item.days !== "") {
      const days = parseInt(item.days, 10);
      if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error(`Statuses: expected days for "${label}" must be 1–365`);
      out.days = days;
    }
    if (item?.notify === false) out.notify = false;
    return out;
  });

  if (!list.some((s) => s.stage === "completed")) {
    throw new Error("Statuses: at least one status must be in the Completed stage");
  }
  return list;
}

/** The list that applies: the subcategory's, else the service's, else the default. */
export function resolveStatusList(serviceList, subcategoryList) {
  const pick = (l) => (Array.isArray(l) && l.length ? l : null);
  return pick(subcategoryList) || pick(serviceList) || DEFAULT_STATUS_LIST;
}

export function findStatus(list, key) {
  return key ? list.find((s) => s.key === key) || null : null;
}

/**
 * The status an application is in: its saved key when that is still in the list,
 * else the first status of its stage (old rows, or a status removed from the list).
 */
export function currentStatus(list, key, stage, fallbackLabel) {
  // The saved status, as long as it still matches the row's stage. A stage set outside
  // the status list (the customer app sets 'under_review' or 'cancelled') shows the
  // row's own step text, so a cancelled application never shows "Police verification".
  const l = Array.isArray(list) && list.length ? list : DEFAULT_STATUS_LIST;
  const s = normalizeStage(stage);
  const byKey = findStatus(l, key);
  if (byKey && (!s || byKey.stage === s)) return byKey;
  const byStage = s ? l.find((item) => item.stage === s) : null;
  if (byStage) return byStage;
  if (s && !STAGES.includes(s)) {
    return { key: null, label: fallbackLabel || s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), stage: s };
  }
  if (byKey) return byKey;
  return l[0];
}

/** The first status in a stage, or null when the list has none. */
export function statusForStage(list, stage) {
  const s = normalizeStage(stage);
  return list.find((item) => item.stage === s) || null;
}

/**
 * Progress bar: completed = 100; statuses on the main path (pending / in progress)
 * count up by position; side statuses (resubmit, follow-up) keep `fallback`.
 */
export function progressFor(list, key, fallback = 0) {
  const item = findStatus(list, key);
  if (!item) return fallback;
  if (item.stage === "completed") return 100;
  const path = list.filter((s) => s.stage === "pending" || s.stage === "in_progress");
  const i = path.findIndex((s) => s.key === key);
  if (i < 0) return fallback || 25;
  return Math.max(5, Math.round(((i + 1) / (path.length + 1)) * 100));
}

/** Forward only: the main path is the list up to its first "completed" status; the rest are side statuses. */
export function shouldMove(list, fromItem, toItem) {
  if (!toItem || fromItem?.key === toItem.key) return false;
  if (fromItem?.stage === "completed") return false;
  const doneAt = list.findIndex((s) => s.stage === "completed");
  const main = doneAt >= 0 ? list.slice(0, doneAt + 1) : list;
  const fromIdx = main.findIndex((s) => s.key === fromItem?.key);
  const toIdx = main.findIndex((s) => s.key === toItem.key);
  if (toIdx < 0) return true; // a side status, e.g. documents to resubmit
  if (fromIdx < 0) return true; // coming back from a side status
  return toIdx > fromIdx;
}

/** True when the application has been in this status longer than its expected days. */
export function isOverdue(item, changedAt, now = new Date()) {
  if (!item?.days || !changedAt || item.stage === "completed") return false;
  const since = new Date(changedAt).getTime();
  if (Number.isNaN(since)) return false;
  return now.getTime() - since > item.days * 86400000;
}

/**
 * Give a just-created tracking row its first status from its service's list
 * (the first status of the stage it was created in) and a history row.
 * `db` is a pg client inside the caller's transaction.
 */
export async function setInitialStatus(db, trackingId, { changedBy = null, source = "staff" } = {}) {
  const { rows } = await db.query(
    `SELECT st.status, s.status_list AS service_list, sc.status_list AS sub_list
       FROM service_tracking st
       JOIN service_entries se ON se.id = st.service_entry_id
       LEFT JOIN services s ON s.id = se.category_id
       LEFT JOIN subcategories sc ON sc.id = se.subcategory_id
      WHERE st.id = $1`,
    [trackingId]
  );
  if (!rows.length) return null;
  const list = resolveStatusList(rows[0].service_list, rows[0].sub_list);
  const item = statusForStage(list, rows[0].status) || list[0];
  await db.query(
    `UPDATE service_tracking
        SET status = $2::text, status_key = $3, current_step = $4, status_changed_at = NOW(),
            progress = CASE WHEN $2::text = 'completed' THEN 100 ELSE progress END
      WHERE id = $1`,
    [trackingId, item.stage, item.key, item.label.slice(0, 100)]
  );
  await db.query(
    `INSERT INTO service_tracking_status_history
       (service_tracking_id, to_key, to_label, stage, source, changed_by)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [trackingId, item.key, item.label, item.stage, source, changedBy ? parseInt(changedBy, 10) || null : null]
  );
  return item;
}

/**
 * Fields the screens need for one tracking row.
 * row: { status, status_key, status_changed_at, service_status_list, sub_status_list }
 */
export function describeStatus(row) {
  const list = resolveStatusList(row.service_status_list, row.sub_status_list);
  const item = currentStatus(list, row.status_key, row.status, row.current_step);
  return {
    status_list: list,
    status_key: item.key,
    status_label: item.label,
    status_days: item.days || null,
    status_changed_at: row.status_changed_at || null,
    overdue: isOverdue(item, row.status_changed_at || row.updated_at),
  };
}
