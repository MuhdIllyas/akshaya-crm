// Linking passport emails to applications by staff: one "person" is all the emails of one
// passport file (a slip, then police verification, then dispatch), so staff decide once.
// Passport numbers are never sent from here: after linking, they are in the status history.

import pool from "../db.js";
import { KIND_LABELS, nameScore, serviceTypeFit } from "./passportEmailParse.js";
import { likelyApplications, candidateView, emailStatus } from "./passportMail.js";
import { resolveStatusList, currentStatus, shouldMove } from "./statusLists.js";

export const LIST_DAYS = 60; // emails not linked by then leave the list (search still finds them)
const SUGGEST_SCORE = 0.5;
const MAX_ROWS = 1000;

const KEY = `COALESCE(UPPER(pe.file_number), 'email:' || pe.id)`;
const HAS_DETAILS = `(pe.file_number IS NOT NULL OR pe.applicant_name IS NOT NULL)`;
const AGE = `COALESCE(pe.received_at, pe.created_at)`;

const COLUMNS = `pe.id, pe.kind, pe.received_at, pe.file_number, pe.applicant_name, pe.service_type, pe.psk,
  pe.visit_date::text AS visit_date, pe.police_station, pe.resubmit, pe.hold_remarks,
  to_char(pe.next_appointment, 'YYYY-MM-DD HH24:MI') AS next_appointment,
  pe.match_state, pe.match_by, pe.candidates, pe.tracking_id, ${KEY} AS key`;

const first = (emails, field) => emails.find((e) => e[field])?.[field] || null;

/** Emails of one file (oldest first) → one person. */
function personOf(emails) {
  const review = emails.filter((e) => e.match_state === "review");
  const state = review.length ? "review" : emails.some((e) => e.match_state === "matched") ? "matched" : "ignored";
  const likely = new Set(review.flatMap((e) => (e.candidates || []).map((c) => c.trackingId)));
  return {
    id: (review[0] || emails[0]).id, // the email staff's decision is made on
    name: first(emails, "applicant_name"),
    fileNumber: first(emails, "file_number"),
    serviceType: first(emails, "service_type"),
    psk: first(emails, "psk"),
    visitDate: first(emails, "visit_date"),
    policeStation: first(emails, "police_station"),
    state,
    likely: likely.size,
    trackingId: emails.find((e) => e.tracking_id)?.tracking_id || null,
    matchBy: emails.find((e) => e.match_by)?.match_by || null,
    linkedTo: first(emails, "linked_to"),
    handledBy: first(emails, "handled_by"),
    emails: emails.map((e) => ({
      id: e.id, kind: e.kind, label: KIND_LABELS[e.kind] || e.kind, receivedAt: e.received_at,
      resubmit: e.resubmit, holdRemarks: e.hold_remarks, nextAppointment: e.next_appointment,
    })),
  };
}

function group(rows) {
  const by = new Map();
  for (const r of rows) by.set(r.key, [...(by.get(r.key) || []), r]);
  return [...by.values()].map(personOf);
}

const newest = (p) => new Date(p.emails[p.emails.length - 1]?.receivedAt || 0).getTime();

export async function passportPeople({ scope, view, q }) {
  const params = [...scope.params];
  const where = [scope.sql, HAS_DETAILS];
  if (q) {
    params.push(`%${q.replace(/[%_\\]/g, "")}%`);
    const n = `$${params.length}`;
    where.push(`${KEY} IN (SELECT ${KEY} FROM passport_emails pe LEFT JOIN service_tracking x ON x.id = pe.tracking_id
      LEFT JOIN service_entries y ON y.id = x.service_entry_id
      WHERE pe.applicant_name ILIKE ${n} OR pe.file_number ILIKE ${n} OR y.customer_name ILIKE ${n})`);
  } else if (view === "linked") where.push(`pe.match_state = 'matched'`);
  else if (view === "ignored") where.push(`pe.match_state = 'ignored'`);
  else if (view === "older") where.push(`pe.match_state = 'review' AND (pe.for_older OR ${AGE} <= NOW() - make_interval(days => ${LIST_DAYS}))`);
  else where.push(`pe.match_state = 'review' AND NOT pe.for_older AND ${AGE} > NOW() - make_interval(days => ${LIST_DAYS})`);

  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT ${COLUMNS}, se.customer_name AS linked_to, rs.name AS handled_by
         FROM passport_emails pe
         JOIN mail_accounts ma ON ma.id = pe.account_id
         LEFT JOIN service_tracking st ON st.id = pe.tracking_id
         LEFT JOIN service_entries se ON se.id = st.service_entry_id
         LEFT JOIN staff rs ON rs.id = pe.resolved_by
        WHERE ${where.join(" AND ")}
        ORDER BY pe.received_at DESC NULLS LAST, pe.id DESC
        LIMIT ${MAX_ROWS}) t
      ORDER BY received_at NULLS FIRST, id`,
    params
  );
  // Those with a likely application first: they take one click
  const people = group(rows).sort((a, b) =>
    (view === "link" && !q ? Number(b.likely > 0) - Number(a.likely > 0) : 0) || newest(b) - newest(a));

  const { rows: [other] } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM passport_emails pe JOIN mail_accounts ma ON ma.id = pe.account_id
      WHERE ${scope.sql} AND NOT ${HAS_DETAILS}`,
    scope.params
  );
  return { people, other: other.n };
}

