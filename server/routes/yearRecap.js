// Year recap (see utils/yearRecap.js).
//   GET  /api/yearrecap/pending        (staff, supervisor) → { year } when last year's recap is waiting, else { year: null }
//   GET  /api/yearrecap/years          (staff, supervisor) → { years: [2026, …] } finished years they can replay
//   GET  /api/yearrecap/mine/:year     (staff, supervisor) → { recap, message }
//   POST /api/yearrecap/mine/:year/seen
//   GET  /api/yearrecap/preview?staffId= (admin, superadmin) → Jan–Feb: last year's recap (saved copy if any);
//                                        otherwise this year so far. Never saves.
//   GET  /api/yearrecap/message        (admin, superadmin; superadmin: ?centre_id, none = organization-wide)
//   PUT  /api/yearrecap/message        { text, signature [, centre_id] }

import express from 'express';
import pool from '../db.js';
import { authMiddleware } from './staff.js';
import {
  computeRecap, getFrozenRecap, isStaleTest, messageFor, recapWindowOpen, recapYearNow, saveMessage,
} from '../utils/yearRecap.js';

const router = express.Router();
const STAFF = authMiddleware(['staff', 'supervisor']);
const ADMIN = authMiddleware(['admin', 'superadmin']);
const isSuper = (req) => String(req.user?.role || '').toLowerCase() === 'superadmin';

const yearParam = (v) => {
  const y = Number.parseInt(v, 10);
  return Number.isInteger(y) && y >= 2000 && y < recapYearNow() ? y : null;
};

const fail = (res, label, err) => {
  console.error(`year recap ${label}:`, err.message);
  res.status(500).json({ error: err.code === '42P01' ? 'Run the year-recap migration first' : 'Could not load the year recap' });
};

router.get('/pending', STAFF, async (req, res) => {
  try {
    if (!recapWindowOpen()) return res.json({ year: null });
    const year = recapYearNow() - 1;
    const recap = await getFrozenRecap(Number(req.user.id), year);
    res.json({ year: recap && !recap.seen_at ? year : null });
  } catch (err) { fail(res, 'pending', err); }
});

router.get('/years', STAFF, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT DISTINCT y FROM (
        SELECT EXTRACT(YEAR FROM created_at)::int AS y FROM service_entries WHERE staff_id = $1
        UNION SELECT EXTRACT(YEAR FROM date)::int FROM attendance WHERE staff_id = $1
      ) x WHERE y < $2 ORDER BY y DESC`, [req.user.id, recapYearNow()]);
    res.json({ years: rows.map((r) => r.y) });
  } catch (err) { fail(res, 'years', err); }
});

router.get('/mine/:year', STAFF, async (req, res) => {
  const year = yearParam(req.params.year);
  if (!year) return res.status(400).json({ error: 'That year has not finished yet' });
  try {
    const recap = await getFrozenRecap(Number(req.user.id), year);
    if (!recap) return res.status(404).json({ error: `Nothing to recap for ${year}` });
    res.json({ recap: recap.data, message: await messageFor(req.user.centre_id) });
  } catch (err) { fail(res, 'load', err); }
});

router.post('/mine/:year/seen', STAFF, async (req, res) => {
  const year = yearParam(req.params.year);
  if (!year) return res.status(400).json({ error: 'Bad year' });
  try {
    await pool.query(
      `UPDATE staff_year_recaps SET seen_at = COALESCE(seen_at, NOW()) WHERE staff_id = $1 AND year = $2`,
      [req.user.id, year]);
    res.json({ ok: true });
  } catch (err) { fail(res, 'seen', err); }
});

/* Admin preview: how a staff member's recap looks, with this year's figures so far. */
router.get('/preview', ADMIN, async (req, res) => {
  const staffId = Number(req.query.staffId);
  if (!Number.isInteger(staffId) || staffId <= 0) return res.status(400).json({ error: 'Pick a staff member' });
  try {
    const { rows } = await pool.query(`SELECT centre_id FROM staff WHERE id = $1`, [staffId]);
    if (!rows[0]) return res.status(404).json({ error: 'Staff member not found' });
    if (!isSuper(req) && Number(rows[0].centre_id) !== Number(req.user.centre_id)) {
      return res.status(403).json({ error: 'Only staff in your centre' });
    }
    // In January and February staff are watching last year's recap, so show that one:
    // the saved copy if they've opened it, else worked out now (and not saved).
    // The rest of the year: this year so far.
    const lastYear = recapWindowOpen();
    const year = recapYearNow() - (lastYear ? 1 : 0);
    let data = null;
    if (lastYear) {
      const saved = await pool.query(
        `SELECT data FROM staff_year_recaps WHERE staff_id = $1 AND year = $2`, [staffId, year]);
      if (saved.rows[0] && !isStaleTest(saved.rows[0].data)) data = saved.rows[0].data?.empty ? null : saved.rows[0].data;
      else data = (await computeRecap(staffId, year))?.data || null;
    } else {
      data = (await computeRecap(staffId, year))?.data || null;
    }
    if (!data) {
      return res.status(404).json({ error: lastYear ? `No services or attendance for them in ${year}` : 'No services or attendance for them this year yet' });
    }
    res.json({ recap: data, message: await messageFor(rows[0].centre_id), preview: true, year, finished: lastYear });
  } catch (err) { fail(res, 'preview', err); }
});

const messageCentre = (req) => {
  if (!isSuper(req)) return Number(req.user.centre_id) || null;
  const c = Number(req.body?.centre_id ?? req.query.centre_id);
  return Number.isInteger(c) && c > 0 ? c : null;
};

router.get('/message', ADMIN, async (req, res) => {
  try {
    const centreId = messageCentre(req);
    res.json({ centre_id: centreId, ...(await messageFor(centreId)) });
  } catch (err) { fail(res, 'message', err); }
});

router.put('/message', ADMIN, async (req, res) => {
  const text = String(req.body?.text || '').trim();
  if (text.length > 1200) return res.status(400).json({ error: 'Keep the message under 1,200 characters' });
  try {
    const centreId = messageCentre(req);
    if (!isSuper(req) && !centreId) return res.status(400).json({ error: 'Your account has no centre' });
    const saved = await saveMessage(centreId, { text, signature: req.body?.signature }, req.user.id);
    res.json({ centre_id: centreId, ...saved });
  } catch (err) {
    console.error('year recap save message:', err.message);
    res.status(500).json({ error: err.code === '42P01' ? 'Run the org-settings migration first' : 'Could not save the message' });
  }
});

export default router;
