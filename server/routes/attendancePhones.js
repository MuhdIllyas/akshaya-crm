/* One phone per staff member (attendance): who has which phone registered, and
   "Request approval" for changing phones. The rule itself is checked on the punch
   (routes/salary.js, utils/attendancePhone.js) and switched on per centre through
   /api/salary/attendance-location.
   Mounted at /api/attendance-phones. Tables: migrations/2026-12-15-attendance-phones.sql */

import express from 'express';
import pool from '../db.js';
import { authMiddleware } from './staff.js';
import { logActivity } from '../utils/activityLogger.js';
import notificationService from '../utils/notificationService.js';
import { NOTIFICATION_TYPES, NOTIFICATION_CATEGORIES } from '../utils/notificationTemplates.js';
import { STAFF_ROLES_SQL } from '../utils/roles.js';
import { activeStaffSql } from '../utils/staffStatus.js';
import { phoneHash, phoneLabel } from '../utils/attendancePhone.js';

const router = express.Router();
router.use(authMiddleware(['staff', 'admin', 'superadmin'])); // "staff" lets supervisors in too

const MANAGERS = ['supervisor', 'admin', 'superadmin'];
const clean = (v) => String(v ?? '').trim();

// The role saved for this person now (the token may be older than a role change).
const roleOf = async (id) => {
  const r = await pool.query(`SELECT role FROM staff WHERE id = $1`, [id]);
  return String(r.rows[0]?.role || '').toLowerCase();
};

// Supervisors and admins act on their own centre; a superadmin passes centre_id.
const managerCentre = async (req, res) => {
  const role = await roleOf(req.user.id);
  if (!MANAGERS.includes(role)) {
    res.status(403).json({ error: 'Only a supervisor or admin can do this' });
    return null;
  }
  const centreId = role === 'superadmin'
    ? parseInt(req.query.centre_id ?? req.body?.centre_id, 10)
    : parseInt(req.user.centre_id, 10);
  if (!Number.isInteger(centreId)) {
    res.status(400).json({ error: 'centre_id required' });
    return null;
  }
  return { role, centreId };
};

const notify = (args) => notificationService.createNotification(args).catch((err) => {
  console.error('Attendance phone notification failed:', err.message);
});

// POST /mine { device } - where the signed-in person stands with the phone in their hand
router.post('/mine', async (req, res) => {
  try {
    const hash = phoneHash(req.body?.device);
    const [centre, mine, request] = await Promise.all([
      pool.query(`SELECT attendance_one_phone FROM centres WHERE id = $1`, [req.user.centre_id]),
      pool.query(`SELECT device_hash, label, registered_at FROM staff_phones WHERE staff_id = $1`, [req.user.id]),
      pool.query(
        `SELECT id, status, label, reason, created_at, decided_at, device_hash
         FROM staff_phone_requests WHERE staff_id = $1 ORDER BY id DESC LIMIT 1`,
        [req.user.id]
      ),
    ]);

    let thisPhone = 'none'; // none: nothing registered yet | mine | other | taken
    if (mine.rows.length > 0) {
      thisPhone = hash && mine.rows[0].device_hash === hash ? 'mine' : 'other';
    } else if (hash) {
      const taken = await pool.query(`SELECT 1 FROM staff_phones WHERE device_hash = $1`, [hash]);
      if (taken.rows.length > 0) thisPhone = 'taken';
    }

    const last = request.rows[0];
    res.json({
      rule_on: !!centre.rows[0]?.attendance_one_phone,
      this_phone: thisPhone,
      registered: mine.rows[0] ? { label: mine.rows[0].label, registered_at: mine.rows[0].registered_at } : null,
      request: last
        ? {
            id: last.id, status: last.status, label: last.label, reason: last.reason,
            created_at: last.created_at, decided_at: last.decided_at,
            for_this_phone: !!hash && last.device_hash === hash,
          }
        : null,
    });
  } catch (err) {
    console.error('Error loading attendance phone:', err.message);
    res.status(500).json({ error: 'Failed to load your attendance phone' });
  }
});

