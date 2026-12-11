/* Customer upload: a staff member makes a short-lived link (the desk or phone shows it
   as a QR code), the customer opens it on their own phone and sends photos or PDFs of
   their documents. They land in that staff member's Phone <-> Desk inbox, the same
   private list as Scan to desk, so nothing passes through a staff member's WhatsApp.

   The link's secret is 32 random bytes; only its SHA-256 is stored. A link stops
   working when it runs out of time, when its file limit is reached, or when the staff
   member closes it. The public side is also limited per address, as a second guard.

   Staff side (login):  /api/scan-links            POST, GET, GET /:id, DELETE /:id
   Customer side (none): /api/customer-upload/:token  GET, POST (multipart: file)
   Table: migrations/2026-12-19-desk-inbox.sql */

import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import pool from '../db.js';
import { authMiddleware } from './staff.js';
import { frontendUrl } from '../tenancy/links.js';
import notificationService from '../utils/notificationService.js';
import { NOTIFICATION_TYPES, NOTIFICATION_CATEGORIES } from '../utils/notificationTemplates.js';
import {
  LIST_COLUMNS, TYPES, cleanFileName, inboxFull, removeFile, removeOld, sniffType, storeFile,
} from './deskScans.js';

const MAX_BYTES = 10 * 1024 * 1024;
const MINUTES = [10, 30, 60];
const MAX_FILES = 20;

const hashOf = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const TOKEN_RE = /^[A-Za-z0-9_-]{40,60}$/;

// ---------- staff side ----------

export const staffRouter = express.Router();
staffRouter.use(authMiddleware(['staff', 'admin', 'superadmin']));

const LINK_COLUMNS = 'id, customer_name, max_files, files_received, expires_at, closed_at, created_at';
const isOpen = (l) => !l.closed_at && new Date(l.expires_at) > new Date() && l.files_received < l.max_files;
const withState = (l) => ({ ...l, open: isOpen(l) });

// POST /api/scan-links  { customer_name, minutes, max_files }  -> the link, shown once
staffRouter.post('/', async (req, res) => {
  const customerName = String(req.body?.customer_name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!customerName) return res.status(400).json({ error: "Enter the customer's name" });
  const minutes = MINUTES.includes(Number(req.body?.minutes)) ? Number(req.body.minutes) : 30;
  const maxFiles = Math.min(Math.max(parseInt(req.body?.max_files, 10) || 10, 1), MAX_FILES);
  try {
    // Old links are of no further use; keep the table small
    await pool.query(`DELETE FROM customer_upload_links WHERE staff_id = $1 AND created_at < NOW() - INTERVAL '7 days'`, [req.user.id]);
    const token = crypto.randomBytes(32).toString('base64url');
    const r = await pool.query(
      `INSERT INTO customer_upload_links (token_hash, staff_id, centre_id, customer_name, max_files, expires_at)
       VALUES ($1, $2, $3, $4, $5, NOW() + ($6 || ' minutes')::interval) RETURNING ${LINK_COLUMNS}`,
      [hashOf(token), req.user.id, req.user.centre_id || null, customerName, maxFiles, String(minutes)]
    );
    res.status(201).json({ ...withState(r.rows[0]), url: frontendUrl(`/upload/${token}`) });
  } catch (err) {
    console.error('Error making an upload link:', err.message);
    res.status(500).json({ error: 'Failed to make the link' });
  }
});

