/* Phone <-> desk inbox (it began as Scan to desk). A staff member sends something
   from their phone and it is waiting on their desk computer, or the other way round:
   scans, signatures, passport photos, other files and plain text (a number, an
   address, an OTP). Customers' own uploads (routes/customerUploads.js) land here too.
   Each item is private to its staff member, files are stored outside the public
   uploads folder, are only ever sent with their login, and everything is deleted
   after KEEP_DAYS.
   Mounted at /api/scans. Tables: migrations/2026-12-14-desk-scans.sql and
   2026-12-19-desk-inbox.sql */

import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pool from '../db.js';
import { authMiddleware } from './staff.js';
import { orgUploadPath } from '../tenancy/uploads.js';
import notificationService from '../utils/notificationService.js';
import { NOTIFICATION_TYPES, NOTIFICATION_CATEGORIES } from '../utils/notificationTemplates.js';

const router = express.Router();
router.use(authMiddleware(['staff', 'admin', 'superadmin'])); // "staff" lets supervisors in too

export const KEEP_DAYS = 7;
const MAX_BYTES = 15 * 1024 * 1024;
const MAX_WAITING = 100; // per person
export const TYPES = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png' };
export const MAX_TEXT = 4000;
const KINDS = ['scan', 'signature', 'photo', 'file'];
const DIRECTIONS = ['to_desk', 'to_phone'];
const pick = (value, allowed) => (allowed.includes(value) ? value : allowed[0]);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } });

/** The file must really be what it says: a PDF starts with %PDF-, a JPEG with FF D8 FF,
    a PNG with 89 50 4E 47 0D 0A 1A 0A. */
export function sniffType(buf) {
  if (!buf || buf.length < 8) return null;
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

/** A safe name to show and download: no folders, no odd characters, the right ending. */
export function cleanFileName(name, ext) {
  const base = String(name || '')
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${base || 'Scan'}${ext}`;
}

const absolute = (storedPath) => path.join(process.cwd(), storedPath);
const removeFile = (storedPath) => (storedPath ? fs.promises.unlink(absolute(storedPath)).catch(() => {}) : Promise.resolve());

// Rows and files older than KEEP_DAYS go whenever anyone opens or adds to their list,
// everyone's at once: a customer's documents must not stay just because one staff
// member stopped using this. (staffId is kept for the callers; the sweep is for all.)
// eslint-disable-next-line no-unused-vars
export async function removeOld(staffId) {
  const old = await pool.query(
    `DELETE FROM desk_scans WHERE created_at < NOW() - ($1 || ' days')::interval RETURNING stored_path`,
    [String(KEEP_DAYS)]
  );
  await Promise.all(old.rows.map((r) => removeFile(r.stored_path)));
}

/** Room for one more item in this person's inbox? (an error message, or null) */
export async function inboxFull(staffId) {
  const waiting = await pool.query('SELECT COUNT(*)::int AS n FROM desk_scans WHERE staff_id = $1', [staffId]);
  return waiting.rows[0].n >= MAX_WAITING
    ? `There are already ${MAX_WAITING} items waiting. Delete some first.`
    : null;
}

/** Write the file into the staff member's private folder. Returns the stored path. */
export async function storeFile(staffId, buffer, mime) {
  const folder = orgUploadPath(`scans/staff_${Number(staffId)}`, 'private_uploads');
  const stored = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${TYPES[mime]}`;
  await fs.promises.writeFile(path.join(folder.dir, stored), buffer);
  return `${folder.rel}/${stored}`;
}
export { removeFile };

export const LIST_COLUMNS = 'id, kind, direction, file_name, mime_type, size_bytes, pages, body, from_label, upload_link_id, created_at, downloaded_at';

// One alert on the receiving side: the desk's list, or the phone's
function tellReceiver(req, row, title, message) {
  notificationService.createNotification({
    recipientStaffId: req.user.id,
    senderStaffId: req.user.id,
    centreId: req.user.centre_id,
    relatedEntityType: 'desk_scan',
    relatedEntityId: row.id,
    type: NOTIFICATION_TYPES.SYSTEM,
    category: NOTIFICATION_CATEGORIES.WORK,
    title,
    message,
    priority: 'normal',
    metadata: { desk_scan_id: row.id, direction: row.direction, kind: row.kind },
  }).catch((err) => console.error('Inbox notification failed:', err.message));
}

const TITLES = {
  to_desk: { scan: 'Scan from your phone', signature: 'Signature from your phone', photo: 'Photo from your phone', file: 'File from your phone', text: 'Text from your phone' },
  to_phone: { scan: 'File from your desk', signature: 'File from your desk', photo: 'File from your desk', file: 'File from your desk', text: 'Text from your desk' },
};

// POST /api/scans  (multipart: file, name, pages, notify, kind, direction)
router.post('/', (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    res.status(tooBig ? 413 : 400).json({ error: tooBig ? 'That scan is larger than 15 MB. Choose a smaller target size.' : 'Could not read the upload' });
  });
}, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file was sent' });
  const mime = sniffType(req.file.buffer);
  if (!mime) return res.status(400).json({ error: 'Only PDF, JPG and PNG files can be sent' });
  const kind = pick(req.body.kind, KINDS);
  const direction = pick(req.body.direction, DIRECTIONS);

  let storedPath = null;
  try {
    await removeOld(req.user.id);
    const full = await inboxFull(req.user.id);
    if (full) return res.status(409).json({ error: full });

    storedPath = await storeFile(req.user.id, req.file.buffer, mime);
    const pages = Math.min(Math.max(parseInt(req.body.pages, 10) || 1, 1), 200);
    const fileName = cleanFileName(req.body.name, TYPES[mime]);
    const row = await pool.query(
      `INSERT INTO desk_scans (staff_id, centre_id, kind, direction, file_name, stored_path, mime_type, size_bytes, pages)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${LIST_COLUMNS}`,
      [req.user.id, req.user.centre_id || null, kind, direction, fileName, storedPath, mime, req.file.size, pages]
    );

    // The sender asks for this on the last file of a batch, so the other end gets one alert
    if (req.body.notify === '1') {
      const where = direction === 'to_phone' ? 'on your phone' : 'on your desk';
      tellReceiver(req, row.rows[0], TITLES[direction][kind], `${fileName} is ready ${where} in Phone ↔ Desk.`);
    }

    res.status(201).json(row.rows[0]);
  } catch (err) {
    if (storedPath) await removeFile(storedPath);
    console.error('Error saving scan:', err.message);
    res.status(500).json({ error: 'Failed to save the scan' });
  }
});

