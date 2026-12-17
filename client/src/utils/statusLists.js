// utils/statusLists.js — mirrors server/utils/statusLists.js for the screens.
//
// Every service has a list of statuses (a subcategory can have its own). Each status
// belongs to a stage; the stage is what reports count, the label is what staff and
// customers read. The server sends each tracking row's list, key and label, so screens
// mostly just display them; these helpers cover colours, the editor and fallbacks.

export const STAGES = ['pending', 'in_progress', 'resubmit', 'rejected', 'completed'];

export const STAGE_LABELS = {
  pending: 'Pending',
  in_progress: 'In progress',
  resubmit: 'Action needed',
  rejected: 'Follow-up',
  completed: 'Completed',
};

// What each stage means, for the editor
export const STAGE_HINTS = {
  pending: 'Not started yet, or waiting to be submitted',
  in_progress: 'Moving along at the office',
  resubmit: 'Customer or staff must fix or send something',
  rejected: 'Stuck, delayed or rejected: follow it up',
  completed: 'Done: issued, delivered or paid',
};

// Tailwind classes per stage (pill, dot, button)
export const STAGE_STYLE = {
  pending:     { bg: 'bg-amber-100',   color: 'text-amber-800',   border: 'border-amber-300',   dot: 'bg-amber-600' },
  in_progress: { bg: 'bg-blue-100',    color: 'text-blue-800',    border: 'border-blue-300',    dot: 'bg-blue-600' },
  resubmit:    { bg: 'bg-orange-100',  color: 'text-orange-800',  border: 'border-orange-300',  dot: 'bg-orange-600' },
  rejected:    { bg: 'bg-rose-100',    color: 'text-rose-800',    border: 'border-rose-300',    dot: 'bg-rose-600' },
  completed:   { bg: 'bg-emerald-100', color: 'text-emerald-800', border: 'border-emerald-300', dot: 'bg-emerald-600' },
};

export const DEFAULT_STATUS_LIST = [
  { key: 'pending', label: 'Pending', stage: 'pending' },
  { key: 'in_progress', label: 'In progress', stage: 'in_progress' },
  { key: 'resubmit', label: 'Resubmit', stage: 'resubmit' },
  { key: 'delayed', label: 'Delayed', stage: 'rejected' },
  { key: 'completed', label: 'Completed', stage: 'completed' },
];

export const normalizeStage = (stage) => (stage === 'paid' ? 'completed' : stage);

export const stageStyle = (stage) => STAGE_STYLE[normalizeStage(stage)] || STAGE_STYLE.pending;

/** The list that applies: the subcategory's, else the service's, else the default. */
export function resolveStatusList(serviceList, subcategoryList) {
  const pick = (l) => (Array.isArray(l) && l.length ? l : null);
  return pick(subcategoryList) || pick(serviceList) || DEFAULT_STATUS_LIST;
}

export function findStatus(list, key) {
  return key && Array.isArray(list) ? list.find((s) => s.key === key) || null : null;
}

/** The status an application is in (its key, else the first of its stage, else the first). */
export function currentStatus(list, key, stage, fallbackLabel) {
  // The saved status, as long as it still matches the row's stage. A stage set outside
  // the status list (the customer app sets 'under_review' or 'cancelled') shows the
  // row's own step text, so a cancelled application never shows 'Police verification'.
  const l = Array.isArray(list) && list.length ? list : DEFAULT_STATUS_LIST;
  const s = normalizeStage(stage);
  const byKey = findStatus(l, key);
  if (byKey && (!s || byKey.stage === s)) return byKey;
  const byStage = s ? l.find((item) => item.stage === s) : null;
  if (byStage) return byStage;
  if (s && !STAGES.includes(s)) {
    return { key: null, label: fallbackLabel || s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()), stage: s };
  }
  if (byKey) return byKey;
  return l[0];
}

/** Statuses on the main path (pending → in progress → completed), in order, for timelines. */
export function mainPath(list) {
  return (list || []).filter((s) => s.stage === 'pending' || s.stage === 'in_progress' || s.stage === 'completed');
}

/** "3 days" / "today" since a date, for "in this status for …". */
export function daysSince(date) {
  if (!date) return null;
  const ms = Date.now() - new Date(date).getTime();
  if (Number.isNaN(ms)) return null;
  const d = Math.floor(ms / 86400000);
  return d <= 0 ? 'today' : d === 1 ? '1 day' : `${d} days`;
}
