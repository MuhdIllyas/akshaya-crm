/* Scan to desk (server/routes/deskScans.js): scans sent from the phone wait in a
   private list for the same person on their computer. Files are fetched with the
   login token and never through a public link. */

const API = import.meta.env.VITE_API_URL;
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` });

const fail = async (res) => {
  const data = await res.json().catch(() => ({}));
  throw new Error(data.error || `Failed (${res.status})`);
};

export const uploadScan = async (blob, { name, pages = 1, notify = false }) => {
  const body = new FormData();
  body.append("name", name);
  body.append("pages", String(pages));
  if (notify) body.append("notify", "1");
  body.append("file", blob, blob.type === "application/pdf" ? "scan.pdf" : "scan.jpg");
  const res = await fetch(`${API}/api/scans`, { method: "POST", headers: auth(), body });
  if (!res.ok) await fail(res);
  return res.json();
};

export const listScans = async () => {
  const res = await fetch(`${API}/api/scans`, { headers: auth() });
  if (!res.ok) await fail(res);
  return res.json(); // { keep_days, scans }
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