/** Every email of the same file in the same Gmail, oldest first. */
async function siblings(email) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS}, se.customer_name AS linked_to, rs.name AS handled_by
       FROM passport_emails pe
       LEFT JOIN service_tracking st ON st.id = pe.tracking_id
       LEFT JOIN service_entries se ON se.id = st.service_entry_id
       LEFT JOIN staff rs ON rs.id = pe.resolved_by
      WHERE pe.account_id IS NOT DISTINCT FROM $1 AND ${KEY} = $2
      ORDER BY pe.received_at NULLS FIRST, pe.id`,
    [email.account_id, email.file_number?.toUpperCase() || `email:${email.id}`]
  );
  return rows;
}

export async function passportPerson(email) {
  const rows = await siblings(email);
  const person = personOf(rows);
  let candidates = [];
  if (person.state === "review") {
    const details = {
      applicant_name: person.name, service_type: person.serviceType, visit_date: person.visitDate,
      received_at: rows[0].received_at,
    };
    const ranked = await likelyApplications(pool, details, email.account_centre_id);
    const { rows: no } = await pool.query(
      `SELECT tracking_id FROM passport_email_dismissals WHERE email_key = $1`, [rows[0].key]
    );
    const dismissed = new Set(no.map((r) => r.tracking_id));
    candidates = ranked.filter((c) => !dismissed.has(c.row.id)).map(candidateView);
  }
  return { person, candidates };
}

/** Subjects of the emails with no name or file number. Digits are hidden: a subject may hold a code. */
export async function otherEmails(scope) {
  const { rows } = await pool.query(
    `SELECT REGEXP_REPLACE(COALESCE(NULLIF(TRIM(pe.subject), ''), '(no subject)'), '[0-9]+', '#', 'g') AS subject,
            COUNT(*)::int AS count, MAX(pe.received_at) AS latest
       FROM passport_emails pe JOIN mail_accounts ma ON ma.id = pe.account_id
      WHERE ${scope.sql} AND NOT ${HAS_DETAILS}
      GROUP BY 1 ORDER BY 2 DESC, 3 DESC NULLS LAST LIMIT 100`,
    scope.params
  );
  return rows;
}

/** All waiting emails of the file → "not our customer", or back. Returns how many changed. */
export async function setNotOurs(email, notOurs, staffId) {
  const { rowCount } = await pool.query(
    `UPDATE passport_emails pe
        SET match_state = $3, resolved_by = $4, note = $5
      WHERE pe.account_id IS NOT DISTINCT FROM $1 AND ${KEY} = $2 AND pe.match_state = $6`,
    [email.account_id, email.file_number?.toUpperCase() || `email:${email.id}`,
     notOurs ? "ignored" : "review", notOurs ? staffId : null, notOurs ? "Not our customer" : null,
     notOurs ? "review" : "ignored"]
  );
  return rowCount;
}

/**
 * The waiting passport file that best fits this application (by name, service type and visit date),
 * with the status linking it would set; null when none does or the application has its file number.
 */
export async function suggestionFor(app) {
  if (String(app.tracking_values?.file_number || "").trim()) return null;
  if (["completed", "paid"].includes(app.status)) return null;
  const { rows } = await pool.query(
    `SELECT ${COLUMNS}
       FROM passport_emails pe
       JOIN mail_accounts ma ON ma.id = pe.account_id
      WHERE pe.match_state = 'review' AND pe.file_number IS NOT NULL
        AND (ma.centre_id = $1 OR ma.centre_id IS NULL)
        AND NOT EXISTS (SELECT 1 FROM passport_email_dismissals d WHERE d.tracking_id = $2 AND d.email_key = ${KEY})
        AND COALESCE(pe.visit_date, ${AGE}::date) BETWEEN $3::date - 14 AND $3::date + 120
      ORDER BY pe.received_at NULLS FIRST, pe.id`,
    [app.centre_id, app.id, app.entered_on]
  );
  const best = group(rows)
    .filter((p) => p.name)
    .map((p) => ({
      p, score: nameScore(p.name, app.customer_name) - (serviceTypeFit(p.serviceType, app.sub_name) < 0 ? 0.3 : 0),
    }))
    .filter((x) => x.score >= SUGGEST_SCORE)
    .sort((a, b) => b.score - a.score || newest(b.p) - newest(a.p))[0];
  if (!best) return null;

  // Where the status ends up once all its emails are linked, oldest first
  const list = resolveStatusList(app.service_list, app.sub_list);
  const from = currentStatus(list, app.status_key, app.status, app.current_step);
  let at = from;
  for (const e of rows.filter((r) => r.key === best.p.fileNumber?.toUpperCase())) {
    const to = emailStatus(list, e);
    if (to && shouldMove(list, at, to)) at = to;
  }
  return { ...best.p, status: at.key !== from.key ? at.label : null };
}
