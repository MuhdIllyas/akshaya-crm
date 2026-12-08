/* Push notifications: shows a staff member's Sahayi notification in the notification
   bar of every phone or computer they switched it on in (table push_subscriptions).

   Safety rules (do not loosen):
   - Only the notification's TITLE is sent, never its message. A message can quote a
     customer's WhatsApp text, an amount or a name; a locked phone shows pushes to anyone.
   - The centre's OTPs and UPI credits are not notifications and never come through here.
   - Sending is best effort and never blocks or fails the thing that made the notification.

   Web Push needs VAPID keys in .env (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY; make a pair with
   `npx web-push generate-vapid-keys`). Without them push is simply off. */

import webpush from 'web-push';
import pool from '../db.js';
import { activeStaffSql } from './staffStatus.js';

const PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || '';
const PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '';
const SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@akshayasahayi.com';

let ready = false;
if (PUBLIC_KEY && PRIVATE_KEY) {
  try {
    webpush.setVapidDetails(SUBJECT, PUBLIC_KEY, PRIVATE_KEY);
    ready = true;
  } catch (err) {
    console.error('[push] VAPID keys are not valid, push is off:', err.message);
  }
}

export const pushEnabled = () => ready;
export const pushPublicKey = () => (ready ? PUBLIC_KEY : null);

// Emoji and stray symbols at the start of a title look odd in a notification bar
const cleanTitle = (title) =>
  String(title || 'New notification').replace(/^[^\p{L}\p{N}]+/u, '').trim().slice(0, 120) || 'New notification';

// The notifications page of the person's role (supervisors use the staff pages)
const notificationsPath = (role) => {
  const r = String(role || '').toLowerCase();
  return `/dashboard/${r === 'admin' || r === 'superadmin' ? r : 'staff'}/notifications`;
};

/** What goes to the phone for one notification row. Title only. */
export const pushPayload = (notification, role) => ({
  title: cleanTitle(notification?.title),
  body: 'Open Sahayi to see it.',
  tag: `n-${notification?.id ?? 'x'}`, // the same notification updated again replaces itself
  url: notificationsPath(role),
});

const sendWeb = (sub, payload) =>
  webpush.sendNotification(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    JSON.stringify(payload),
    { TTL: 60 * 60 * 12, urgency: 'normal' }
  );

/** Send to every subscription of one staff member. Returns how many were accepted. */
export async function pushToStaff(staffId, payloadFor) {
  if (!ready || !staffId) return 0;
  const { rows } = await pool.query(
    `SELECT p.id, p.kind, p.endpoint, p.p256dh, p.auth, s.role
       FROM push_subscriptions p
       JOIN staff s ON s.id = p.staff_id
      WHERE p.staff_id = $1 AND ${activeStaffSql('s')}`,
    [staffId]
  );
  let sent = 0;
  for (const sub of rows) {
    if (sub.kind !== 'web') continue; // the Android app (Firebase) is not wired up yet
    try {
      await sendWeb(sub, payloadFor(sub.role));
      sent += 1;
      await pool.query(`UPDATE push_subscriptions SET last_ok_at = NOW(), fail_count = 0 WHERE id = $1`, [sub.id]);
    } catch (err) {
      // 404 / 410: the browser dropped this subscription (uninstalled, permission removed)
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        await pool.query(`DELETE FROM push_subscriptions WHERE id = $1`, [sub.id]);
      } else {
        await pool.query(`UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = $1`, [sub.id]);
        console.error(`[push] send failed (${err?.statusCode || err?.code || 'error'}) for subscription ${sub.id}`);
      }
    }
  }
  return sent;
}

/** Called after a notification row is saved. Never throws, never awaited by the caller. */
export function pushNotification(notification) {
  if (!ready || !notification?.recipient_staff_id) return;
  pushToStaff(notification.recipient_staff_id, (role) => pushPayload(notification, role))
    .catch((err) => console.error('[push] could not send:', err.message));
}
