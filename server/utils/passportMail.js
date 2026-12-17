// Passport email reader.
// Every 15 minutes each connected Gmail account is opened READ-ONLY and searched for emails
// from the passport sender only. Each new email is read in memory, a few details are kept
// (utils/passportEmailParse.js), and the email is matched to an application:
//   - by file number when an application already has it (exact),
//   - otherwise, for the acknowledgement slip, by applicant name + visit date + service type.
// A sure match updates the application (file number, status); anything unsure waits for staff.
// Emails are never changed: not deleted, not moved, not marked as read.

import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import pool from "../db.js";
import { unseal } from "./secretBox.js";
import { logActivity } from "./activityLogger.js";
import { AGENTS_START_SQL, followedSql, getAgentsStart } from "./agentsStart.js";
import { closeFollowUps } from "./statusFollowUps.js";
import { resolveStatusList, findStatus, currentStatus, progressFor, shouldMove } from "./statusLists.js";
import { repeatAppointmentReminders, fmtIST } from "./passportReminders.js";
import {
  PASSPORT_SENDERS, STATUS_FOR_KIND, KIND_LABELS,
  classifyPassportEmail, parseAckSlip, parseMailText, nameScore, serviceTypeFit,
} from "./passportEmailParse.js";

const IMAP_HOST = "imap.gmail.com";
const FIRST_LOOK_BACK_DAYS = 45; // first check of a new account
const MAX_NEW_PER_RUN = 100;
const AUTO_MATCH_SCORE = 0.85;
const OLDER_SCORE = 0.6;        // a name this alike is the older application's
const OLDER_FILES_DAYS = 90;    // police and dispatch emails of older applications stop by then
const AUTO_MATCH_LEAD = 0.25; // the best must beat the next by this much

// ── Gmail ─────────────────────────────────────────────────────────────────────

export function friendlyMailError(err) {
  const m = `${err?.responseText || ""} ${err?.message || ""}`;
  if (err?.authenticationFailed || /AUTHENTICATIONFAILED|Invalid credentials|Application-specific password/i.test(m)) {
    return "Gmail refused the app password. Create a new app password and save the account again.";
  }
  if (/IMAP.*disabled|not enabled for IMAP/i.test(m)) return "IMAP is turned off in this Gmail's settings.";
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|timeout/i.test(m)) return "Could not reach Gmail. Will try again.";
  return "Could not read this Gmail: " + (err?.message || "unknown error").slice(0, 160);
}

function imapClient(email, password) {
  return new ImapFlow({
    host: IMAP_HOST,
    port: 993,
    secure: true,
    auth: { user: email, pass: password },
    logger: false,
    socketTimeout: 60_000,
    greetingTimeout: 20_000,
  });
}

/** Signs in and out again, to check an address + app password before saving them. */
export async function testMailLogin(email, password) {
  const client = imapClient(email, password);
  try {
    await client.connect();
  } finally {
    await client.logout().catch(() => {});
  }
}

async function pdfText(buffer) {
  const mod = await import("pdf-parse");
  const PDFParse = mod.PDFParse || mod.default?.PDFParse;
  const parser = new PDFParse({ data: buffer });
  try {
    return (await parser.getText()).text || "";
  } finally {
    await parser.destroy?.().catch?.(() => {});
  }
}

/** What we keep from one email (nothing else of it is stored). */
export async function readEmail(source, fallbackId) {
  const mail = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true });
  const subject = mail.subject || "";
  const text = mail.text || "";
  const kind = classifyPassportEmail(subject, text);
  const details = parseMailText(subject, text);

  if (kind === "ack") {
    const pdf = (mail.attachments || []).find(
      (a) => /pdf/i.test(a.contentType || "") || /\.pdf$/i.test(a.filename || "")
    );
    if (pdf?.content) {
      try {
        const slip = parseAckSlip(await pdfText(pdf.content));
        for (const [k, v] of Object.entries(slip)) if (v !== null && v !== undefined) details[k] = v;
      } catch (err) {
        console.error("[passport mail] could not read the acknowledgement PDF:", err.message);
      }
    }
  }
  return {
    message_id: (mail.messageId || fallbackId).slice(0, 300),
    received_at: mail.date || null,
    subject: subject.slice(0, 300),
    kind,
    ...details,
  };
}

// ── Checking accounts ─────────────────────────────────────────────────────────