// POST /requests { device, reason } - ask to make this phone the attendance phone
router.post('/requests', async (req, res) => {
  try {
    const hash = phoneHash(req.body?.device);
    const reason = clean(req.body?.reason).slice(0, 300);
    if (!hash) return res.status(400).json({ error: 'Close Sahayi, open it again on the new phone and try once more.' });
    if (!reason) return res.status(400).json({ error: 'Say why you are changing phones' });

    const mine = await pool.query(`SELECT device_hash FROM staff_phones WHERE staff_id = $1`, [req.user.id]);
    if (mine.rows[0]?.device_hash === hash) {
      return res.status(400).json({ error: 'This phone is already your attendance phone' });
    }
    const taken = await pool.query(`SELECT 1 FROM staff_phones WHERE device_hash = $1 AND staff_id <> $2`, [hash, req.user.id]);
    if (taken.rows.length > 0) {
      return res.status(400).json({ error: 'This phone is registered to another staff member' });
    }

    const made = await pool.query(
      `INSERT INTO staff_phone_requests (staff_id, centre_id, device_hash, label, reason)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING
       RETURNING id, status, label, reason, created_at`,
      [req.user.id, req.user.centre_id, hash, phoneLabel(req.body.device), reason]
    );
    if (made.rows.length === 0) {
      return res.status(400).json({ error: 'You already have a request waiting for approval' });
    }

    // Tell the people who can approve it (not the person asking).
    const [me, managers] = await Promise.all([
      pool.query(`SELECT name FROM staff WHERE id = $1`, [req.user.id]),
      pool.query(
        `SELECT s.id FROM staff s
         WHERE s.centre_id = $1 AND LOWER(s.role) IN ('supervisor', 'admin') AND s.id <> $2 AND ${activeStaffSql('s')}`,
        [req.user.centre_id, req.user.id]
      ),
    ]);
    for (const m of managers.rows) {
      await notify({
        recipientStaffId: m.id,
        senderStaffId: req.user.id,
        centreId: req.user.centre_id,
        relatedEntityType: 'staff',
        relatedEntityId: req.user.id,
        type: NOTIFICATION_TYPES.TEAM,
        category: NOTIFICATION_CATEGORIES.WORK,
        title: 'New attendance phone to approve',
        message: `${me.rows[0]?.name || 'A staff member'} wants to change their attendance phone: ${reason}`,
        priority: 'normal',
        metadata: { staff_phone_request_id: made.rows[0].id },
      });
    }

    res.status(201).json({ ...made.rows[0], for_this_phone: true });
  } catch (err) {
    console.error('Error saving attendance phone request:', err.message);
    res.status(500).json({ error: 'Failed to send the request' });
  }
});

// GET / - the centre's staff with their phones and any waiting request
router.get('/', async (req, res) => {
  try {
    const who = await managerCentre(req, res);
    if (!who) return;
    const [centre, staff] = await Promise.all([
      pool.query(`SELECT name, attendance_one_phone FROM centres WHERE id = $1`, [who.centreId]),
      pool.query(
        `SELECT s.id, s.name, LOWER(s.role) AS role,
                p.label AS phone_label, p.registered_at, p.last_used_at,
                r.id AS request_id, r.label AS request_label, r.reason AS request_reason, r.created_at AS request_at
         FROM staff s
         LEFT JOIN staff_phones p ON p.staff_id = s.id
         LEFT JOIN staff_phone_requests r ON r.staff_id = s.id AND r.status = 'pending'
         WHERE s.centre_id = $1 AND LOWER(s.role) IN ${STAFF_ROLES_SQL} AND ${activeStaffSql('s')}
         ORDER BY (r.id IS NULL), s.name`,
        [who.centreId]
      ),
    ]);
    res.json({
      centre_id: who.centreId,
      centre_name: centre.rows[0]?.name || '',
      rule_on: !!centre.rows[0]?.attendance_one_phone,
      my_id: req.user.id,
      staff: staff.rows,
    });
  } catch (err) {
    console.error('Error loading attendance phones:', err.message);
    res.status(500).json({ error: 'Failed to load the attendance phones' });
  }
});

