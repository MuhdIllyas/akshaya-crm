// A staff member's background photo (My Profile → Background photo).
// The browser shrinks the picture to a JPEG and reads its colours; the server stores both.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import pool from "../db.js";
import { orgUploadPath } from "../tenancy/uploads.js";

const FOLDER = "staff-backgrounds";
const MAX_BYTES = 3 * 1024 * 1024;

// Kept in memory so nothing reaches the public uploads folder before it is checked.
const uploadOne = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } }).single("photo");

/** Multer with plain error messages instead of the default 500. */
export const backgroundUpload = (req, res, next) =>
  uploadOne(req, res, (err) => {
    if (!err) return next();
    const tooBig = err.code === "LIMIT_FILE_SIZE";
    res.status(tooBig ? 413 : 400).json({ error: tooBig ? "That photo is too large" : "Could not read the photo" });
  });

export const isJpeg = (buffer) =>
  Buffer.isBuffer(buffer) && buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;

const inRange = (value, min, max) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
const isRgb = (value) => Array.isArray(value) && value.length === 3 && value.every((part) => inRange(part, 0, 255));

/**
 * The settings object with only the fields we know, or null if anything is off.
 * The browser turns these numbers into colours, so nothing else may be stored.
 */
export const cleanPhotoSettings = (input) => {
  const { info, pick, blur, cards } = input ?? {};
  if (!info || !Array.isArray(info.found) || info.found.length !== 3) return null;
  if (!info.found.every((colour) => colour && inRange(colour.h, 0, 360) && inRange(colour.c, 0, 0.5))) return null;
  if (!isRgb(info.dark) || !isRgb(info.light) || !inRange(info.mean, 0, 1)) return null;
  if (![0, 1, 2].includes(pick) || !inRange(blur, 0, 24) || !inRange(cards, 40, 95)) return null;
  return {
    info: {
      found: info.found.map(({ h, c }) => ({ h, c })),
      dark: info.dark,
      light: info.light,
      mean: info.mean,
    },
    pick,
    blur,
    cards,
  };
};

export const saveBackgroundFile = async (buffer) => {
  const { dir, url } = orgUploadPath(FOLDER);
  const name = `${crypto.randomUUID()}.jpg`;
  await fs.promises.writeFile(path.join(dir, name), buffer);
  return `${url}/${name}`;
};

/** Removes a stored photo. Only ever touches this organization's background folder. */
export const deleteBackgroundFile = async (url) => {
  if (!url) return;
  const folder = orgUploadPath(FOLDER);
  if (!url.startsWith(`${folder.url}/`)) return;
  await fs.promises.unlink(path.join(folder.dir, path.basename(url))).catch(() => {});
};

/**
 * Login and session-check fields. A separate query on purpose: if the migration has not
 * run yet, staff lose only their photo, not the ability to sign in.
 */
export const getPhotoBackground = async (staffId) => {
  try {
    const { rows } = await pool.query("SELECT ui_photo, ui_photo_settings FROM staff WHERE id = $1", [staffId]);
    return { ui_photo: rows[0]?.ui_photo ?? null, ui_photo_settings: rows[0]?.ui_photo_settings ?? null };
  } catch (err) {
    console.error("Error reading background photo:", err.message);
    return { ui_photo: null, ui_photo_settings: null };
  }
};
