// When an acknowledgement slip gives a "Next Appointment Date and Time" (application on hold),
// repeat the appointment reminders staff scheduled for the first visit, for the new appointment.
//
// It copies the reminders of the application's latest appointment: same preset, same details
// (PSK, venue…), same time before the appointment. Only the appointment field changes, so the
// message names the new date. The scheduler then sends them like any other reminder.
// Nothing is added when staff scheduled no appointment reminder for this application, or when
// one for this exact time already exists. Times already past, or between 9 PM and 8 AM for
// WhatsApp messages, are left out.

import pool from "../db.js";
import { parseIST } from "./automationParams.js";

const TZ = "Asia/Kolkata";
const DATE_ONLY_SEND_TIME = "10:00"; // same rule as routes/automations.js

const isDateOnly = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v).trim());
const validDate = (d) => d instanceof Date && !Number.isNaN(d.getTime());

function anchorTime(value) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const s = String(value).trim();
  const d = isDateOnly(s) ? parseIST(`${s}T${DATE_ONLY_SEND_TIME}`) : parseIST(s);
  return validDate(d) ? d : null;
}

function anchorExpiry(value) {
  const s = String(value || "").trim();
  if (!s) return null;
  const d = isDateOnly(s) ? parseIST(`${s}T23:59`) : parseIST(s);
  return validDate(d) ? d : null;
}

const istHour = (d) =>
  Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(d)) % 24;
const isQuietHour = (d) => istHour(d) >= 21 || istHour(d) < 8;
const istDateString = (d) => d.toLocaleDateString("en-CA", { timeZone: TZ });
export const fmtIST = (d) =>
  d.toLocaleString("en-IN", { timeZone: TZ, day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });

async function tablesExist() {
  const { rows } = await pool.query(
    `SELECT to_regclass('public.scheduled_actions') IS NOT NULL AS a,
            to_regclass('public.service_automation_presets') IS NOT NULL AS b`
  );
  return rows[0]?.a && rows[0]?.b;
}

/**
 * @param trackingId the application
 * @param nextAppointment "YYYY-MM-DDTHH:MM" (India time) or "YYYY-MM-DD"
 * @returns {{ created: Array<{label, runAt}>, skipped: string[], reason?: string }}
 */
export async function repeatAppointmentReminders(trackingId, nextAppointment) {
  const result = { created: [], skipped: [] };
  const newAnchor = anchorTime(nextAppointment);
  if (!newAnchor) return { ...result, reason: "no_time" };
  if (newAnchor.getTime() < Date.now()) return { ...result, reason: "past" };
  if (!(await tablesExist())) return { ...result, reason: "no_reminders" };

  const entry = (await pool.query(
    `SELECT se.id, se.customer_name FROM service_tracking st JOIN service_entries se ON se.id = st.service_entry_id WHERE st.id = $1`,
    [trackingId]
  )).rows[0];
  if (!entry) return { ...result, reason: "not_found" };

  // Reminders tied to an appointment field (their preset has an anchor), not cancelled
  const { rows } = await pool.query(
    `SELECT sa.*, p.default_trigger->>'anchor' AS anchor_key, p.is_active AS preset_active
       FROM scheduled_actions sa
       JOIN service_automation_presets p ON p.id = sa.preset_id
      WHERE sa.service_entry_id = $1
        AND sa.status <> 'cancelled'
        AND COALESCE(p.default_trigger->>'anchor', '') <> ''
      ORDER BY sa.id`,
    [entry.id]
  );
  if (!rows.length) return { ...result, reason: "none_before" };

  // Per preset, the reminders of its latest appointment
  const byPreset = new Map();
  for (const r of rows) {
    const at = anchorTime(r.payload?.fields?.[r.anchor_key]);
    if (!at) continue;
    const cur = byPreset.get(r.preset_id);
    if (!cur || at > cur.anchor) byPreset.set(r.preset_id, { anchor: at, rows: [r] });
    else if (at.getTime() === cur.anchor.getTime()) cur.rows.push(r);
  }

  const newValue = String(nextAppointment).trim().replace(" ", "T");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const { anchor, rows: group } of byPreset.values()) {
      if (Math.abs(anchor.getTime() - newAnchor.getTime()) < 60_000) continue; // already scheduled for it
      for (const r of group) {
        const label = r.payload?.label || "Reminder";
        if (!r.preset_active) { result.skipped.push(`${label}: the reminder preset is turned off`); continue; }
        const before = anchor.getTime() - new Date(r.run_at).getTime(); // how long before the appointment
        const runAt = new Date(newAnchor.getTime() - before);
        if (runAt.getTime() < Date.now() + 60_000) { result.skipped.push(`${label}: ${fmtIST(runAt)} is already past`); continue; }
        if (r.action_type === "whatsapp_template" && isQuietHour(runAt)) {
          result.skipped.push(`${label}: ${fmtIST(runAt)} is between 9 PM and 8 AM`);
          continue;
        }
        const fields = { ...(r.payload?.fields || {}), [r.anchor_key]: newValue };
        const payload = { ...(r.payload || {}), fields };
        if (r.action_type === "whatsapp_template") {
          const exp = anchorExpiry(newValue);
          payload.expires_at = exp ? exp.toISOString() : null;
        } else {
          payload.due_date = istDateString(runAt);
        }
        await client.query(
          `INSERT INTO scheduled_actions
             (centre_id, service_entry_id, lead_id, customer_phone, action_type, preset_id,
              template_key, payload, run_at, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [r.centre_id, r.service_entry_id, r.lead_id || null, r.customer_phone, r.action_type, r.preset_id,
           r.template_key, JSON.stringify(payload), runAt, r.created_by]
        );
        result.created.push({ label, runAt });
      }
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return result;
}
