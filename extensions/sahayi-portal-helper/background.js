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
const HANDOFF_MS = 30 * 60 * 1000; // a portal tab that needs the number filled in (UIDAI, UTIITSL, Civil Supplies)
const HANDOFF = /^[a-z0-9]{8,24}$/;

async function remember(entry) {
  const origin = apiOrigin(entry.api);
  if (!origin) return;
  const saved = { ...entry, applNo: cleanNo(entry.applNo), api: origin, at: Date.now() };
  const items = { [keyFor(entry.portal, entry.applNo)]: saved };
  // The one-time code in the portal link ("#sahayi=…") names this application, and only it
  if (HANDOFF.test(entry.handoff || "")) items[`handoff:${entry.handoff}`] = saved;
  await chrome.storage.session.set(items);
}

/** The application a portal tab was opened for, by the code in its link; null if none. */
async function handoff(code) {
  if (!HANDOFF.test(code || "")) return null;
  const key = `handoff:${code}`;
  const entry = (await chrome.storage.session.get(key))[key];
  if (!entry || Date.now() - entry.at > HANDOFF_MS) return null;
  return { portal: entry.portal, applNo: entry.applNo, numberKind: entry.numberKind || null, dob: entry.dob || null };
}

// One tab per portal: the next application opens in the tab this extension opened before, so
// checking ten applications doesn't leave ten tabs. Only these pages are ever opened.
const ONE_TAB = {
  uidai: /^https:\/\/myaadhaar(beta)?\.uidai\.gov\.in\/CheckAadhaarStatus(\/[a-z]{2})?#sahayi=[a-z0-9]{8,24}$/,
  utiitsl: /^https:\/\/www\.trackpan\.utiitsl\.com\/PANONLINE\/forms\/TrackPan\/trackApp#sahayi=[a-z0-9]{8,24}$/,
  civilsupplies: /^https:\/\/etso\.civilsupplieskerala\.gov\.in\/index\.php\/c_check_appl_status#sahayi=[a-z0-9]{8,24}$/,
  edistrict: /^https:\/\/edistrict\.kerala\.gov\.in\/openSearch\.do\?[\w=&]+$/,
};
// Every application has the same address there (only the code after "#" differs), so the page
// has to reload itself (uidai.js, utiitsl.js, civilsupplies.js)
const RELOADS_ITSELF = new Set(["uidai", "utiitsl", "civilsupplies"]);

// Sahayi opens a tab itself when it hasn't heard from us after 3 s (the browser may only just be
// starting this extension): past this, leave it to Sahayi, or there would be two
const OPEN_WITHIN_MS = 2500;

async function openPortal(portal, url, from, clickedAt) {
  if (!ONE_TAB[portal]?.test(url || "")) return false;
  const late = () => Date.now() - (Number(clickedAt) || 0) > OPEN_WITHIN_MS;
  const key = `tab:${portal}`;
  const id = (await chrome.storage.session.get(key))[key];
  if (id) {
    // Answered only by our script on the portal's page: a tab that was closed, or that staff
    // have since used for another site, is left alone and a new one is opened
    const here = await chrome.tabs.sendMessage(id, { type: "still-here" }).then((r) => !!r?.ok, () => false);
    if (late()) return false;
    if (here) {
      const itself = RELOADS_ITSELF.has(portal);
      const tab = await chrome.tabs.update(id, itself ? { active: true } : { active: true, url }).catch(() => null);
      if (tab?.windowId && tab.windowId !== from?.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      // Not waited for: the page reloads at once, so its answer could be lost on the way
      if (itself) chrome.tabs.sendMessage(id, { type: "open-here", url }).catch(() => {});
      return true;
    }
  }
  if (late()) return false;
  const place = from ? { windowId: from.windowId, index: from.index + 1, openerTabId: from.id } : {};
  const tab = await chrome.tabs.create({ url, active: true, ...place });
  await chrome.storage.session.set({ [key]: tab.id });
  return true;
}

/** A portal tab Sahayi opened itself: use it for the next application if we have none yet. */
async function adopt(portal, tab) {
  const key = `tab:${portal}`;
  if (tab?.id && ONE_TAB[portal] && !(await chrome.storage.session.get(key))[key]) await chrome.storage.session.set({ [key]: tab.id });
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
    remember(msg.entry)
      .then(() => (msg.url ? openPortal(msg.entry.portal, msg.url, sender.tab, msg.clickedAt) : false))
      .then((opened) => sendResponse({ opened }), () => sendResponse({ opened: false }));
    return true; // answers later
  }
  if (msg?.type === "handoff") {
    handoff(msg.code).then((entry) => {
      sendResponse(entry);
      if (entry) adopt(entry.portal, sender.tab).catch(() => {});
    });
    return true;
  }
  if (msg?.type === "report") {
    report(msg).then(sendResponse);
    return true; // answers later
  }
  return false;
});
