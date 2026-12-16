// Runs on PEARL's home page and "Application Status" page (encumbrance certificates, certified
// copies). If staff just opened an application from Sahayi, clicks through from the home page to
// the status page (it opens no other way) and fills in the transaction ID, so they only type the
// CAPTCHA (never read or filled in here). Then reads the status PEARL shows, sends it to Sahayi
// and shows what Sahayi did.

(function () {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ready = new Promise((r) => {
    if (document.readyState !== "loading") r();
    else document.addEventListener("DOMContentLoaded", r, { once: true });
  });
  const onStatusPage = location.pathname === "/all_status_check.php";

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
      el.style.cssText = "position:fixed;top:16px;right:16px;z-index:2147483647;max-width:380px;padding:12px 16px;text-align:left;"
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
    if (to.origin === location.origin && to.pathname === location.pathname && to.search === location.search) {
      // Only the code after "#" differs, and that alone wouldn't reload the page
      history.replaceState(null, "", msg.url);
      location.reload();
    } else {
      location.assign(msg.url);
    }
    return false;
  });

  const clean = (s) => String(s || "").trim().toUpperCase().replace(/[\s/-]/g, "");
  const $ = (id) => document.getElementById(id);

  // The code in Sahayi's link is lost between the home page and the status page, so this tab keeps it
  const KEY = "sahayi-open";
  const kept = {
    get: () => { try { return sessionStorage.getItem(KEY); } catch { return null; } },
    set: (v) => { try { if (v) sessionStorage.setItem(KEY, v); else sessionStorage.removeItem(KEY); } catch { /* storage is off */ } },
  };

  async function goToStatusPage() {
    const code = (/[#&]sahayi=([a-z0-9]{8,24})/.exec(location.hash) || [])[1] || null;
    kept.set(code); // none: staff came to the home page themselves, so nothing is filled in later
    if (!code) return;
    history.replaceState(null, "", location.pathname + location.search); // going Back shouldn't start it again
    await ready;
    const button = document.querySelector('[onclick*="docStatus("]');
    banner("Opening the status page…", "info");
    if (button) button.click();
    await sleep(button ? 15000 : 0); // still here after that: it didn't work
    banner('Click "Application Status/ Download" above, and the transaction ID will be filled in.', "error");
  }

  async function fill(code) {
    let entry = null;
    for (let i = 0; i < 6 && !entry; i++) {
      if (i) await sleep(700);
      entry = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: "handoff", code }, (r) => resolve(chrome.runtime.lastError ? null : r));
      });
    }
    if (!entry || entry.portal !== "pearl") {
      kept.set(null);
      banner("Couldn't tell which application this is. Reload the Sahayi page and open it from there again.", "error");
      return;
    }
    const number = $("tokenNo");
    let staffTyped = false;
    number.addEventListener("input", (e) => { if (e.isTrusted) staffTyped = true; });
    if (clean(number.value) && clean(number.value) !== entry.applNo) return; // staff were quicker

    number.value = entry.applNo;
    $("txtCaptcha")?.focus();
    banner(`Transaction ID ${entry.applNo} filled in. Type the CAPTCHA and click Check Status.`, "info");
    // In case the page empties it while it finishes loading
    for (let i = 0; i < 20; i++) {
      await sleep(500);
      if (!staffTyped && !number.value && number.isConnected) number.value = entry.applNo;
    }
  }

  // The status boxes: being processed, issued, anything else
  const BOXES = ["mesgContentNotice", "mesgContentSuccess", "mesgContent"];
  const ASKING_MS = 90_000;
  const UNKNOWN_NUMBER = /^(invalid transaction|application does not exist)/i;
  // PEARL shows these in the same boxes as a status: "Correctly Enter The Characters Shown"
  const WRONG_CAPTCHA = /characters\s+(as\s+)?shown|captcha|verification code/i;

  /** The status in a box, without the links and the explanation next to it. */
  function statusIn(box) {
    const copy = box.cloneNode(true);
    copy.querySelectorAll("span, a, script, style, img").forEach((el) => el.remove());
    const tidy = (t) => t.replace(/\s+/g, " ").trim();
    // All of it inside such a part (not seen so far): the first line of the box
    const status = tidy(copy.textContent) || box.innerText.split("\n").map(tidy).find(Boolean) || "";
    // "Issued" but nothing to download: PEARL shows that while it isn't signed yet
    if (/^certificate issued$/i.test(status) && !/download/i.test(box.textContent)) return `${status} (no download yet)`;
    return status;
  }

  /** The number in the box's "View Acknowledgement" link, when it has one. */
  const numberIn = (box) => (/Acknowledgement\('(\d+)'/.exec(box.innerHTML) || [])[1] || null;

  function watchResults() {
    // The page doesn't say which number a result belongs to, so remember the one asked for
    let asked = null; // { no, at, mixed }
    document.addEventListener("click", (e) => {
      if (e.target?.id !== "checkstatus") return;
      const no = clean($("tokenNo")?.value);
      if (!no || !$("txtCaptcha")?.value.trim()) return; // the page asks for what is missing and checks nothing
      const waiting = asked && Date.now() - asked.at < ASKING_MS;
      // Another number before the first answer came: either answer could be either number's
      asked = { no, at: Date.now(), mixed: !!waiting && (asked.mixed || asked.no !== no) };
    }, true);

    const read = (box) => {
      if (!asked) return;
      const { no, mixed } = asked;
      const status = statusIn(box);
      if (!status) return;
      asked = null;
      const shownNo = numberIn(box);
      if (mixed || (shownNo && shownNo !== no.replace(/^[A-Z]/, ""))) {
        banner("Two numbers were checked at once, so Sahayi was not updated. Click Check Status once more.", "error");
        return;
      }
      if (UNKNOWN_NUMBER.test(status)) {
        banner(`PEARL doesn't know ${no}. Check the transaction ID in Sahayi. The status was not changed.`, "error");
        return;
      }
      if (WRONG_CAPTCHA.test(status)) {
        banner(`PEARL didn't accept the CAPTCHA. Type the one shown now and click Check Status again. The status was not changed.`, "error");
        $("txtCaptcha")?.select();
        return;
      }
      if (!chrome.runtime?.id) { // this copy of the script can't reach the extension any more
        banner("The Sahayi Portal Helper was updated while this page was open, so Sahayi was not updated. Reload the Sahayi page and open the application from there again.", "error");
        return;
      }
      kept.set(null); // done: opening this page again by hand fills in nothing
      chrome.runtime.sendMessage({ type: "report", portal: "pearl", applNo: no, status }, (r) => {
        if (chrome.runtime.lastError || !r) return;
        if (r.state === "none") { // not opened from Sahayi
          $("sahayi-helper-banner")?.remove();
          return;
        }
        banner(`${no}: ${r.message}`, r.state === "ok" ? (r.changed ? "ok" : "info") : "error");
      });
    };

    new MutationObserver((changes) => {
      if (!asked) return;
      const box = BOXES.map($).find((b) => b && changes.some((c) => b === c.target || b.contains(c.target)));
      if (box) {
        read(box);
      } else if (!$("tokenNo") || changes.some((c) => c.target.id === "divSuccess")) {
        // Some answers replace the form or the whole box (a fee to pay, ownership): not seen yet
        asked = null;
        banner("Sahayi can't read this answer. Change the status in Sahayi yourself.", "error");
      }
    }).observe($("divContent") || document.body, { childList: true, subtree: true });
  }

  if (!onStatusPage) {
    goToStatusPage();
    return;
  }
  ready.then(() => {
    const code = kept.get();
    if (!$("tokenNo")) {
      if (code) banner('PEARL didn\'t open its status page. Click "Open on PEARL" in Sahayi again.', "error");
      return;
    }
    watchResults();
    if (code) fill(code);
  });
})();
