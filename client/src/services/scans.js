/* Phone <-> desk inbox (server/routes/deskScans.js): scans, signatures, photos, files
   and text sent from the phone wait in a private list for the same person on their
   computer, and the other way round. Files are fetched with the login token and never
   through a public link. Customer upload links: server/routes/customerUploads.js. */

const API = import.meta.env.VITE_API_URL;
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` });

const fail = async (res) => {
  const data = await res.json().catch(() => ({}));
  throw new Error(data.error || `Failed (${res.status})`);
};

const FILE_NAMES = { "application/pdf": "scan.pdf", "image/png": "scan.png" };

/** kind: scan | signature | photo | file. direction: to_desk | to_phone. */
export const uploadScan = async (blob, { name, pages = 1, notify = false, kind = "scan", direction = "to_desk" }) => {
  const body = new FormData();
  body.append("name", name);
  body.append("pages", String(pages));
  body.append("kind", kind);
  body.append("direction", direction);
  if (notify) body.append("notify", "1");
  body.append("file", blob, FILE_NAMES[blob.type] || "scan.jpg");
  const res = await fetch(`${API}/api/scans`, { method: "POST", headers: auth(), body });
  if (!res.ok) await fail(res);
  return res.json();
};

export const sendText = async (text, direction = "to_desk") => {
  const res = await fetch(`${API}/api/scans/text`, {
    method: "POST",
    headers: { ...auth(), "Content-Type": "application/json" },
    body: JSON.stringify({ text, direction }),
  });
  if (!res.ok) await fail(res);
  return res.json();
};

export const listScans = async (direction = "to_desk") => {
  const res = await fetch(`${API}/api/scans?direction=${direction}`, { headers: auth() });
  if (!res.ok) await fail(res);
  return res.json(); // { keep_days, direction, scans }
};

export const fetchScanFile = async (id, { download = false } = {}) => {
  const res = await fetch(`${API}/api/scans/${id}/file${download ? "?download=1" : ""}`, { headers: auth() });
  if (!res.ok) await fail(res);
  return res.blob();
};

export const deleteScan = async (id) => {
  const res = await fetch(`${API}/api/scans/${id}`, { method: "DELETE", headers: auth() });
  if (!res.ok) await fail(res);
  return res.json();
};

// ---------- customer upload links (staff) ----------

export const createUploadLink = async ({ customerName, minutes = 30, maxFiles = 10 }) => {
  const res = await fetch(`${API}/api/scan-links`, {
    method: "POST",
    headers: { ...auth(), "Content-Type": "application/json" },
    body: JSON.stringify({ customer_name: customerName, minutes, max_files: maxFiles }),
  });
  if (!res.ok) await fail(res);
  return res.json(); // link + url (the url is only given here)
};

export const listUploadLinks = async () => {
  const res = await fetch(`${API}/api/scan-links`, { headers: auth() });
  if (!res.ok) await fail(res);
  return res.json(); // { links }
};

export const getUploadLink = async (id) => {
  const res = await fetch(`${API}/api/scan-links/${id}`, { headers: auth() });
  if (!res.ok) await fail(res);
  return res.json(); // { link, files }
};

export const closeUploadLink = async (id) => {
  const res = await fetch(`${API}/api/scan-links/${id}`, { method: "DELETE", headers: auth() });
  if (!res.ok) await fail(res);
  return res.json();
};

// ---------- customer upload (public page, no login) ----------

export const openCustomerUpload = async (token) => {
  const res = await fetch(`${API}/api/customer-upload/${encodeURIComponent(token)}`);
  if (!res.ok) await fail(res);
  return res.json(); // { customer_name, centre_name, expires_at, files_left, open }
};

export const sendCustomerFile = async (token, blob, name) => {
  const body = new FormData();
  body.append("file", blob, name);
  const res = await fetch(`${API}/api/customer-upload/${encodeURIComponent(token)}`, { method: "POST", body });
  if (!res.ok) await fail(res);
  return res.json(); // { received, files_left }
};
