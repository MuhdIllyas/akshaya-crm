/* Push notifications: a person switches them on or off for the phone or browser they
   are using, and can send themselves a test. Sending itself is utils/push.js.
   Mounted at /api/push. Table: migrations/2026-12-16-push-subscriptions.sql */

import express from 'express';
import pool from '../db.js';
import { authMiddleware } from './staff.js';
import { pushEnabled, pushPublicKey, pushToStaff } from '../utils/push.js';

const router = express.Router();
router.use(authMiddleware(['staff', 'admin', 'superadmin'])); // "staff" lets supervisors in too

const text = (v, max) => String(v ?? '').trim().slice(0, max);
// A push service address: https only, a sane length
const validEndpoint = (v) => typeof v === 'string' && v.length <= 1000 && /^https:\/\/[^\s]+$/.test(v);

// The key the browser needs to subscribe, and whether THIS browser is switched on
router.get('/status', async (req, res) => {
  try {
    const endpoint = text(req.query.endpoint, 1000);
    let on = false;
    if (endpoint) {
      const r = await pool.query(`SELECT 1 FROM push_subscriptions WHERE endpoint = $1 AND staff_id = $2`, [endpoint, req.user.id]);
      on = r.rows.length > 0;
    }
    res.json({ available: pushEnabled(), publicKey: pushPublicKey(), on });
  } catch (err) {
    console.error('push status error:', err);
    res.status(500).json({ error: 'Could not check notifications' });
  }
});

// Switch on for this browser. The same browser signed in as someone else moves to them.
router.post('/subscribe', async (req, res) => {
  if (!pushEnabled()) return res.status(503).json({ error: 'Phone notifications are not set up on the server yet' });
  const sub = req.body?.subscription;
  const endpoint = sub?.endpoint;
  const p256dh = text(sub?.keys?.p256dh, 200);
  const auth = text(sub?.keys?.auth, 100);
  if (!validEndpoint(endpoint) || !p256dh || !auth) return res.status(400).json({ error: 'This browser did not give a usable subscription' });
  try {
    await pool.query(
      `INSERT INTO push_subscriptions (staff_id, kind, endpoint, p256dh, auth, device)
       VALUES ($1, 'web', $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE
         SET staff_id = EXCLUDED.staff_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
             device = EXCLUDED.device, fail_count = 0`,
      [req.user.id, endpoint, p256dh, auth, text(req.body?.device, 40) || null]
    );
    res.json({ on: true });
  } catch (err) {
    console.error('push subscribe error:', err);
    res.status(500).json({ error: 'Could not switch notifications on' });
  }
});

// Switch off for this browser (also called when signing out)
router.post('/unsubscribe', async (req, res) => {
  const endpoint = text(req.body?.endpoint, 1000);
  if (!endpoint) return res.status(400).json({ error: 'endpoint required' });
  try {
    await pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1 AND staff_id = $2`, [endpoint, req.user.id]);
    res.json({ on: false });
  } catch (err) {
    console.error('push unsubscribe error:', err);
    res.status(500).json({ error: 'Could not switch notifications off' });
  }
});

// "Send me a test"
router.post('/test', async (req, res) => {
  if (!pushEnabled()) return res.status(503).json({ error: 'Phone notifications are not set up on the server yet' });
  try {
    const sent = await pushToStaff(req.user.id, (role) => ({
      title: 'Sahayi notifications are on',
      body: 'This is a test. You will see new notifications here.',
      tag: 'test',
      url: `/dashboard/${['admin', 'superadmin'].includes(String(role).toLowerCase()) ? String(role).toLowerCase() : 'staff'}/notifications`,
    }));
    if (!sent) return res.status(409).json({ error: 'No phone or browser is switched on for you' });
    res.json({ sent });
  } catch (err) {
    console.error('push test error:', err);
    res.status(500).json({ error: 'Could not send the test' });
  }
});

export default router;