/** Checks every active passport account of this organization (or one account). */
export async function checkPassportMail({ accountId = null } = {}) {
  const start = await getAgentsStart();
  const { rows: accounts } = await pool.query(
    `SELECT * FROM mail_accounts
      WHERE purpose = 'passport' AND is_active AND ($1::int IS NULL OR id = $1)
      ORDER BY id`,
    [accountId]
  );
  const summary = { accounts: 0, newEmails: 0, matched: 0, review: 0, errors: [] };
  for (const acc of accounts) {
    // Claim the account so two checks never run on it at once
    const claim = await pool.query(
      `UPDATE mail_accounts SET checking_until = NOW() + INTERVAL '10 minutes'
        WHERE id = $1 AND (checking_until IS NULL OR checking_until < NOW()) RETURNING id`,
      [acc.id]
    );
    if (!claim.rows.length) continue;
    summary.accounts++;
    try {
      const r = await checkAccount(acc, start);
      summary.newEmails += r.newEmails;
      summary.matched += r.matched;
      summary.review += r.review;
      await pool.query(
        `UPDATE mail_accounts SET last_checked_at = NOW(), last_ok_at = NOW(), last_error = NULL, checking_until = NULL WHERE id = $1`,
        [acc.id]
      );
    } catch (err) {
      const msg = friendlyMailError(err);
      summary.errors.push({ email: acc.email, error: msg });
      console.error(`[passport mail] ${acc.email}:`, err.message);
      await pool.query(
        `UPDATE mail_accounts SET last_checked_at = NOW(), last_error = $2, checking_until = NULL WHERE id = $1`,
        [acc.id, msg]
      );
    }
  }
  // Emails still waiting may match now: their application was entered after the email arrived
  try {
    summary.matched += await retryWaiting({ accountId });
  } catch (err) {
    console.error("[passport mail] retrying waiting emails failed:", err.message);
  }
  return summary;
}

const RETRY_DAYS = 60;
const RETRY_MAX = 100;

/**
 * Tries the emails under "To match" again (received in the last 60 days), with the same rules
 * as a new email: exact file number, or for the slip a clear name match. Their list of likely
 * applications is refreshed too. Returns how many were matched.
 */
export async function retryWaiting({ accountId = null } = {}) {
  const { rows } = await pool.query(
    `SELECT pe.*, ma.centre_id AS account_centre_id
       FROM passport_emails pe
       JOIN mail_accounts ma ON ma.id = pe.account_id
      WHERE pe.match_state = 'review'
        AND (pe.file_number IS NOT NULL OR pe.applicant_name IS NOT NULL)
        AND COALESCE(pe.received_at, pe.created_at) > NOW() - make_interval(days => $2)
        AND ($1::int IS NULL OR pe.account_id = $1)
      ORDER BY pe.received_at NULLS FIRST, pe.id
      LIMIT $3`,
    [accountId, RETRY_DAYS, RETRY_MAX]
  );
  let matched = 0;
  for (const email of rows) {
    // An earlier match in this loop may already have matched it (same file number)
    const still = await pool.query(`SELECT 1 FROM passport_emails WHERE id = $1 AND match_state = 'review'`, [email.id]);
    if (!still.rows.length) { matched++; continue; }
    try {
      if ((await autoMatch(email, email.account_centre_id)) === "matched") matched++;
    } catch (err) {
      console.error(`[passport mail] retry of email ${email.id} failed:`, err.message);
    }
  }
  return matched;
}

