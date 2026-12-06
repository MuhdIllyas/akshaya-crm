/* Flagged entries: a supervisor or admin sends a service entry back to the staff
   member who made it, with the reason. The staff member fixes the entry (with the
   usual edit rules) and replies; the supervisor closes it.
   Mounted at /api/entry-flags. Table: migrations/2026-12-13-entry-flags.sql */

import express from 'express';
import pool from '../db.js';
import { authMiddleware } from './staff.js';
import notificationService from '../utils/notificationService.js';
import { NOTIFICATION_TYPES, NOTIFICATION_CATEGORIES } from '../utils/notificationTemplates.js';
import { ENTRY_MANAGERS } from '../utils/roles.js';

const router = express.Router();
router.use(authMiddleware(['staff', 'admin', 'superadmin'])); // "staff" lets supervisors in too

const isManager = (req) => ENTRY_MANAGERS.includes(String(req.user.role || '').toLowerCase());
const sameCentre = (req, centreId) =>
  req.user.role === 'superadmin' || Number(centreId) === Number(req.user.centre_id);
const clean = (v) => String(v ?? '').trim();
const MAX_TEXT = 500;

// A flag with the entry it is about (created_at of an entry is a naive IST timestamp)
const FLAG_SELECT = `
  SELECT f.id, f.entry_id, f.status, f.reason, f.reply, f.created_at, f.replied_at, f.resolved_at,
         f.staff_id, f.flagged_by, fb.name AS flagged_by_name, st.name AS staff_name,
         se.customer_name, se.phone, se.service_charges, se.department_charges, se.total_charges,
         se.status AS entry_status, se.is_edited,
         TO_CHAR(se.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS entry_created_at,
         s.name AS service_name, sc.name AS subcategory_name
  FROM entry_flags f
  JOIN service_entries se ON se.id = f.entry_id
  LEFT JOIN services s ON s.id = se.category_id
  LEFT JOIN subcategories sc ON sc.id = se.subcategory_id
  LEFT JOIN staff fb ON fb.id = f.flagged_by
  LEFT JOIN staff st ON st.id = f.staff_id`;

const notify = (args) => notificationService.createNotification(args).catch((err) => {
  console.error('Entry flag notification failed:', err.message);
});

// POST /api/entry-flags  { entry_id, reason }  (supervisor, admin, superadmin)
router.post('/', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ error: 'Only a supervisor or admin can flag an entry' });
  const entryId = parseInt(req.body.entry_id, 10);
  const reason = clean(req.body.reason);
  if (!Number.isInteger(entryId)) return res.status(400).json({ error: 'entry_id is required' });
  if (!reason) return res.status(400).json({ error: 'Say what needs checking' });
  if (reason.length > MAX_TEXT) return res.status(400).json({ error: `Keep it under ${MAX_TEXT} characters` });

  try {
    const entry = await pool.query(
      `SELECT se.id, se.staff_id, se.customer_name, st.centre_id
       FROM service_entries se JOIN staff st ON st.id = se.staff_id WHERE se.id = $1`,
      [entryId]
    );
    if (entry.rows.length === 0) return res.status(404).json({ error: 'Entry not found' });
    const e = entry.rows[0];
    if (!sameCentre(req, e.centre_id)) return res.status(403).json({ error: 'That entry belongs to another centre' });
    if (Number(e.staff_id) === Number(req.user.id)) {
      return res.status(400).json({ error: 'This is your own entry. Edit it directly.' });
    }

    let flag;
    try {
      flag = await pool.query(
        `INSERT INTO entry_flags (entry_id, centre_id, staff_id, flagged_by, reason)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [entryId, e.centre_id, e.staff_id, req.user.id, reason]
      );
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ error: 'This entry is already flagged' });
      throw err;
    }

    await notify({
      recipientStaffId: e.staff_id,
      senderStaffId: req.user.id,
      centreId: e.centre_id,
      relatedEntityType: 'service_entry',
      relatedEntityId: entryId,
      type: NOTIFICATION_TYPES.PAYMENT,
      category: NOTIFICATION_CATEGORIES.FINANCE,
      title: `Entry #${entryId} needs a check`,
      message: `${e.customer_name || 'An entry'}: ${reason}`,
      priority: 'high',
      metadata: { entry_flag_id: flag.rows[0].id, entry_id: entryId },
    });

    const row = await pool.query(`${FLAG_SELECT} WHERE f.id = $1`, [flag.rows[0].id]);
    res.status(201).json(row.rows[0]);
  } catch (err) {
    console.error('Error flagging entry:', err.message);
    res.status(500).json({ error: 'Failed to flag the entry' });
  }
});

