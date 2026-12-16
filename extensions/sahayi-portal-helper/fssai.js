// Runs on FSSAI's (FoSCoS) "Track Applications" page. If staff just opened an application from
// Sahayi, fills in its reference number so they only type the CAPTCHA (never read or filled in
// here). When the result shows, reads the reference number, the status and the Last Updated Date
// (never the company's name or address), sends them to Sahayi and shows what Sahayi did.
//
// The site is a single-page app: the form, the result and its other pages replace each other
// without a new page load, so this looks at what is on the page a few times a second.

(function () {
  const PAGE = "/view-application";
  const EVERY_MS = 300;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const onStatusPage = () => location.pathname.replace(/\/+$/, "") === PAGE;
  // Every box on the form has the same id, so they are told apart by their Angular names
  const numberBox = () => document.querySelector('input[formcontrolname="ReferenceNo"]');
  const captchaBox = () => document.querySelector('input[formcontrolname="captcha"]');
  const digits = (s) => String(s || "").replace(/[\s/-]/g, "");
  const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim();

  function banner(text, tone) {
    const colours = {
      ok: ["#ecfdf5", "#065f46", "#a7f3d0"],
      info: ["#eff6ff", "#1e3a8a", "#bfdbfe"],
      error: ["#fff7ed", "#9a3412", "#fed7aa"],
    }[tone] || ["#eff6ff", "#1e3a8a", "#bfdbfe"];
    let el = document.getElementById("sahayi-helper-banner");
    if (!el) {
      el = document.createElement("div");
      el.id = "sahayi-helper-banner";
      el.style.cssText = "position:fixed;top:16px;right:16px;z-index:2147483647;max-width:380px;padding:12px 16px;"
        + "border-radius:12px;border:1px solid;font:600 14px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.15);cursor:pointer";
      el.title = "Click to hide";
      el.addEventListener("click", () => el.remove());
      document.body.appendChild(el);
    }
    [el.style.background, el.style.color, el.style.borderColor] = colours;
    el.textContent = `Sahayi: ${text}`;
  }
  const hideBanner = () => document.getElementById("sahayi-helper-banner")?.remove();

  // The next application staff open from Sahayi is loaded in this same tab
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== "open-here") return false;
    const to = new URL(msg.url);
    if (to.origin === location.origin && to.pathname === location.pathname) {
      // Only the code after "#" differs, and that alone wouldn't reload the page
      history.replaceState(null, "", msg.url);
      location.reload();
    } else {
      location.assign(msg.url);
    }
    return false;
  });

  // Read at once: the site may tidy its own address while it starts
  const code = (/[#&]sahayi=([a-z0-9]{8,24})/.exec(location.hash) || [])[1] || null;

  let toFill = null; // the number to put in the form, until its result has shown or staff type another
  let filledOnce = false;
  document.addEventListener("input", (e) => {
    if (e.isTrusted && e.target === numberBox()) toFill = null; // staff are typing a number themselves
  }, true);

  async function findNumber() {
    let entry = null;
    // Sahayi passes the application on as the link opens: wait a moment if it isn't here yet
    for (let i = 0; i < 6 && !entry; i++) {
      if (i) await sleep(700);
      entry = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: "handoff", code }, (r) => resolve(chrome.runtime.lastError ? null : r));
      });
    }
    if (entry?.portal === "fssai") toFill = entry.applNo;
    else banner("Couldn't tell which application this is. Type the Application Reference No. yourself.", "error");
  }

  /** Puts the number in, also again after the page has emptied the box (a wrong CAPTCHA, Reset). */
  function fill() {
    const box = numberBox();
    if (!toFill || !box || digits(box.value) === toFill) return;
    if (box.value.trim()) { // staff were quicker
      toFill = null;
      return;
    }
    box.value = toFill;
    box.dispatchEvent(new Event("input", { bubbles: true })); // how the site learns of it
    captchaBox()?.focus();
    banner(filledOnce
      ? `Application Reference No. ${toFill} filled in again. Type the CAPTCHA shown now and click Submit.`
      : `Application Reference No. ${toFill} filled in. Type the CAPTCHA and click Submit.`, "info");
    filledOnce = true;
  }

  /**
   * The result on the page: { applNo, status, date }; null when there is none, and
   * { several: true } when it shows more than one, as it isn't clear then which one counts.
   */
  function readResult() {
    const found = { applNo: new Set(), status: new Set(), date: new Set() };
    const names = { "application reference no": "applNo", "status of application": "status", "last updated date": "date" };
    for (const row of document.querySelectorAll("table tr")) {
      if (row.querySelector("table")) continue;
      for (let i = 0; i + 1 < row.cells.length; i++) {
        const name = names[tidy(row.cells[i].textContent).replace(/[\s.:]+$/, "").toLowerCase()];
        const value = name && tidy(row.cells[i + 1].textContent);
        if (value) found[name].add(value);
      }
    }
    if (found.applNo.size > 1 || found.status.size > 1) return { several: true };
    const applNo = digits([...found.applNo][0]);
    const status = [...found.status][0];
    if (!/^\d{17}$/.test(applNo) || !status) return null;
    const date = found.date.size === 1 ? [...found.date][0] : "";
    return { applNo, status, date: /^\d{2}[/-]\d{2}[/-]\d{4}$/.test(date) ? date : undefined };
  }

  let last = null;    // what the page showed a moment ago: read only once it has stopped changing
  let handled = null; // the result already dealt with, until it leaves the page
  function look() {
    if (!document.body) return;
    if (!onStatusPage()) { // gone to another of the site's pages: leave it alone
      toFill = null;
      last = handled = null;
      hideBanner();
      return;
    }
    fill();
    const result = readResult();
    const now = result && JSON.stringify(result);
    const settled = now === last;
    last = now;
    if (!now) {
      handled = null;
      return;
    }
    if (!settled || handled === now) return;
    handled = now;
    if (result.several) {
      banner("This page shows more than one application, so Sahayi was not updated. Change the status in Sahayi yourself.", "error");
      return;
    }
    if (result.applNo === toFill) toFill = null; // done: the empty form stays empty
    chrome.runtime.sendMessage({ type: "report", portal: "fssai", ...result }, (r) => {
      if (chrome.runtime.lastError || !r) return;
      if (handled !== now) return; // staff have already moved on to another one
      if (r.state === "none") hideBanner(); // not opened from Sahayi
      else banner(`${result.applNo}: ${r.message}`, r.state === "ok" ? (r.changed ? "ok" : "info") : "error");
    });
  }

  if (code) findNumber();
  setInterval(look, EVERY_MS);
})();
