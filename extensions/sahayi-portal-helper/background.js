// Keeps the applications staff opened from Sahayi (for 2 hours) and sends what the portal page
// showed back to the Sahayi server that application came from.

const KEEP_MS = 2 * 60 * 60 * 1000;
// Only ever report to Sahayi's own servers
const ALLOWED_API = [/^https:\/\/([a-z0-9-]+\.)*akshayasahayi\.com$/, /^http:\/\/localhost:5000$/];

const apiOrigin = (api) => {
  try {
    const origin = new URL(api).origin;
    return ALLOWED_API.some((re) => re.test(origin)) ? origin : null;
  } catch {
    return null;
  }
};
const cleanNo = (n) => String(n || "").trim().toUpperCase().replace(/[\s/-]/g, "");
const keyFor = (portal, applNo) => `open:${portal}:${cleanNo(applNo)}`;
const LATEST_MS = 10 * 60 * 1000; // a portal page that needs the number filled in (UIDAI)

async function remember(entry) {
  const origin = apiOrigin(entry.api);
  if (!origin) return;
  const saved = { ...entry, applNo: cleanNo(entry.applNo), api: origin, at: Date.now() };
  await chrome.storage.session.set({ [keyFor(entry.portal, entry.applNo)]: saved, [`latest:${entry.portal}`]: saved });
}

/** The application staff opened last on this portal, for filling its number in. */
async function latest(portal) {
  const key = `latest:${portal}`;
  const entry = (await chrome.storage.session.get(key))[key];
  if (!entry || Date.now() - entry.at > LATEST_MS) return null;
  return { applNo: entry.applNo, numberKind: entry.numberKind || null };
}

async function report({ portal, applNo, status, service, code, date }) {
  const key = keyFor(portal, applNo);
  const entry = (await chrome.storage.session.get(key))[key];
  if (!entry || Date.now() - entry.at > KEEP_MS) return { state: "none" };

  try {
    const res = await fetch(`${entry.api}/api/portal-agents/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(entry.org ? { "X-Org-Slug": entry.org } : {}) },
      body: JSON.stringify({ token: entry.token, applNo, status, service, code, date }),
    });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) return { state: "error", message: r.error || `Couldn't update (error ${res.status})` };
    // Sahayi says what it did (older servers don't, so fall back)
    const changed = !!r.statusChanged;
    const message = r.message || r.skipped
      || (changed ? `${status}. Status changed to ${r.statusChanged.to}` : `${status}. Sahayi status not changed.`);
    return { state: "ok", changed, message };
  } catch {
    return { state: "error", message: "Couldn't reach Sahayi. Check the internet connection." };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "remember" && msg.entry) {
    remember(msg.entry);
    return false;
  }
  if (msg?.type === "latest") {
    latest(msg.portal).then(sendResponse);
    return true;
  }
  if (msg?.type === "report") {
    report(msg).then(sendResponse);
    return true; // answers later
  }
  return false;
});