// PUT /requests/:id { action: 'approve' | 'reject' }
router.put('/requests/:id', async (req, res) => {
  const who = await managerCentre(req, res).catch(() => null);
  if (!who) { if (!res.headersSent) res.status(500).json({ error: 'Failed to save' }); return; }
  const action = clean(req.body?.action);
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: 'Choose approve or reject' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query(
      `SELECT r.*, s.name AS staff_name, s.centre_id AS staff_centre
       FROM staff_phone_requests r JOIN staff s ON s.id = r.staff_id
       WHERE r.id = $1 FOR UPDATE OF r`,
      [parseInt(req.params.id, 10) || 0]
    );
    const r = found.rows[0];
    if (!r || Number(r.staff_centre) !== who.centreId) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Request not found' });
    }
    if (r.status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'This request has already been answered' });
    }
    if (Number(r.staff_id) === Number(req.user.id)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Someone else has to answer your own request' });
    }

    if (action === 'approve') {
      const taken = await client.query(
        `SELECT 1 FROM staff_phones WHERE device_hash = $1 AND staff_id <> $2`,
        [r.device_hash, r.staff_id]
      );
      if (taken.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'That phone is now registered to another staff member. Reject this request.' });
      }
      await client.query(
        `INSERT INTO staff_phones (staff_id, device_hash, label, approved_by)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (staff_id) DO UPDATE
         SET device_hash = EXCLUDED.device_hash, label = EXCLUDED.label, approved_by = EXCLUDED.approved_by,
             registered_at = NOW(), last_used_at = NULL`,
        [r.staff_id, r.device_hash, r.label, req.user.id]
      );
    }
    await client.query(
      `UPDATE staff_phone_requests SET status = $1, decided_by = $2, decided_at = NOW() WHERE id = $3`,
      [action === 'approve' ? 'approved' : 'rejected', req.user.id, r.id]
    );
    await client.query('COMMIT');

    await logActivity({
      centre_id: who.centreId,
      related_type: 'staff',
      related_id: r.staff_id,
      action: action === 'approve' ? 'Attendance phone approved' : 'Attendance phone request rejected',
      description: `${r.staff_name}: ${r.label || 'Phone'} (${r.reason || 'no reason given'})`,
      performed_by: req.user.id,
      performed_by_role: who.role,
    }).catch(() => {});
    await notify({
      recipientStaffId: r.staff_id,
      senderStaffId: req.user.id,
      centreId: who.centreId,
      relatedEntityType: 'staff',
      relatedEntityId: r.staff_id,
      type: NOTIFICATION_TYPES.TEAM,
      category: NOTIFICATION_CATEGORIES.WORK,
      title: action === 'approve' ? 'Your new attendance phone is approved' : 'Your attendance phone request was rejected',
      message: action === 'approve'
        ? 'You can now mark attendance from your new phone.'
        : 'Your attendance phone has not changed. Speak to your supervisor if you still need it.',
      priority: 'normal',
      metadata: { staff_phone_request_id: r.id },
    });

    res.json({ ok: true, status: action === 'approve' ? 'approved' : 'rejected' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Error answering attendance phone request:', err.message);
    res.status(500).json({ error: 'Failed to save' });
  } finally {
    client.release();
  }
});

// DELETE /:staffId - forget someone's phone; their next punch registers the phone they use
router.delete('/:staffId', async (req, res) => {
  try {
    const who = await managerCentre(req, res);
    if (!who) return;
    const staffId = parseInt(req.params.staffId, 10) || 0;
    if (staffId === Number(req.user.id)) {
      return res.status(403).json({ error: 'Someone else has to remove your own phone' });
    }
    const gone = await pool.query(
      `DELETE FROM staff_phones p USING staff s
       WHERE p.staff_id = s.id AND s.id = $1 AND s.centre_id = $2
       RETURNING s.name, p.label`,
      [staffId, who.centreId]
    );
    if (gone.rows.length === 0) return res.status(404).json({ error: 'No phone is registered for this person' });

    await logActivity({
      centre_id: who.centreId,
      related_type: 'staff',
      related_id: staffId,
      action: 'Attendance phone removed',
      description: `${gone.rows[0].name}: ${gone.rows[0].label || 'Phone'}. Their next punch registers the phone they use.`,
      performed_by: req.user.id,
      performed_by_role: who.role,
    }).catch(() => {});

    res.json({ ok: true });
  } catch (err) {
    console.error('Error removing attendance phone:', err.message);
    res.status(500).json({ error: 'Failed to remove the phone' });
  }
});

export default router;
