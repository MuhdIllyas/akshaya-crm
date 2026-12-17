// Tracking fields: the details a service needs to follow an application up
// (date of birth, file number, certificate type, …). Set per service in
// Service Management; a sub-category adds its own fields to the service's
// (a field with the same key replaces the service's one).
//
// A field:
//   { key, label, type, required, options?, hint? }
//   type      text | number | date | select | email | phone
//   required  "entry"    — the service entry can't be saved without it
//             "tracking" — the status can't be changed until it is filled
//             null       — optional
//
// The key "application_number" is special: its value lives in
// service_tracking.application_number (so search and the portal agents find
// it), and the field only sets its label and whether it is required.
// Every other value is kept in service_tracking.tracking_values (JSONB).

export const FIELD_TYPES = ["text", "number", "date", "select", "email", "phone"];
export const REQUIRED_WHEN = ["entry", "tracking"];
export const APPLICATION_NUMBER = "application_number";
const MAX_FIELDS = 20;
const MAX_VALUE = 200;

function slug(text) {
  return (
    String(text || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "field"
  );
}

/** Check and clean a field list from the editor. Throws Error with a message for staff. */
export function normalizeFieldList(input) {
  if (input === null) return null; // null = no own list
  if (!Array.isArray(input)) throw new Error("Tracking details: expected a list");
  if (input.length > MAX_FIELDS) throw new Error(`Tracking details: at most ${MAX_FIELDS} fields`);
  const keys = new Set();
  const labels = new Set();
  return input.map((raw, i) => {
    const label = String(raw?.label || "").trim().slice(0, 60);
    if (!label) throw new Error(`Tracking details: field ${i + 1} needs a name`);
    const lower = label.toLowerCase();
    if (labels.has(lower)) throw new Error(`Tracking details: "${label}" is in the list twice`);
    labels.add(lower);

    let key = raw?.key ? slug(raw.key) : slug(label);
    if (raw?.isApplicationNumber || key === APPLICATION_NUMBER) key = APPLICATION_NUMBER;
    let base = key;
    for (let n = 2; keys.has(key); n++) key = `${base}_${n}`;
    if (key !== base && base === APPLICATION_NUMBER) throw new Error("Tracking details: only one field can be the application number");
    keys.add(key);

    const type = key === APPLICATION_NUMBER ? "text" : FIELD_TYPES.includes(raw?.type) ? raw.type : "text";
    const required = REQUIRED_WHEN.includes(raw?.required) ? raw.required : null;
    const field = { key, label, type, required };
    if (type === "select") {
      const options = [...new Set((Array.isArray(raw.options) ? raw.options : String(raw.options || "").split(","))
        .map((o) => String(o).trim().slice(0, 60))
        .filter(Boolean))].slice(0, 30);
      if (options.length < 2) throw new Error(`Tracking details: "${label}" needs at least two choices`);
      field.options = options;
    }
    const hint = String(raw?.hint || "").trim().slice(0, 120);
    if (hint) field.hint = hint;
    return field;
  });
}

/** The fields that apply: the service's, plus/replaced by the sub-category's. */
export function resolveFields(serviceFields, subFields) {
  const out = new Map();
  for (const list of [serviceFields, subFields]) {
    if (!Array.isArray(list)) continue;
    for (const f of list) if (f?.key) out.set(f.key, f);
  }
  return [...out.values()];
}

/** The value of one field on a tracking row. */
export function valueOf(field, row) {
  if (field.key === APPLICATION_NUMBER) return row?.application_number || "";
  const v = row?.tracking_values?.[field.key];
  return v === undefined || v === null ? "" : String(v);
}

/** Fields still empty that are required now. `when`: "entry" checks entry fields only, "tracking" checks both. */
export function missingFields(fields, row, when = "tracking") {
  return fields.filter((f) => {
    if (!f.required) return false;
    if (when === "entry" && f.required !== "entry") return false;
    return !valueOf(f, row).trim();
  });
}

/** Check one value against its field. Returns the cleaned value ("" = clear) or throws. */
export function cleanValue(field, value) {
  let v = value === null || value === undefined ? "" : String(value).trim();
  if (!v) return "";
  if (v.length > MAX_VALUE) throw new Error(`${field.label}: too long`);
  switch (field.type) {
    case "number":
      if (!/^\d+(\.\d+)?$/.test(v)) throw new Error(`${field.label}: enter a number`);
      break;
    case "date": {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(`${v}T00:00:00Z`).getTime())) {
        throw new Error(`${field.label}: enter a date`);
      }
      break;
    }
    case "select":
      if (!field.options?.includes(v)) throw new Error(`${field.label}: pick one of the choices`);
      break;
    case "email":
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new Error(`${field.label}: enter an email address`);
      break;
    case "phone":
      v = v.replace(/[\s-]/g, "");
      if (!/^\+?\d{6,15}$/.test(v)) throw new Error(`${field.label}: enter a phone number`);
      break;
    default:
      break;
  }
  return v;
}

