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
const HANDOFF_MS = 30 * 60 * 1000; // a portal tab that needs the number filled in (UIDAI, UTIITSL, Civil Supplies, PEARL, FSSAI)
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
  return entry;
}

// One tab per portal: the next application opens in the tab this extension opened before, so
// checking ten applications doesn't leave ten tabs. Only these pages are ever opened.
const ONE_TAB = {
  uidai: /^https:\/\/myaadhaar(beta)?\.uidai\.gov\.in\/CheckAadhaarStatus(\/[a-z]{2})?#sahayi=[a-z0-9]{8,24}$/,
  utiitsl: /^https:\/\/www\.trackpan\.utiitsl\.com\/PANONLINE\/forms\/TrackPan\/trackApp#sahayi=[a-z0-9]{8,24}$/,
  civilsupplies: /^https:\/\/etso\.civilsupplieskerala\.gov\.in\/index\.php\/c_check_appl_status#sahayi=[a-z0-9]{8,24}$/,
  pearl: /^https:\/\/pearl\.registration\.kerala\.gov\.in\/#sahayi=[a-z0-9]{8,24}$/,
  fssai: /^https:\/\/foscos\.fssai\.gov\.in\/view-application#sahayi=[a-z0-9]{8,24}$/,
  edistrict: /^https:\/\/edistrict\.kerala\.gov\.in\/openSearch\.do\?[\w=&]+$/,
};
// Every application has the same address there (only the code after "#" differs), so the page
// has to reload itself (uidai.js, utiitsl.js, civilsupplies.js, pearl.js, fssai.js)
const RELOADS_ITSELF = new Set(["uidai", "utiitsl", "civilsupplies", "pearl", "fssai"]);
// PEARL is opened at its home page, and staff apply for certificates on the same site: only these
// pages count as its status tab, so a half-filled application is never replaced or closed
const PEARL_PAGES = new Set(["/", "/index.php", "/all_status_check.php"]);
// FSSAI's site changes page without loading a new one, so our script there still answers when staff
// have gone on to fill in an application: its tab counts only while its address is the status page
const BY_ADDRESS = new Set(["fssai"]);

// Sahayi opens a tab itself when it hasn't heard from us after 3 s (the browser may only just be
// starting this extension): past this, leave it to Sahayi, or there would be two
const OPEN_WITHIN_MS = 2500;
const ANSWER_MS = 1000; // a tab the browser has put to sleep may never answer

/** Will this extension open the portal? Decided at once: opening a tab can take seconds on a busy PC. */
const takes = (portal, url, clickedAt) =>
  !!ONE_TAB[portal]?.test(url || "") && Date.now() - (Number(clickedAt) || 0) <= OPEN_WITHIN_MS;

// Portal tabs are opened, replaced and closed one at a time, so two steps never work on an old picture
let queue = Promise.resolve();
const inTurn = (fn) => {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
};

const answers = (id) => Promise.race([
  chrome.tabs.sendMessage(id, { type: "still-here" }).then((r) => !!r?.ok, () => false),
  new Promise((r) => setTimeout(() => r(false), ANSWER_MS)),
]);

/** Is this tab on the portal's page, going by its address? (The address is only visible there.) */
function onPage(tab, url) {
  try {
    const is = new URL(tab.url), want = new URL(url);
    if (is.origin !== want.origin) return false;
    if (ONE_TAB.pearl.test(url)) return PEARL_PAGES.has(is.pathname);
    return is.pathname.startsWith(want.pathname);
  } catch {
    return false;
  }
}

