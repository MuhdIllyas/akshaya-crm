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
const keyFor = (portal, applNo) => `open:${portal}:${applNo}`;

async function remember(entry) {
  const origin = apiOrigin(entry.api);
  if (!origin) return;
  await chrome.storage.session.set({ [keyFor(entry.portal, entry.applNo)]: { ...entry, api: origin, at: Date.now() } });
}

async function report({ portal, applNo, status, service }) {
  const key = keyFor(portal, applNo);
  const entry = (await chrome.storage.session.get(key))[key];
  if (!entry || Date.now() - entry.at > KEEP_MS) return { state: "none" };

  try {
    const res = await fetch(`${entry.api}/api/portal-agents/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(entry.org ? { "X-Org-Slug": entry.org } : {}) },
      body: JSON.stringify({ token: entry.token, applNo, status, service }),
    });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) return { state: "error", message: r.error || `Couldn't update (error ${res.status})` };
    if (r.skipped) return { state: "ok", changed: false, message: r.skipped };
    if (r.statusChanged) return { state: "ok", changed: true, message: `${status}. Status changed to ${r.statusChanged.to}` };
    return { state: "ok", changed: false, message: `${status}. Saved; the status in Sahayi already fits.` };
  } catch {
    return { state: "error", message: "Couldn't reach Sahayi. Check the internet connection." };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "remember" && msg.entry) {
    remember(msg.entry);
    return false;
  }
  if (msg?.type === "report") {
    report(msg).then(sendResponse);
    return true; // answers later
  }
  return false;
});
