/* Push notifications: shows a staff member's Sahayi notification in the notification
   bar of every phone or computer they switched it on in (table push_subscriptions).

   Safety rules (do not loosen):
   - Only the notification's TITLE is sent, never its message. A message can quote a
     customer's WhatsApp text, an amount or a name; a locked phone shows pushes to anyone.
   - The centre's OTPs and UPI credits are not notifications and never come through here.
   - Something meant for one device (a file sent to the desk) is pushed to that side only,
     and phones wait while the person is at a computer (utils/notificationDevices.js).
   - Sending is best effort and never blocks or fails the thing that made the notification.

   Two ways out, each off until it is set up in .env:
   - Web Push (browsers, iPhone Home Screen): VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY
     (make a pair with `npx web-push generate-vapid-keys`).
   - Firebase (the Android app, whose screen cannot take Web Push): FIREBASE_SERVICE_ACCOUNT,
     the path of the service account key file downloaded from the Firebase console. */

import fs from 'fs';
import webpush from 'web-push';
import { JWT } from 'google-auth-library';
import pool from '../db.js';
import { activeStaffSql } from './staffStatus.js';
import { onlyFor, placeOf, whenAwayFromDesk } from './notificationDevices.js';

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

// ---- Firebase (Android app) ----
let fcm = null; // { projectId, auth }
const keyPath = process.env.FIREBASE_SERVICE_ACCOUNT || '';
if (keyPath) {
  try {
    const key = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
    if (!key.project_id || !key.client_email || !key.private_key) throw new Error('not a service account key file');
    fcm = {
      projectId: key.project_id,
      auth: new JWT({ email: key.client_email, key: key.private_key, scopes: ['https://www.googleapis.com/auth/firebase.messaging'] }),
    };
  } catch (err) {
    console.error('[push] Firebase key could not be read, push to the Android app is off:', err.message);
  }
}

export const pushEnabled = () => ready;
export const appPushEnabled = () => !!fcm;
export const pushPublicKey = () => (ready ? PUBLIC_KEY : null);

// Emoji and stray symbols at the start of a title look odd in a notification bar
const cleanTitle = (title) =>
  String(title || 'New notification').replace(/^[^\p{L}\p{N}]+/u, '').trim().slice(0, 120) || 'New notification';

// The person's own pages (supervisors use the staff pages)
const rolePath = (role, page) => {
  const r = String(role || '').toLowerCase();
  return `/dashboard/${r === 'admin' || r === 'superadmin' ? r : 'staff'}/${page}`;
};
const notificationsPath = (role) => rolePath(role, 'notifications');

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
    { TTL: 60 * 60 * 12, urgency: 'high' } // "normal" waits while a phone is asleep
  );

// The app shows the notification itself, so everything goes as plain text "data"
async function sendApp(sub, payload) {
  const { token } = await fcm.auth.getAccessToken();
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${fcm.projectId}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        token: sub.endpoint,
        data: { title: String(payload.title), body: String(payload.body), tag: String(payload.tag), url: String(payload.url) },
        android: { priority: 'HIGH', ttl: `${60 * 60 * 12}s` },
      },
    }),
  });
  if (res.ok) return;
  const body = await res.json().catch(() => null);
  const err = new Error(body?.error?.message || `FCM ${res.status}`);
  // 404 UNREGISTERED: the app was removed or its token was reset
  err.statusCode = res.status === 404 || body?.error?.details?.some?.((d) => d.errorCode === 'UNREGISTERED') ? 410 : res.status;
  throw err;
}

/** Send to the subscriptions of one staff member: all of them, or those `wanted(place)`
    says yes to (place: 'phone', 'desk' or null). Returns how many were accepted. */