async function checkAccount(acc, start) {
  const result = { newEmails: 0, matched: 0, review: 0 };
  const startsAt = start ? new Date(`${start}T00:00:00+05:30`) : null;
  if (!startsAt || startsAt > new Date()) return result; // the agents haven't started: nothing to read yet
  const client = imapClient(acc.email, unseal(acc.app_password_enc));
  await client.connect();
  try {
    // "All Mail" finds passport emails even when a Gmail filter archived or labelled them
    const boxes = await client.list();
    const box = boxes.find((b) => b.specialUse === "\\All")?.path || "INBOX";
    const lock = await client.getMailboxLock(box, { readOnly: true }); // read-only: nothing is marked read
    try {
      const lookBack = acc.last_ok_at
        ? new Date(new Date(acc.last_ok_at).getTime() - 3 * 86400_000)
        : new Date(Date.now() - FIRST_LOOK_BACK_DAYS * 86400_000);
      const since = lookBack > startsAt ? lookBack : startsAt; // emails from before are about older applications

      const uids = new Set();
      for (const from of PASSPORT_SENDERS) {
        const found = await client.search({ from, since }, { uid: true });
        (found || []).forEach((u) => uids.add(u));
      }
      if (!uids.size) return result;

      // Which of these were read before (by Message-ID)
      const envelopes = [];
      for await (const msg of client.fetch([...uids].sort((a, b) => a - b), { envelope: true, uid: true }, { uid: true })) {
        const from = (msg.envelope?.from || []).map((f) => String(f.address || "").toLowerCase());
        if (!from.some((f) => PASSPORT_SENDERS.includes(f))) continue; // only the passport sender, exactly
        envelopes.push({ uid: msg.uid, messageId: msg.envelope?.messageId || `${acc.id}:${msg.uid}` });
      }
      if (!envelopes.length) return result;
      const { rows: seen } = await pool.query(
        `SELECT message_id FROM passport_emails WHERE message_id = ANY($1::text[])`,
        [envelopes.map((e) => e.messageId.slice(0, 300))]
      );
      const seenIds = new Set(seen.map((r) => r.message_id));
      const fresh = envelopes.filter((e) => !seenIds.has(e.messageId.slice(0, 300))).slice(0, MAX_NEW_PER_RUN);

      for (const env of fresh) {
        const msg = await client.fetchOne(String(env.uid), { source: true }, { uid: true });
        if (!msg?.source) continue;
        const details = await readEmail(msg.source, env.messageId);
        const outcome = await recordEmail(acc, details);
        if (!outcome) continue;
        result.newEmails++;
        if (outcome === "matched") result.matched++;
        else if (outcome === "review") result.review++;
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return result;
}

// ── Matching ──────────────────────────────────────────────────────────────────

/** A Date (DATE columns come back at local midnight) or a "YYYY-MM-DD…" string → "YYYY-MM-DD". */
function ymd(v) {
  if (!v) return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  }
  const m = String(v).match(/^\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : null;
}

const CANDIDATE_SQL = `
  SELECT st.id, st.status, st.status_key, st.current_step, st.tracking_values, st.application_number,
         se.customer_name, se.phone, se.created_at::date::text AS entered_on,
         s.name AS service_name, sub.name AS sub_name
    FROM service_tracking st
    JOIN service_entries se ON se.id = st.service_entry_id
    JOIN services s ON s.id = se.category_id
    LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
    LEFT JOIN staff sf ON sf.id = se.staff_id`;

const PASSPORT_SERVICE = `s.name ILIKE '%passport%'`;

/** Applications that already carry this file number (entered since the agents started, or before). */
async function byFileNumber(db, fileNumber, centreId, { older = false } = {}) {
  if (!fileNumber) return [];
  const { rows } = await db.query(
    `${CANDIDATE_SQL}
      WHERE UPPER(COALESCE(st.tracking_values->>'file_number', '')) = $1
        AND ${older ? "NOT " : ""}${followedSql()}
        AND ($2::int IS NULL OR sf.centre_id = $2)
      ORDER BY st.id DESC LIMIT 3`,
    [fileNumber.toUpperCase(), centreId]
  );
  return rows;
}

/**
 * Likely applications for an email without a known file number: passport applications of the
 * account's centre with no file number yet, still open, entered from 120 days before the visit
 * up to 14 days after it (sometimes the application is entered in Sahayi only after the visit)
 * (or the email), ranked by how alike the names are. With `older`: those entered before the agents
 * started instead, whatever their status, only to recognise whose email it is.
 */
export async function likelyApplications(db, details, centreId, { older = false } = {}) {
  const onDate = ymd(details.visit_date) || ymd(details.received_at) || ymd(new Date());
  const { rows } = await db.query(
    `${CANDIDATE_SQL}
      WHERE ${PASSPORT_SERVICE}
        AND COALESCE(st.tracking_values->>'file_number', '') = ''
        AND ${older ? `NOT ${followedSql()}` : `${followedSql()} AND st.status NOT IN ('completed', 'paid')`}
        AND ($1::int IS NULL OR sf.centre_id = $1)
        AND se.created_at::date BETWEEN $2::date - 120 AND $2::date + 14
      ORDER BY se.created_at DESC
      LIMIT 400`,
    [centreId, onDate]
  );
  return rows
    .map((r) => {
      let score = details.applicant_name ? nameScore(details.applicant_name, r.customer_name) : 0;
      const fit = serviceTypeFit(details.service_type, r.sub_name);
      if (fit < 0) score -= 0.3;
      return { row: r, score: Math.max(0, Math.round(score * 100) / 100), fit };
    })
    .filter((c) => c.score >= 0.4)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

export const candidateView = (c) => ({
  trackingId: c.row.id,
  name: c.row.customer_name,
  service: [c.row.service_name, c.row.sub_name].filter(Boolean).join(" · "),
  enteredOn: c.row.entered_on,
  status: c.row.current_step || c.row.status,
  score: c.score,
});

/** Saves the email's details, then matches it. Returns "matched" | "review" | "older" | "ignored" | null (already read). */
export async function recordEmail(acc, d) {
  const ins = await pool.query(
    `INSERT INTO passport_emails
       (account_id, message_id, received_at, kind, subject, file_number, applicant_name, service_type, psk,
        visit_date, passport_number, speed_post_number, police_station, resubmit, hold_remarks, next_appointment)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     ON CONFLICT (message_id) DO NOTHING
     RETURNING *`,
    [acc.id, d.message_id, d.received_at, d.kind, d.subject, d.file_number || null, d.applicant_name || null,
     d.service_type || null, d.psk || null, d.visit_date || null, d.passport_number || null,
     d.speed_post_number || null, d.police_station || null, d.resubmit ?? null,
     d.hold_remarks || null, d.next_appointment || null]
  );
  if (!ins.rows.length) return null;
  return autoMatch(ins.rows[0], acc.centre_id);
}

/**
 * Is this email, which fits no application followed by the agents, about one from before they
 * started? Staff do those by hand.
 */
async function isForOlder(email, centreId) {
  if (email.file_number && email.kind !== "ack") {
    // Every file starts with its slip, so the slip tells. Without one, in the first months, the
    // slip came before the agents started.
    const { rows } = await pool.query(
      `SELECT COALESCE(
                (SELECT for_older FROM passport_emails
                  WHERE account_id IS NOT DISTINCT FROM $1 AND UPPER(file_number) = $2 AND kind = 'ack' ORDER BY id LIMIT 1),
                COALESCE($3::timestamptz, NOW()) < ${AGENTS_START_SQL} + ${OLDER_FILES_DAYS}) AS older`,
      [email.account_id, email.file_number.toUpperCase(), email.received_at]
    );
    return rows[0].older;
  }
  const [best] = await likelyApplications(pool, email, centreId, { older: true });
  return !!best && best.score >= OLDER_SCORE && best.fit >= 0;
}

const setForOlder = async (id) => {
  await setState(id, "review", null, "About an application entered before the agents started.", true);
  return "older";
};

async function autoMatch(email, centreId) {
  if (!email.file_number && !email.applicant_name) {
    await setState(email.id, "review", null, "Couldn't find a file number or name in this email.");
    return "review";
  }

  // 1. The file number is already on an application
  const exact = await byFileNumber(pool, email.file_number, centreId);
  if (exact.length === 1) {
    await applyEmail(email.id, exact[0].id, { matchBy: "file_number" });
    return "matched";
  }
  if (exact.length > 1) {
    await setState(email.id, "review", exact.map((r) => candidateView({ row: r, score: 1 })),
      "More than one application has this file number.");
    return "review";
  }
  if ((await byFileNumber(pool, email.file_number, centreId, { older: true })).length) return setForOlder(email.id);

  // Staff said this passport file is not their customer's: its later emails don't come back either
  if (email.file_number) {
    const { rows } = await pool.query(
      `SELECT resolved_by FROM passport_emails
        WHERE account_id IS NOT DISTINCT FROM $1 AND UPPER(file_number) = $2 AND match_state = 'ignored' AND id <> $3 LIMIT 1`,
      [email.account_id, email.file_number.toUpperCase(), email.id]
    );
    if (rows.length) {
      await pool.query(
        `UPDATE passport_emails SET match_state = 'ignored', resolved_by = $2, note = 'Not our customer', candidates = NULL WHERE id = $1`,
        [email.id, rows[0].resolved_by]
      );
      return "ignored";
    }
  }

  // 2. Only the acknowledgement slip may be matched by name: it is the email that brings the file number
  const ranked = await likelyApplications(pool, email, centreId);
  const [best, next] = ranked;
  if (!ranked.length && (await isForOlder(email, centreId))) return setForOlder(email.id);
  if (email.kind === "ack" && best && best.score >= AUTO_MATCH_SCORE && best.fit >= 0
      && (!next || best.score - next.score >= AUTO_MATCH_LEAD)) {
    await applyEmail(email.id, best.row.id, { matchBy: "name" });
    return "matched";
  }
  const note = ranked.length
    ? "Not sure which application this is."
    : email.kind !== "ack" && email.file_number
      ? `No application has file number ${email.file_number} yet. It is matched by itself once its acknowledgement slip is.`
      : "No open passport application matches this name.";
  await setState(email.id, "review", ranked.map(candidateView), note);
  return "review";
}

async function setState(id, state, candidates, note, forOlder = false) {
  await pool.query(
    `UPDATE passport_emails SET match_state = $2, candidates = $3::jsonb, note = $4, for_older = $5 WHERE id = $1`,
    [id, state, candidates ? JSON.stringify(candidates) : null, note, forOlder]
  );
}

/** The status of this list the email stands for, or null. */
export function emailStatus(list, email) {
  const key = email.kind === "ack" && email.resubmit ? "resubmit" : STATUS_FOR_KIND[email.kind];
  return key ? findStatus(list, key) : null;
}

/**
 * Links an email to an application and updates it: saves the file number, and moves the status
 * forward (never back) to the one the email stands for. A staff member may be the one deciding.
 */
export async function applyEmail(emailId, trackingId, { matchBy = "staff", staffId = null } = {}) {
  const db = await pool.connect();
  let centreId = null;
  let changed = null;
  let email;
  try {
    await db.query("BEGIN");
    email = (await db.query(
      `SELECT *, to_char(next_appointment, 'YYYY-MM-DD"T"HH24:MI') AS next_appointment_text
         FROM passport_emails WHERE id = $1 FOR UPDATE`,
      [emailId]
    )).rows[0];
    if (!email) throw Object.assign(new Error("Email not found"), { status: 404 });
    if (email.match_state === "matched") {
      // Another check got here first
      if (matchBy === "staff") throw Object.assign(new Error("This email is already matched"), { status: 409 });
      await db.query("ROLLBACK");
      return { changed: null };
    }

    const t = (await db.query(
      `SELECT st.*, se.category_id, se.subcategory_id, se.customer_name, sf.centre_id,
              s.status_list AS service_list, sub.status_list AS sub_list
         FROM service_tracking st
         JOIN service_entries se ON se.id = st.service_entry_id
         JOIN services s ON s.id = se.category_id
         LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
         LEFT JOIN staff sf ON sf.id = se.staff_id
        WHERE st.id = $1 FOR UPDATE OF st`,
      [trackingId]
    )).rows[0];
    if (!t) throw Object.assign(new Error("Application not found"), { status: 404 });
    centreId = t.centre_id;

    const values = t.tracking_values || {};
    const fileNo = email.file_number?.toUpperCase() || null;
    const current = String(values.file_number || "").toUpperCase();
    if (fileNo && current && current !== fileNo) {
      throw Object.assign(new Error(`That application already has file number ${current}`), { status: 400 });
    }
    if (fileNo && !current) {
      const other = (await db.query(
        `SELECT id FROM service_tracking WHERE UPPER(tracking_values->>'file_number') = $1 AND id <> $2 LIMIT 1`,
        [fileNo, trackingId]
      )).rows[0];
      if (other) throw Object.assign(new Error(`File number ${fileNo} is already on another application`), { status: 400 });
      await db.query(
        `UPDATE service_tracking SET tracking_values = COALESCE(tracking_values, '{}'::jsonb) || jsonb_build_object('file_number', $2::text),
                updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [trackingId, fileNo]
      );
    }

    // The status this email stands for, if the service's list has it, and only forward
    const list = resolveStatusList(t.service_list, t.sub_list);
    const toItem = emailStatus(list, email);
    const fromItem = currentStatus(list, t.status_key, t.status, t.current_step);
    if (toItem && shouldMove(list, fromItem, toItem)) {
      const note = emailNote(email);
      await db.query(
        `UPDATE service_tracking
            SET status = $2, status_key = $3, current_step = $4, progress = $5,
                status_changed_at = NOW(), updated_at = CURRENT_TIMESTAMP
          WHERE id = $1`,
        [trackingId, toItem.stage, toItem.key, toItem.label.slice(0, 100), progressFor(list, toItem.key, t.progress || 0)]
      );
      await db.query(
        `INSERT INTO service_tracking_status_history
           (service_tracking_id, from_key, from_label, to_key, to_label, stage, source, note, changed_by)
         VALUES ($1, $2, $3, $4, $5, $6, 'email', $7, $8)`,
        [trackingId, t.status_key ? fromItem.key : null, t.current_step || fromItem.label,
         toItem.key, toItem.label, toItem.stage, note, staffId]
      );
      await closeFollowUps(db, trackingId);
      changed = { from: t.current_step || fromItem.label, to: toItem.label };
    }

    await db.query(
      `UPDATE passport_emails
          SET tracking_id = $2, match_state = 'matched', match_by = $3, status_applied = $4,
              resolved_by = $5, note = NULL, for_older = FALSE
        WHERE id = $1`,
      [emailId, trackingId, matchBy, changed?.to || null, staffId]
    );
    await db.query("COMMIT");
  } catch (err) {
    await db.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    db.release();
  }

  // On hold with a next appointment: repeat the appointment reminders staff set for the first visit
  let reminders = null;
  if (email.kind === "ack" && email.next_appointment_text) {
    try {
      reminders = await repeatAppointmentReminders(trackingId, email.next_appointment_text);
    } catch (err) {
      console.error("[passport mail] could not schedule reminders for the next appointment:", err.message);
    }
  }
  const reminderText = !reminders ? null
    : reminders.created.length
      ? `reminders for the next appointment: ${reminders.created.map((r) => `${r.label} at ${fmtIST(r.runAt)}`).join("; ")}`
      : reminders.reason === "none_before" || reminders.reason === "no_reminders"
        ? "no appointment reminder was set for the first visit, so none was added for the next one"
        : reminders.reason === "past" ? null
        : reminders.skipped.length ? `reminders not added: ${reminders.skipped.join("; ")}` : null;

  const what = [
    email.file_number ? `file number ${email.file_number}` : null,
    changed ? `status ${changed.from} → ${changed.to}` : null,
    reminderText,
  ].filter(Boolean).join(", ");
  await logActivity({
    centre_id: centreId,
    related_type: "service_tracking",
    related_id: trackingId,
    action: "Passport email",
    description: `${KIND_LABELS[email.kind] || "Passport email"}${what ? `: ${what}` : ""}${matchBy === "staff" ? " (matched by staff)" : ""}`,
    performed_by: staffId,
    performed_by_role: staffId ? "staff" : "system",
  });

  // Later emails for the same file that were waiting can now be matched exactly
  if (email.file_number) {
    const { rows: waiting } = await pool.query(
      `SELECT id FROM passport_emails WHERE match_state = 'review' AND UPPER(file_number) = $1 AND id <> $2
        ORDER BY received_at NULLS FIRST, id`,
      [email.file_number.toUpperCase(), emailId]
    );
    for (const w of waiting) {
      try {
        await applyEmail(w.id, trackingId, { matchBy: "file_number" });
      } catch (err) {
        console.error("[passport mail] follow-on match failed:", err.message);
      }
    }
  }
  return { changed, reminders: reminders?.created?.length || 0 };
}

/** A DATE column (a Date at local midnight) or "YYYY-MM-DD" → "4 Dec 2026". */
function showDate(v) {
  const d = v instanceof Date ? v : new Date(`${String(v).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** A TIMESTAMP (Date) or "YYYY-MM-DD HH:MM" → "3 Dec 2026, 9:15 am". */
function showDateTime(v) {
  const d = v instanceof Date ? v : new Date(String(v).replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return String(v);
  const hasTime = d.getHours() || d.getMinutes();
  return d.toLocaleString("en-IN", {
    day: "numeric", month: "short", year: "numeric",
    ...(hasTime ? { hour: "numeric", minute: "2-digit", hour12: true } : {}),
  });
}

function emailNote(e) {
  const bits = [];
  if (e.kind === "ack") {
    if (e.psk) bits.push(`PSK: ${e.psk}`);
    if (e.visit_date) bits.push(`visited ${showDate(e.visit_date)}`);
    if (e.resubmit) bits.push("documents to resubmit");
    if (e.hold_remarks) bits.push(`on hold: ${e.hold_remarks}`);
    if (e.next_appointment) bits.push(`next appointment ${showDateTime(e.next_appointment)}`);
  }
  if (e.police_station) bits.push(`Police station: ${e.police_station}`);
  if (e.passport_number) bits.push(`Passport no. ${e.passport_number}`);
  if (e.speed_post_number) bits.push(`Speed Post ${e.speed_post_number}`);
  return `From the passport email${bits.length ? ": " + bits.join(", ") : ""}`.slice(0, 500);
}
