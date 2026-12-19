// The picture at the top of the WhatsApp bill reminder (Communication Settings → Template Mappings).
// One per WhatsApp account. WhatsApp downloads it from its public link each time a reminder is sent.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import axios from "axios";
import multer from "multer";
import { orgUploadPath } from "../tenancy/uploads.js";
import { apiBaseUrl } from "../tenancy/links.js";

const FOLDER = "template-images";
const MAX_BYTES = 5 * 1024 * 1024; // WhatsApp's own limit for a picture

const uploadOne = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } }).single("image");

export const imageUpload = (req, res, next) =>
  uploadOne(req, res, (err) => {
    if (!err) return next();
    const tooBig = err.code === "LIMIT_FILE_SIZE";
    res.status(tooBig ? 413 : 400).json({ error: tooBig ? "That picture is larger than 5 MB" : "Could not read the picture" });
  });

/** "png" or "jpg" from the file's own first bytes; null for anything else. */
export const imageType = (b) => {
  if (!Buffer.isBuffer(b) || b.length < 8) return null;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "jpg" : null;
};

/** Saves the picture and returns its path, "/uploads/…". */
export const saveImage = async (buffer, type) => {
  const { dir, url } = orgUploadPath(FOLDER);
  const name = `${crypto.randomUUID()}.${type}`;
  await fs.promises.writeFile(path.join(dir, name), buffer);
  return `${url}/${name}`;
};

/** Only ever touches this organization's own folder. */
export const deleteImage = async (url) => {
  const folder = orgUploadPath(FOLDER);
  if (!url?.startsWith(`${folder.url}/`)) return;
  await fs.promises.unlink(path.join(folder.dir, path.basename(url))).catch(() => {});
};

export const publicLink = (url) => `${apiBaseUrl()}${url}`;

/** Whether the picture opens at its public link. WhatsApp gives no error when it doesn't: the message just never arrives. */
export const opensPublicly = (url) =>
  axios.get(publicLink(url), { timeout: 8000, responseType: "arraybuffer", maxContentLength: MAX_BYTES })
    .then((r) => !!imageType(Buffer.from(r.data)), () => false);
