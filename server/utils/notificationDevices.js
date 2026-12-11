/* Which of a person's devices a notification is for, and whether they are at a computer.

   Phone <-> desk: "File from your phone" only matters at the computer, "File from your
   desk" only on the phone. Each is listed, counted and pushed on that side alone.
   A customer's documents, and everything else, are for both.

   At a computer: the website tells the server (socket message "at_desk") while somebody
   is using it on a computer. Phones then stay quiet, because the same thing is already on
   the screen in front of them; a push goes out once they have left and not read it. */

import { currentTenant } from '../tenancy/context.js';

export const DEVICES = ['desk', 'phone'];
export const deviceParam = (v) => (DEVICES.includes(v) ? v : null);

/** 'desk', 'phone', or null when it is for both. */
export function onlyFor(n) {
  if (n?.related_entity_type !== 'desk_scan') return null;
  const m = n.metadata || {};
  if (m.direction === 'to_phone') return 'phone';
  return m.direction === 'to_desk' && m.kind !== 'customer' ? 'desk' : null;
}

/** The same rule for a query on notifications n: true for rows that belong on `device`. */
export function shownOnSql(device, n = 'n') {
  const scan = `COALESCE(${n}.related_entity_type, '') = 'desk_scan'`;
  const direction = `COALESCE(${n}.metadata->>'direction', '')`;
  if (device === 'phone') return `NOT (${scan} AND ${direction} = 'to_desk' AND COALESCE(${n}.metadata->>'kind', '') <> 'customer')`;
  if (device === 'desk') return `NOT (${scan} AND ${direction} = 'to_phone')`;
  return 'TRUE';
}

/** Where a push subscription lives: 'phone', 'desk', or null when it can't be told. */
export function placeOf(sub) {
  if (sub?.kind === 'fcm' || /iphone|ipad|android/i.test(sub?.device || '')) return 'phone';
  return /windows|mac/i.test(sub?.device || '') ? 'desk' : null;
}

// ---- at a computer? (this server is one process, so memory is enough) ----
const AT_DESK_MS = 2 * 60 * 1000; // the website reports at most every 30 seconds
const CHECK_MS = 30 * 1000;
const HOLD_MS = 3 * 60 * 60 * 1000; // never held longer than this
const lastAtDesk = new Map();
const waiting = new Set();
const keyFor = (staffId) => `${currentTenant()?.slug || ''}:${staffId}`;

export const markAtDesk = (staffId, now = Date.now()) => { lastAtDesk.set(keyFor(staffId), now); };
export const isAtDesk = (staffId, now = Date.now()) => now - (lastAtDesk.get(keyFor(staffId)) || 0) < AT_DESK_MS;

/** Run send() now, or, if the person is at a computer, when they have left it.
    `name` is what the push is about: while one is waiting, another is not added. */
export function whenAwayFromDesk(staffId, name, send) {
  if (!isAtDesk(staffId)) return send();
  const key = `${keyFor(staffId)}:${name}`;
  if (waiting.has(key)) return undefined;
  waiting.add(key);
  const started = Date.now();
  const check = () => {
    if (isAtDesk(staffId) && Date.now() - started < HOLD_MS) { again(); return; }
    waiting.delete(key);
    Promise.resolve().then(send).catch((err) => console.error('[push] could not send:', err.message));
  };
  const again = () => { setTimeout(check, CHECK_MS).unref?.(); };
  again();
  return undefined;
}