// GET /api/scan-links  -> my links from the last day (no secrets: those are shown once)
staffRouter.get('/', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT ${LINK_COLUMNS} FROM customer_upload_links
        WHERE staff_id = $1 AND created_at > NOW() - INTERVAL '1 day' ORDER BY created_at DESC LIMIT 30`,
      [req.user.id]
    );
    res.json({ links: r.rows.map(withState) });
  } catch (err) {
    console.error('Error loading upload links:', err.message);
    res.status(500).json({ error: 'Failed to load the links' });
  }
});

// GET /api/scan-links/:id  -> one link and the files that came in through it
staffRouter.get('/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid link' });
  try {
    const r = await pool.query(`SELECT ${LINK_COLUMNS} FROM customer_upload_links WHERE id = $1 AND staff_id = $2`, [id, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Link not found' });
    const files = await pool.query(
      `SELECT ${LIST_COLUMNS} FROM desk_scans WHERE staff_id = $1 AND upload_link_id = $2 ORDER BY created_at, id`,
      [req.user.id, id]
    );
    res.json({ link: withState(r.rows[0]), files: files.rows });
  } catch (err) {
    console.error('Error loading an upload link:', err.message);
    res.status(500).json({ error: 'Failed to load the link' });
  }
});

// DELETE /api/scan-links/:id  -> close it now (the files already sent stay)
staffRouter.delete('/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid link' });
  try {
    const r = await pool.query(
      `UPDATE customer_upload_links SET closed_at = COALESCE(closed_at, NOW())
        WHERE id = $1 AND staff_id = $2 RETURNING ${LINK_COLUMNS}`,
      [id, req.user.id]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Link not found' });
    res.json({ link: withState(r.rows[0]) });
  } catch (err) {
    console.error('Error closing an upload link:', err.message);
    res.status(500).json({ error: 'Failed to close the link' });
  }
});

// ---------- customer side (no login) ----------

export const publicRouter = express.Router();

// A small per-address limit on the public side: plenty for a customer sending 20
// photos, far too few to try links at random (which 32 random bytes rule out anyway).
const WINDOW_MS = 10 * 60 * 1000;
const PER_WINDOW = 60;
const hits = new Map(); // ip -> { n, since }
function limited(req) {
  const now = Date.now();
  const ip = req.ip || req.socket?.remoteAddress || '?';
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.since > WINDOW_MS) hits.delete(k);
  const h = hits.get(ip);
  if (!h || now - h.since > WINDOW_MS) { hits.set(ip, { n: 1, since: now }); return false; }
  h.n += 1;
  return h.n > PER_WINDOW;
}
publicRouter.use((req, res, next) => {
  if (limited(req)) return res.status(429).json({ error: 'Too many tries. Please wait a few minutes.' });
  res.setHeader('Cache-Control', 'no-store');
  next();
});

const CLOSED = 'This link has expired or is closed. Please ask the centre for a new one.';

async function findLink(token) {
  if (!TOKEN_RE.test(String(token || ''))) return null;
  const r = await pool.query(
    `SELECT l.*, c.name AS centre_name
       FROM customer_upload_links l LEFT JOIN centres c ON c.id = l.centre_id
      WHERE l.token_hash = $1`,
    [hashOf(token)]
  );
  return r.rows[0] || null;
}

const publicView = (l) => ({
  customer_name: l.customer_name,
  centre_name: l.centre_name || null,
  expires_at: l.expires_at,
  files_left: Math.max(0, l.max_files - l.files_received),
  open: isOpen(l),
});

// GET /api/customer-upload/:token
publicRouter.get('/:token', async (req, res) => {
  try {
    const link = await findLink(req.params.token);
    if (!link) return res.status(404).json({ error: CLOSED });
    res.json(publicView(link));
  } catch (err) {
    console.error('Error opening an upload link:', err.message);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } });

// POST /api/customer-upload/:token  (multipart: file)
publicRouter.post('/:token', (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    res.status(tooBig ? 413 : 400).json({ error: tooBig ? 'That file is larger than 10 MB.' : 'Could not read the file' });
  });
}, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file was sent' });
  const mime = sniffType(req.file.buffer);
  if (!mime) return res.status(400).json({ error: 'Only photos (JPG, PNG) and PDF files can be sent' });

  let link = null;
  let claimed = false;
  let storedPath = null;
  try {
    link = await findLink(req.params.token);
    if (!link) return res.status(404).json({ error: CLOSED });

    // Take one of the link's places first, so two quick uploads can't both take the last one
    const claim = await pool.query(
      `UPDATE customer_upload_links SET files_received = files_received + 1
        WHERE id = $1 AND closed_at IS NULL AND expires_at > NOW() AND files_received < max_files
        RETURNING files_received, max_files`,
      [link.id]
    );
    if (!claim.rows.length) return res.status(410).json({ error: CLOSED });
    claimed = true;
    const number = claim.rows[0].files_received;

    await removeOld(link.staff_id);
    const full = await inboxFull(link.staff_id);
    if (full) throw Object.assign(new Error('inbox full'), { status: 409, public: 'The centre cannot take more files just now. Please hand them over at the counter.' });

    storedPath = await storeFile(link.staff_id, req.file.buffer, mime);
    const fileName = cleanFileName(`${link.customer_name} - ${number}`, TYPES[mime]);
    await pool.query(
      `INSERT INTO desk_scans (staff_id, centre_id, kind, direction, file_name, stored_path, mime_type, size_bytes, pages, from_label, upload_link_id)
       VALUES ($1, $2, 'customer', 'to_desk', $3, $4, $5, $6, 1, $7, $8) RETURNING id`,
      [link.staff_id, link.centre_id, fileName, storedPath, mime, req.file.size, link.customer_name, link.id]
    );

    // One notification per link, refreshed as more files come in, not one per file
    notificationService.createOrBumpBulkNotifications({
      recipientStaffIds: [link.staff_id],
      centreId: link.centre_id,
      relatedEntityType: 'upload_link',
      relatedEntityId: link.id,
      type: NOTIFICATION_TYPES.SYSTEM,
      category: NOTIFICATION_CATEGORIES.WORK,
      title: number > 1 ? `${number} documents from ${link.customer_name}` : `Document from ${link.customer_name}`,
      message: number > 1 ? 'They are ready in Phone ↔ Desk.' : `${fileName} is ready in Phone ↔ Desk.`,
      pushUpdates: false,
      priority: 'normal',
      metadata: { upload_link_id: link.id },
    }).catch((err) => console.error('Customer upload notification failed:', err.message));

    res.status(201).json({ received: true, files_left: Math.max(0, claim.rows[0].max_files - number) });
  } catch (err) {
    if (storedPath) await removeFile(storedPath);
    if (claimed) await pool.query('UPDATE customer_upload_links SET files_received = GREATEST(files_received - 1, 0) WHERE id = $1', [link.id]).catch(() => {});
    if (err.status) return res.status(err.status).json({ error: err.public });
    console.error('Error saving a customer upload:', err.message);
    res.status(500).json({ error: 'The file could not be saved. Please try again.' });
  }
});