// POST /api/scans/text  { text, direction }  -> a piece of text for the other device
router.post('/text', async (req, res) => {
  const text = String(req.body?.text ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) return res.status(400).json({ error: 'Type or paste something to send' });
  if (text.length > MAX_TEXT) return res.status(400).json({ error: `Text can be up to ${MAX_TEXT} characters` });
  const direction = pick(req.body?.direction, DIRECTIONS);
  try {
    await removeOld(req.user.id);
    const full = await inboxFull(req.user.id);
    if (full) return res.status(409).json({ error: full });
    const label = text.split('\n')[0].slice(0, 60);
    const row = await pool.query(
      `INSERT INTO desk_scans (staff_id, centre_id, kind, direction, file_name, body, size_bytes)
       VALUES ($1, $2, 'text', $3, $4, $5, $6) RETURNING ${LIST_COLUMNS}`,
      [req.user.id, req.user.centre_id || null, direction, label, text, Buffer.byteLength(text)]
    );
    tellReceiver(req, row.rows[0], TITLES[direction].text, label.length < text.length ? `${label}…` : label);
    res.status(201).json(row.rows[0]);
  } catch (err) {
    console.error('Error saving text:', err.message);
    res.status(500).json({ error: 'Failed to send the text' });
  }
});

// GET /api/scans?direction=to_desk|to_phone  -> my items for that end, newest first
router.get('/', async (req, res) => {
  const direction = pick(req.query.direction, DIRECTIONS);
  try {
    await removeOld(req.user.id);
    const r = await pool.query(
      `SELECT ${LIST_COLUMNS} FROM desk_scans WHERE staff_id = $1 AND direction = $2 ORDER BY created_at DESC, id DESC`,
      [req.user.id, direction]
    );
    res.json({ keep_days: KEEP_DAYS, direction, scans: r.rows });
  } catch (err) {
    console.error('Error loading scans:', err.message);
    res.status(500).json({ error: 'Failed to load scans' });
  }
});

// GET /api/scans/:id/file  -> the file itself (owner only). ?download=1 marks it as taken.
router.get('/:id/file', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid scan' });
  try {
    const r = await pool.query(
      'SELECT file_name, stored_path, mime_type FROM desk_scans WHERE id = $1 AND staff_id = $2',
      [id, req.user.id]
    );
    if (r.rows.length === 0) return res.status(404).json({ error: 'Scan not found' });
    const scan = r.rows[0];
    if (!scan.stored_path) return res.status(404).json({ error: 'This item has no file' });
    const file = absolute(scan.stored_path);
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'The file is no longer on the server' });

    if (req.query.download === '1') {
      await pool.query('UPDATE desk_scans SET downloaded_at = COALESCE(downloaded_at, NOW()) WHERE id = $1', [id]);
    }
    res.setHeader('Content-Type', scan.mime_type);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(scan.file_name)}`);
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch (err) {
    console.error('Error sending scan:', err.message);
    res.status(500).json({ error: 'Failed to open the scan' });
  }
});

// DELETE /api/scans/:id  (owner only)
router.delete('/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid scan' });
  try {
    const r = await pool.query('DELETE FROM desk_scans WHERE id = $1 AND staff_id = $2 RETURNING stored_path', [id, req.user.id]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'Scan not found' });
    await removeFile(r.rows[0].stored_path);
    res.json({ id, deleted: true });
  } catch (err) {
    console.error('Error deleting scan:', err.message);
    res.status(500).json({ error: 'Failed to delete the scan' });
  }
});

export default router;