const LANDS_WITHIN_MS = 2500;
const TRIES = 3;
const landed = new Set(); // codes whose page has loaded
const latest = {};        // portal → the link opened last
const codeIn = (url) => (/#sahayi=([a-z0-9]{8,24})$/.exec(url || "") || [])[1] || null;

/**
 * On a busy PC the portal's tab sometimes stays on the previous application: the old result would
 * then look like the new one's. So when the new page hasn't loaded, the browser loads it instead.
 */
async function makeSure(portal, url, id) {
  const code = codeIn(url);
  if (!code) return;
  for (let i = 0; i < TRIES; i++) {
    await new Promise((r) => setTimeout(r, LANDS_WITHIN_MS));
    const done = await inTurn(async () => {
      if (landed.has(code) || latest[portal] !== url) return true; // it has, or staff opened the next one
      const tab = await chrome.tabs.get(id).catch(() => null);
      if (!tab || !onPage(tab, url)) return true; // closed, or staff went on to something else
      if (tab.status === "loading") return false; // a slow portal: give it time
      await chrome.tabs.update(id, { url }).catch(() => {}); // only the code after "#" differs…
      await chrome.tabs.reload(id).catch(() => {});          // …and that alone doesn't load the page
      return false;
    });
    if (done) return;
  }
}

async function openPortal(portal, url, from) {
  const key = `tab:${portal}`;
  latest[portal] = url;
  const id = (await chrome.storage.session.get(key))[key];
  const old = id ? await chrome.tabs.get(id).catch(() => null) : null;
  if (old) {
    // A tab that staff have since used for another site is left alone and a new one is opened
    const awake = await answers(id);
    if (onPage(old, url) || (awake && !BY_ADDRESS.has(portal))) {
      const itself = awake && RELOADS_ITSELF.has(portal);
      const tab = await chrome.tabs.update(id, itself ? { active: true } : { active: true, url }).catch(() => null);
      if (tab) {
        if (tab.windowId !== from?.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
        // Not waited for: the page reloads at once, so its answer could be lost on the way
        if (itself) chrome.tabs.sendMessage(id, { type: "open-here", url }).catch(() => {});
        // It didn't answer but is open: only the code after "#" changed, which doesn't load the page
        else if (!awake && !old.discarded && RELOADS_ITSELF.has(portal)) await chrome.tabs.reload(id).catch(() => {});
        makeSure(portal, url, id).catch(() => {});
        return;
      }
    }
  }
  const place = from ? { windowId: from.windowId, index: from.index + 1, openerTabId: from.id } : {};
  const tab = await chrome.tabs.create({ url, active: true, ...place })
    .catch(() => chrome.tabs.create({ url, active: true })); // the Sahayi tab was moved or closed meanwhile
  await chrome.storage.session.set({ [key]: tab.id });
}

/**
 * A portal tab says which application it was opened for. If Sahayi opened it itself (we were too
 * slow), it becomes the portal's tab and the earlier one is closed, so there is still only one.
 * A tab staff opened with Ctrl + click (no replaces) is extra on purpose: nothing is closed.
 */
async function adopt(entry, sender) {
  const { portal } = entry;
  if (!sender?.id || !ONE_TAB[portal]) return;
  const key = `tab:${portal}`;
  const id = (await chrome.storage.session.get(key))[key];
  if (id === sender.id) return;
  const old = id ? await chrome.tabs.get(id).catch(() => null) : null;
  if (old && !entry.replaces) return;
  if (!(await chrome.tabs.get(sender.id).catch(() => null))) return; // closed meanwhile
  await chrome.storage.session.set({ [key]: sender.id });
  if (old && (onPage(old, entry.replaces) || (!BY_ADDRESS.has(portal) && await answers(id)))) await chrome.tabs.remove(id).catch(() => {});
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

// A tab the browser puts to sleep can come back with another id
chrome.tabs.onReplaced.addListener((added, removed) => {
  inTurn(async () => {
    const all = await chrome.storage.session.get(Object.keys(ONE_TAB).map((p) => `tab:${p}`));
    for (const [key, id] of Object.entries(all)) if (id === removed) await chrome.storage.session.set({ [key]: added });
  }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "remember" && msg.entry) {
    const opened = takes(msg.entry.portal, msg.url, msg.clickedAt);
    const entry = { ...msg.entry, replaces: ONE_TAB[msg.entry.portal]?.test(msg.url || "") ? msg.url : null };
    const saved = remember(entry);
    if (opened) inTurn(() => saved.then(() => openPortal(entry.portal, msg.url, sender.tab))).catch(() => {});
    sendResponse({ opened });
    return false;
  }
  if (msg?.type === "landed") {
    landed.add(msg.code);
    return false;
  }
  if (msg?.type === "handoff") {
    handoff(msg.code).then((entry) => {
      sendResponse(entry && { portal: entry.portal, applNo: entry.applNo, numberKind: entry.numberKind || null, dob: entry.dob || null });
      if (entry) inTurn(() => adopt(entry, sender.tab)).catch(() => {});
    });
    return true;
  }
  if (msg?.type === "report") {
    report(msg).then(sendResponse);
    return true; // answers later
  }
  return false;
});