/**
 * Turn submitted values into what to save, for the fields that exist.
 * Returns { values, applicationNumber, changed } — `values` is the whole new
 * tracking_values object; applicationNumber is undefined when not submitted.
 */
export function applyValues(fields, current, submitted) {
  const values = { ...(current || {}) };
  let applicationNumber;
  const changed = [];
  for (const f of fields) {
    if (!submitted || !Object.prototype.hasOwnProperty.call(submitted, f.key)) continue;
    const v = cleanValue(f, submitted[f.key]);
    if (f.key === APPLICATION_NUMBER) {
      applicationNumber = v || null;
      changed.push(f.label);
      continue;
    }
    const before = values[f.key] ?? "";
    if (v) values[f.key] = v;
    else delete values[f.key];
    if (String(before) !== v) changed.push(f.label);
  }
  return { values, applicationNumber, changed };
}

/** What the API sends with a tracking row. */
export function describeFields(row) {
  const fields = resolveFields(row.service_tracking_fields, row.sub_tracking_fields);
  return {
    tracking_fields: fields,
    tracking_values: row.tracking_values || {},
    missing_fields: missingFields(fields, row).map((f) => f.label),
  };
}

export const missingMessage = (labels) =>
  `Add ${labels.length === 1 ? "this detail" : "these details"} first: ${labels.join(", ")}`;

/**
 * At service entry: save the submitted tracking details on the new tracking row
 * and refuse (status 400) when a field required at entry is empty.
 * `db` is the entry's transaction client.
 */
export async function saveEntryFields(db, trackingId, { categoryId, subcategoryId, values, applicationNumber, label }) {
  const { rows } = await db.query(
    `SELECT s.tracking_fields AS sf, sub.tracking_fields AS bf
       FROM services s LEFT JOIN subcategories sub ON sub.id = $2
      WHERE s.id = $1`,
    [categoryId, subcategoryId || null]
  );
  const fields = resolveFields(rows[0]?.sf, rows[0]?.bf);
  if (!fields.length && !applicationNumber) return;

  const submitted = { ...(values || {}) };
  if (applicationNumber !== undefined && applicationNumber !== null && !(APPLICATION_NUMBER in submitted)) {
    submitted[APPLICATION_NUMBER] = applicationNumber;
  }
  let applied;
  try {
    applied = applyValues(fields, {}, submitted);
  } catch (e) {
    e.status = 400;
    throw e;
  }
  const appNo = applied.applicationNumber !== undefined
    ? applied.applicationNumber
    : (applicationNumber ? String(applicationNumber).trim() || null : null);
  const row = { tracking_values: applied.values, application_number: appNo };
  const missing = missingFields(fields, row, "entry");
  if (missing.length) {
    const err = new Error(`${label ? `${label}: ` : ""}${missingMessage(missing.map((f) => f.label))}`);
    err.status = 400;
    throw err;
  }
  if (appNo) {
    const dup = await db.query(
      `SELECT 1 FROM service_tracking WHERE application_number = $1 AND id <> $2 LIMIT 1`,
      [appNo, trackingId]
    );
    if (dup.rows.length) {
      const err = new Error(`Application number ${appNo} is already on another application`);
      err.status = 400;
      throw err;
    }
  }
  await db.query(
    `UPDATE service_tracking
        SET tracking_values = $2::jsonb,
            application_number = COALESCE($3, application_number)
      WHERE id = $1`,
    [trackingId, JSON.stringify(applied.values), appNo]
  );
}
