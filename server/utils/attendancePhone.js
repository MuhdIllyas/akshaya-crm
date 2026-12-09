/* One phone per staff member (attendance only).
   The phone sends an identity made on that phone: the Android app's own id, or a
   random marker the website keeps in the browser. Only its hash is stored. A centre
   that turns the rule on accepts a punch only from the phone registered to that
   person; the first punch registers the phone. See migrations/2026-12-15-attendance-phones.sql */

import crypto from 'crypto';

const ID_RE = /^[A-Za-z0-9:_.-]{16,120}$/;

// The hash of a phone identity, or null if it is not one.
export const phoneHash = (device) => {
  const id = String(device?.id ?? '').trim();
  if (!ID_RE.test(id)) return null;
  return crypto.createHash('sha256').update(id).digest('hex');
};

export const phoneLabel = (device) => String(device?.label ?? '').trim().slice(0, 60) || 'Phone';

/* db: pool or client. Returns { ok: true } or { ok: false, code, error }.
   Codes: PHONE_REQUIRED (no identity sent), PHONE_MISMATCH (this person has another
   phone registered), PHONE_TAKEN (this phone is registered to someone else). */
export const checkPunchPhone = async (db, { staffId, ruleOn, device }) => {
  if (!ruleOn) return { ok: true };

  const hash = phoneHash(device);
  if (!hash) {
    return {
      ok: false,
      code: 'PHONE_REQUIRED',
      error: 'This centre takes attendance from your registered phone only. Close Sahayi, open it again and try once more.',
    };
  }

  const mine = await db.query(`SELECT device_hash FROM staff_phones WHERE staff_id = $1`, [staffId]);
  if (mine.rows.length > 0) {
    if (mine.rows[0].device_hash !== hash) {
      return {
        ok: false,
        code: 'PHONE_MISMATCH',
        error: 'This is not your registered phone. Mark attendance from your own phone, or ask for approval to change phones.',
      };
    }
    await db.query(`UPDATE staff_phones SET last_used_at = NOW() WHERE staff_id = $1`, [staffId]);
    return { ok: true };
  }

  // First punch under the rule: this phone becomes theirs, unless it is someone else's.
  const added = await db.query(
    `INSERT INTO staff_phones (staff_id, device_hash, label, last_used_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT DO NOTHING
     RETURNING staff_id`,
    [staffId, hash, phoneLabel(device)]
  );
  if (added.rows.length === 0) {
    return {
      ok: false,
      code: 'PHONE_TAKEN',
      error: 'This phone is registered to another staff member. Mark attendance from your own phone.',
    };
  }
  return { ok: true, registered: true };
};
