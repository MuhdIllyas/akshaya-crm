// Encrypts small secrets (Gmail app passwords) before they go into the database.
// AES-256-GCM; the key comes from MAIL_SECRET_KEY, or JWT_SECRET when that isn't set.
// Changing the key makes saved secrets unreadable: they then have to be entered again.

import crypto from "crypto";

function key() {
  const secret = process.env.MAIL_SECRET_KEY || process.env.JWT_SECRET;
  if (!secret) throw new Error("MAIL_SECRET_KEY (or JWT_SECRET) is not set");
  return crypto.createHash("sha256").update(String(secret)).digest();
}

export function seal(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), enc.toString("base64")].join(":");
}

export function unseal(sealed) {
  const [v, iv, tag, enc] = String(sealed || "").split(":");
  if (v !== "v1" || !iv || !tag || !enc) throw new Error("Saved secret is not readable");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(enc, "base64")), decipher.final()]).toString("utf8");
}
