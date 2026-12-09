/* Scan to desk: a staff member scans a document with their phone (the website's Scan
   page) and it is waiting for them on their desk computer. Each scan is private to
   the person who made it, is stored outside the public uploads folder, is only ever
   sent with their login, and is deleted after KEEP_DAYS.
   Mounted at /api/scans. Table: migrations/2026-12-14-desk-scans.sql */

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
const TYPES = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg' };

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } });

/** The file must really be what it says: a PDF starts with %PDF-, a JPEG with FF D8 FF. */
export function sniffType(buf) {
  if (!buf || buf.length < 5) return null;
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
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
const removeFile = (storedPath) => fs.promises.unlink(absolute(storedPath)).catch(() => {});

// Rows and files older than KEEP_DAYS go whenever someone opens or adds to their list
async function removeOld(staffId) {
  const old = await pool.query(
    `DELETE FROM desk_scans WHERE staff_id = $1 AND created_at < NOW() - ($2 || ' days')::interval RETURNING stored_path`,
    [staffId, String(KEEP_DAYS)]
  );
  await Promise.all(old.rows.map((r) => removeFile(r.stored_path)));
}

const LIST_COLUMNS = 'id, file_name, mime_type, size_bytes, pages, created_at, downloaded_at';

// POST /api/scans  (multipart: file, name, pages, notify)
router.post('/', (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    res.status(tooBig ? 413 : 400).json({ error: tooBig ? 'That scan is larger than 15 MB. Choose a smaller target size.' : 'Could not read the upload' });
  });
}, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file was sent' });
  const mime = sniffType(req.file.buffer);
  if (!mime) return res.status(400).json({ error: 'Only PDF and JPG scans can be sent' });

  let storedPath = null;
  try {
    await removeOld(req.user.id);
    const waiting = await pool.query('SELECT COUNT(*)::int AS n FROM desk_scans WHERE staff_id = $1', [req.user.id]);
    if (waiting.rows[0].n >= MAX_WAITING) {
      return res.status(409).json({ error: `You already have ${MAX_WAITING} scans waiting. Delete some on your computer first.` });
    }

    const folder = orgUploadPath(`scans/staff_${Number(req.user.id)}`, 'private_uploads');
    const stored = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${TYPES[mime]}`;
    storedPath = `${folder.rel}/${stored}`;
    await fs.promises.writeFile(path.join(folder.dir, stored), req.file.buffer);

    const pages = Math.min(Math.max(parseInt(req.body.pages, 10) || 1, 1), 200);
    const fileName = cleanFileName(req.body.name, TYPES[mime]);
    const row = await pool.query(
      `INSERT INTO desk_scans (staff_id, centre_id, file_name, stored_path, mime_type, size_bytes, pages)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${LIST_COLUMNS}`,
      [req.user.id, req.user.centre_id || null, fileName, storedPath, mime, req.file.size, pages]
    );

    // The phone asks for this on the last file of a batch, so the desk gets one alert
    if (req.body.notify === '1') {
      notificationService.createNotification({
        recipientStaffId: req.user.id,
        senderStaffId: req.user.id,
        centreId: req.user.centre_id,
        relatedEntityType: 'desk_scan',
        relatedEntityId: row.rows[0].id,
        type: NOTIFICATION_TYPES.SYSTEM,
        category: NOTIFICATION_CATEGORIES.WORK,
        title: 'Scan from your phone',
        message: `${fileName} is ready in Scans.`,
        priority: 'normal',
        metadata: { desk_scan_id: row.rows[0].id },
      }).catch((err) => console.error('Scan notification failed:', err.message));
    }

    res.status(201).json(row.rows[0]);
  } catch (err) {
    if (storedPath) await removeFile(storedPath);
    console.error('Error saving scan:', err.message);
    res.status(500).json({ error: 'Failed to save the scan' });
  }
});

// GET /api/scans  -> my scans, newest first
router.get('/', async (req, res) => {
  try {
    await removeOld(req.user.id);
    const r = await pool.query(
      `SELECT ${LIST_COLUMNS} FROM desk_scans WHERE staff_id = $1 ORDER BY created_at DESC, id DESC`,
      [req.user.id]
    );
    res.json({ keep_days: KEEP_DAYS, scans: r.rows });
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
