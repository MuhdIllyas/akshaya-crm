// Runs on Civil Supplies' ration card "Application Status" pages. If staff just opened an
// application from Sahayi, fills in its number so they only type the CAPTCHA (never read or
// filled in here). On the result page, reads the application number, the status and the approved
// date (never the ration card number), sends them to Sahayi and shows what Sahayi did.

(function () {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ready = new Promise((r) => {
    if (document.readyState !== "loading") r();
    else document.addEventListener("DOMContentLoaded", r, { once: true });
  });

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

  const digits = (s) => String(s || "").replace(/[\s/-]/g, "");
  const code = (/[#&]sahayi=([a-z0-9]{8,24})/.exec(location.hash) || [])[1] || null;

  async function fill() {
    let entry = null;
    // Sahayi passes the application on as the link opens: wait a moment if it isn't here yet
    for (let i = 0; i < 6 && !entry; i++) {
      if (i) await sleep(700);
      entry = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: "handoff", code }, (r) => resolve(chrome.runtime.lastError ? null : r));
      });
    }
    if (!entry || entry.portal !== "civilsupplies") {
      banner("Couldn't tell which application this is. Reload the Sahayi page and open it from there again.", "error");
      return;
    }
    const number = document.getElementById("appl_id");
    const eService = document.getElementById("rad_eservice");
    const captcha = document.getElementById("txtcaptcha");
    let staffTyped = false;
    number.addEventListener("input", (e) => { if (e.isTrusted) staffTyped = true; });
    if (digits(number.value) && digits(number.value) !== entry.applNo) return; // staff were quicker

    const put = () => {
      number.value = entry.applNo;
      if (eService && !eService.checked) eService.click();
      captcha?.focus();
    };
    put();
    banner(`Application number ${entry.applNo} filled in. Type the CAPTCHA and click Submit.`, "info");

    // After a wrong CAPTCHA (and when it doesn't know the number) the page empties the number
    // itself: put it back, unless staff have been typing in that box
    setInterval(() => {
      if (staffTyped || number.value) return;
      put();
      banner(`Application number ${entry.applNo} filled in again. If the page said the CAPTCHA was wrong, type the new one. `
        + "If it said the application was not found, check the number in Sahayi.", "info");
    }, 500);
  }

  /**
   * The result table: { applNo, status, date }; null when this isn't a result page, and
   * { several: true } when it lists more than one, as it isn't clear then which one counts.
   */
  function readResult() {
    const table = document.getElementById("appl_table");
    if (!table) return null;
    const rows = [...table.rows];
    const clean = (c) => String(c?.textContent || "").replace(/\s+/g, " ").trim();
    const head = rows.find((r) => r.querySelector("th"));
    if (!head) return null;
    const names = [...head.cells].map((c) => clean(c).toLowerCase());
    const at = { applNo: names.indexOf("application number"), status: names.indexOf("status"), date: names.indexOf("approved date") };
    if (at.applNo < 0 || at.status < 0) return null;
    const data = rows.filter((r) => r !== head && r.cells.length === names.length && digits(clean(r.cells[at.applNo])));
    if (data.length > 1) return { several: true };
    if (!data.length) return null;
    const applNo = digits(clean(data[0].cells[at.applNo]));
    const status = clean(data[0].cells[at.status]);
    const date = at.date < 0 ? "" : clean(data[0].cells[at.date]);
    return status ? { applNo, status, date: /^\d{2}[/-]\d{2}[/-]\d{4}$/.test(date) ? date : undefined } : null;
  }

  ready.then(() => {
    if (document.getElementById("appl_id")) {
      if (code) fill();
      return;
    }
    const result = readResult();
    if (!result) return;
    if (result.several) {
      banner("This page shows more than one application, so Sahayi was not updated. Change the status in Sahayi yourself.", "error");
      return;
    }
    chrome.runtime.sendMessage({ type: "report", portal: "civilsupplies", ...result }, (r) => {
      if (chrome.runtime.lastError || !r || r.state === "none") return; // not opened from Sahayi
      banner(r.message, r.state === "ok" ? (r.changed ? "ok" : "info") : "error");
    });
  });
})();