export async function pushToStaff(staffId, payloadFor, what = 'notification', wanted = () => true) {
  if ((!ready && !fcm) || !staffId) return 0;
  const { rows: all } = await pool.query(
    `SELECT p.id, p.kind, p.device, p.endpoint, p.p256dh, p.auth, s.role
       FROM push_subscriptions p
       JOIN staff s ON s.id = p.staff_id
      WHERE p.staff_id = $1 AND ${activeStaffSql('s')}`,
    [staffId]
  );
  const rows = all.filter((sub) => wanted(placeOf(sub)));
  if (all.length && !rows.length) return 0; // theirs are all on the other side
  let sent = 0;
  let dropped = 0;
  for (const sub of rows) {
    const viaApp = sub.kind === 'fcm';
    if (viaApp ? !fcm : !ready) continue; // that way out is not set up on this server
    try {
      if (viaApp) await sendApp(sub, payloadFor(sub.role));
      else await sendWeb(sub, payloadFor(sub.role));
      sent += 1;
      await pool.query(`UPDATE push_subscriptions SET last_ok_at = NOW(), fail_count = 0 WHERE id = $1`, [sub.id]);
    } catch (err) {
      // 404 / 410: the browser dropped this subscription (uninstalled, permission removed)
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        await pool.query(`DELETE FROM push_subscriptions WHERE id = $1`, [sub.id]);
        dropped += 1;
      } else {
        await pool.query(`UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = $1`, [sub.id]);
        console.error(`[push] send failed (${err?.statusCode || err?.code || 'error'}) for subscription ${sub.id}`);
      }
    }
  }
  // One line per try, so the server log shows why somebody got nothing
  console.log(
    rows.length
      ? `[push] ${what} for staff ${staffId}: ${sent} of ${rows.length} device(s) took it${dropped ? `, ${dropped} no longer exist` : ''}`
      : `[push] ${what} for staff ${staffId}: no phone or browser switched on`
  );
  return sent;
}

/** Called after a notification row is saved. Never throws, never awaited by the caller. */
export function pushNotification(notification) {
  if ((!ready && !fcm) || !notification?.recipient_staff_id) return;
  const staffId = notification.recipient_staff_id;
  const side = onlyFor(notification);
  const push = (wanted) => pushToStaff(staffId, (role) => pushPayload(notification, role), `notification ${notification.id}`, wanted);
  const failed = (err) => console.error('[push] could not send:', err.message);

  if (side !== 'phone') push((place) => place !== 'phone').catch(failed);
  if (side === 'desk') return;
  // Sent to the phone on purpose: at once, the person is about to pick it up
  if (side === 'phone') { push((place) => place === 'phone').catch(failed); return; }
  const sendToPhone = async (late) => {
    if (late) {
      const { rows } = await pool.query(`SELECT 1 FROM notifications WHERE id = $1 AND is_read = false`, [notification.id]);
      if (!rows.length) return; // read at the computer meanwhile
    }
    await push((place) => place === 'phone');
  };
  let late = false;
  Promise.resolve(whenAwayFromDesk(staffId, `n-${notification.id}`, () => sendToPhone(late))).catch(failed);
  late = true;
}

/* A chat message makes no notification row, so it is pushed from here (utils/messageRouter.js).
   Only who it is from, never the text, and a customer's name is left out too.
   It waits a few seconds first: somebody who has the chat open reads the message at once,
   and their phone should stay quiet. */
const CHAT_WAIT_MS = 5000;
export function pushChatMessage({ messageId, conversationId, recipientStaffId, senderName, fromCustomer = false, note = false }) {
  if ((!ready && !fcm) || !recipientStaffId || !messageId) return;
  const title = fromCustomer
    ? 'New message from a customer'
    : `${note ? 'New note' : 'New message'} from ${cleanTitle(senderName || 'a colleague').slice(0, 60)}`;
  const send = async (wanted) => {
    const { rows } = await pool.query(
      `SELECT 1 FROM chat_messages m
        WHERE m.id = $1 AND m.is_deleted = false
          AND NOT EXISTS (SELECT 1 FROM chat_message_reads r WHERE r.message_id = m.id AND r.staff_id = $2)`,
      [messageId, recipientStaffId]
    );
    if (!rows.length) return; // already read, or deleted
    await pushToStaff(recipientStaffId, (role) => ({
      title,
      body: 'Open Sahayi to read it.',
      tag: `c-${conversationId}`, // one line per chat, however many messages
      url: rolePath(role, 'messenger'),
    }), `message ${messageId}`, wanted);
  };
  const failed = (err) => console.error('[push] could not send:', err.message);
  const timer = setTimeout(() => {
    send((place) => place !== 'phone').catch(failed);
    // Not read and gone from the computer: then the phone
    Promise.resolve(whenAwayFromDesk(recipientStaffId, `m-${messageId}`, () => send((place) => place === 'phone'))).catch(failed);
  }, CHAT_WAIT_MS);
  timer.unref?.();
}
