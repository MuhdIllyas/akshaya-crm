// Runs on UTIITSL's "Track PAN card" pages. If staff just opened an application from Sahayi, fills
// in its coupon number and date of birth so they only type the CAPTCHA. On the result page, reads
// the coupon number and the status sentence (never the name, the PAN or the email address), sends
// them to Sahayi and shows what Sahayi did.

(function () {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ready = new Promise((r) => {
    if (document.readyState !== "loading") r();
    else document.addEventListener("DOMContentLoaded", r, { once: true });
  });

  // UTIITSL empties its own form once the page has finished loading (<body onload="clearForm()">),
  // so nothing may be filled in before that. The short wait lets its handler run first.
  const loaded = new Promise((r) => {
    if (document.readyState === "complete") setTimeout(r, 100);
    else window.addEventListener("load", () => setTimeout(r, 100), { once: true });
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

  const asCoupon = (s) => {
    const t = String(s || "").toUpperCase().replace(/[\s/-]/g, "");
    return (/^U?([A-Z]\d{9})$/.exec(t) || [])[1] || null;
  };

  // The one-time code Sahayi put in the link ("#sahayi=…"). After a wrong CAPTCHA the form comes
  // back without it, so it is kept in this tab for that one step (the code only, no details).
  const KEY = "sahayi-code";
  let code = (/[#&]sahayi=([a-z0-9]{8,24})/.exec(location.hash) || [])[1] || null;
  if (!code) { try { code = sessionStorage.getItem(KEY); } catch { /* storage blocked */ } }
  try { sessionStorage.removeItem(KEY); } catch { /* storage blocked */ }

  function setValue(input, value) {
    input.disabled = false;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function fill() {
    const again = document.getElementById("error")?.textContent.trim();
    let entry = null;
    // Sahayi passes the application on as the link opens: wait a moment if it isn't here yet
    for (let i = 0; i < 6 && !entry; i++) {
      if (i) await sleep(700);
      entry = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: "handoff", code }, (r) => resolve(chrome.runtime.lastError ? null : r));
      });
    }
    if (!entry) {
      banner("Couldn't tell which application this is. Reload the Sahayi page and open it from there again.", "error");
      return;
    }
    const number = document.getElementById("appNo");
    const dob = document.getElementById("dob");
    if (!number || !dob || !entry.dob) {
      banner(`Couldn't fill in the form. Type coupon number ${entry.applNo} and the date of birth yourself.`, "error");
      return;
    }
    const slow = setTimeout(() => banner("Waiting for UTIITSL's page to finish loading, then the details are filled in.", "info"), 1500);
    await loaded;
    clearTimeout(slow);
    const typed = number.value.trim();
    if (typed && asCoupon(typed) !== entry.applNo) { // staff already typed another number
      document.getElementById("sahayi-helper-banner")?.remove();
      return;
    }
    const filled = () => asCoupon(number.value) === entry.applNo && dob.value === entry.dob;
    for (let i = 0; i < 3 && !filled(); i++) {
      setValue(number, entry.applNo);
      setValue(dob, entry.dob);
      await sleep(250); // long enough to see whether the page empties them again
    }
    if (!filled()) {
      banner(`Couldn't fill in the form. Type coupon number ${entry.applNo} and the date of birth yourself.`, "error");
      return;
    }
    document.getElementById("captcha")?.focus();
    banner(`Coupon number ${entry.applNo} and the date of birth filled in${again ? " again" : ""}. Type the CAPTCHA and click Search.`, "info");
    document.getElementById("submitForm")?.addEventListener("click", () => {
      // Staff may have typed another number: then this code has nothing to do with it
      try { if (asCoupon(number.value) === entry.applNo) sessionStorage.setItem(KEY, code); } catch { /* storage blocked */ }
    }, true);
  }

  /**
   * The result table: { applNo, status }; null when this isn't a result page, and { several: true }
   * when the page lists more than one result, as it isn't clear then which one counts.
   */
  function readResult() {
    const out = {};
    const found = { applNo: new Set(), status: new Set() };
    for (const row of document.querySelectorAll("tr")) {
      if (row.querySelector("table") || row.cells.length < 2) continue;
      const name = row.cells[0].textContent.replace(/[\s:]+/g, " ").trim().toLowerCase();
      if (name === "application coupon number") found.applNo.add(out.applNo = asCoupon(row.cells[1].textContent));
      if (name === "status") found.status.add(out.status = row.cells[1].innerText); // keeps its line breaks
    }
    if (found.applNo.size > 1 || found.status.size > 1) return { several: true };
    if (!out.applNo || !out.status) return null;
    // The sentence can name the customer's (masked) email address: never pass that on
    const status = out.status.replace(/\S+@\S+/g, "").replace(/\s+/g, " ").trim();
    return status ? { applNo: out.applNo, status } : null;
  }

  ready.then(() => {
    if (document.getElementById("appNo")) {
      if (code) fill();
      return;
    }
    const result = readResult();
    if (!result) return;
    if (result.several) {
      banner("UTIITSL shows more than one result here, so Sahayi was not updated. Change the status in Sahayi yourself.", "error");
      return;
    }
    chrome.runtime.sendMessage({ type: "report", portal: "utiitsl", ...result }, (r) => {
      if (chrome.runtime.lastError || !r || r.state === "none") return; // not opened from Sahayi
      banner(r.message, r.state === "ok" ? (r.changed ? "ok" : "info") : "error");
    });
  });
})();