// GET /api/entry-flags/mine  -> flags waiting for me
router.get('/mine', async (req, res) => {
  try {
    const r = await pool.query(
      `${FLAG_SELECT} WHERE f.staff_id = $1 AND f.status = 'open' ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    res.json(r.rows);
  } catch (err) {
    console.error('Error loading my flagged entries:', err.message);
    res.status(500).json({ error: 'Failed to load flagged entries' });
  }
});

// GET /api/entry-flags  -> the centre's unresolved flags (supervisor, admin, superadmin)
router.get('/', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ error: 'Not allowed' });
  try {
    const superadmin = req.user.role === 'superadmin';
    const r = await pool.query(
      `${FLAG_SELECT} WHERE f.status <> 'resolved' ${superadmin ? '' : 'AND f.centre_id = $1'} ORDER BY f.created_at DESC`,
      superadmin ? [] : [req.user.centre_id]
    );
    res.json(r.rows);
  } catch (err) {
    console.error('Error loading flagged entries:', err.message);
    res.status(500).json({ error: 'Failed to load flagged entries' });
  }
});

// POST /api/entry-flags/:id/reply  { reply }  (the staff member it was sent to)
router.post('/:id/reply', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const reply = clean(req.body.reply);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid flag' });
  if (!reply) return res.status(400).json({ error: 'Write a note for the supervisor' });
  if (reply.length > MAX_TEXT) return res.status(400).json({ error: `Keep it under ${MAX_TEXT} characters` });

  try {
    const r = await pool.query(
      `UPDATE entry_flags SET status = 'answered', reply = $1, replied_at = NOW()
       WHERE id = $2 AND staff_id = $3 AND status = 'open'
       RETURNING id, entry_id, centre_id, flagged_by`,
      [reply, id, req.user.id]
    );
    if (r.rows.length === 0) return res.status(404).json({ error: 'This flag is not waiting for you' });
    const f = r.rows[0];

    await notify({
      recipientStaffId: f.flagged_by,
      senderStaffId: req.user.id,
      centreId: f.centre_id,
      relatedEntityType: 'service_entry',
      relatedEntityId: f.entry_id,
      type: NOTIFICATION_TYPES.PAYMENT,
      category: NOTIFICATION_CATEGORIES.FINANCE,
      title: `Reply on entry #${f.entry_id}`,
      message: reply,
      priority: 'normal',
      metadata: { entry_flag_id: f.id, entry_id: f.entry_id },
    });

    const row = await pool.query(`${FLAG_SELECT} WHERE f.id = $1`, [id]);
    res.json(row.rows[0]);
  } catch (err) {
    console.error('Error replying to flag:', err.message);
    res.status(500).json({ error: 'Failed to send the reply' });
  }
});

// POST /api/entry-flags/:id/resolve  (supervisor, admin, superadmin)
router.post('/:id/resolve', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ error: 'Not allowed' });
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid flag' });
  try {
    const superadmin = req.user.role === 'superadmin';
    const r = await pool.query(
      `UPDATE entry_flags SET status = 'resolved', resolved_by = $1, resolved_at = NOW()
       WHERE id = $2 AND status <> 'resolved' ${superadmin ? '' : 'AND centre_id = $3'}
       RETURNING id`,
      superadmin ? [req.user.id, id] : [req.user.id, id, req.user.centre_id]
    );
    if (r.rows.length === 0) return res.status(404).json({ error: 'Flag not found or already closed' });
    res.json({ id, status: 'resolved' });
  } catch (err) {
    console.error('Error resolving flag:', err.message);
    res.status(500).json({ error: 'Failed to close the flag' });
  }
});

export default router;
