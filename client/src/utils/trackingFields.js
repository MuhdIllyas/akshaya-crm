// Tracking fields: details a service needs to follow an application up
// (date of birth, file number…). Mirrors server/utils/trackingFields.js.
// The "application_number" field is the application's own application number.

export const FIELD_TYPES = ['text', 'number', 'date', 'select', 'email', 'phone'];
export const FIELD_TYPE_LABELS = {
  text: 'Text', number: 'Number', date: 'Date', select: 'Choice', email: 'Email', phone: 'Phone',
};
export const REQUIRED_LABELS = {
  '': 'Optional',
  entry: 'Required at entry',
  tracking: 'Required before tracking',
};
export const REQUIRED_HINTS = {
  '': 'Staff can fill it whenever they have it.',
  entry: 'The service entry can\'t be saved without it.',
  tracking: 'The status can\'t be changed until it is filled.',
};
export const APPLICATION_NUMBER = 'application_number';

/** The service's fields, plus (or replaced by) the sub-category's. */
export function resolveFields(serviceFields, subFields) {
  const out = new Map();
  for (const list of [serviceFields, subFields]) {
    if (!Array.isArray(list)) continue;
    for (const f of list) if (f?.key) out.set(f.key, f);
  }
  return [...out.values()];
}

/** values: { key: value } including application_number. */
export const valueOf = (field, values) => {
  const v = values?.[field.key];
  return v === undefined || v === null ? '' : String(v);
};

/** Required fields still empty. when = 'entry' checks only fields required at entry. */
export function missingFields(fields, values, when = 'tracking') {
  return (fields || []).filter((f) => {
    if (!f.required) return false;
    if (when === 'entry' && f.required !== 'entry') return false;
    return !valueOf(f, values).trim();
  });
}

/** Values of a tracking row for the inputs: its saved values plus its application number. */
export const rowValues = (row) => ({
  ...(row?.tracking_values || row?.trackingValues || {}),
  [APPLICATION_NUMBER]: row?.application_number ?? row?.applicationNumber ?? '',
});

/** Show a saved value: dates as 14 Dec 1990. */
export function displayValue(field, value) {
  if (!value) return '';
  if (field.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const d = new Date(`${value}T00:00:00`);
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  return value;
}
