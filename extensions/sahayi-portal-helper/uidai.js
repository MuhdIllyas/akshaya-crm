// Runs on UIDAI's "Check Enrolment / Update Status" page. If staff just opened an application
// from Sahayi, fills in its number (SID, SRN, URN or EID) so they only type the CAPTCHA. When the
// answer comes (uidai-main.js passes it on), sends it to Sahayi and shows what Sahayi did.

(function () {
  const SECTION = {
    sid: "Service ID (SID) Number",
    srn: "Service Request Number (SRN)",
    urn: "URN",
    eid14: "Enrolment ID (EID) Number",
    eid28: "Enrolment ID (EID) Number",
  };
  const KIND_LABEL = { sid: "SID", srn: "SRN", urn: "URN", eid14: "enrolment number", eid28: "EID" };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

  const leaf = (text) => [...document.querySelectorAll("body *")]
    .find((x) => x.childElementCount === 0 && x.textContent.trim() === text);

  function inputFor(kind) {
    const visible = [...document.querySelectorAll("input")].filter((i) => i.type !== "radio" && i.offsetParent);
    if (kind === "sid") return visible.find((i) => i.name === "sid");
    if (kind === "srn") return visible.find((i) => i.name === "srnField");
    if (kind === "eid28") return visible.find((i) => i.name === "eid");
    if (kind === "eid14") return visible.find((i) => i.name === "enrolmentNumber");
    if (kind === "urn") return visible.find((i) => i.placeholder === "XXXX XXXX");
    return null;
  }

  function setValue(input, value) {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function fill(entry) {
    const kind = entry.numberKind;
    if (!SECTION[kind]) return;
    for (let i = 0; i < 30; i++) { // the page draws itself: wait up to ~15 s
      if (leaf(SECTION[kind])) break;
      await sleep(500);
    }
    let input = inputFor(kind);
    if (!input) {
      leaf(SECTION[kind])?.click();
      await sleep(700);
    }
    if (kind === "eid14" || kind === "eid28") {
      const radio = [...document.querySelectorAll('input[type="radio"]')]
        .find((r) => r.value === (kind === "eid28" ? "digit_28" : "digit_14"));
      if (radio && !radio.checked) { (radio.closest("label") || radio).click(); await sleep(500); }
    }
    input = inputFor(kind);
    if (!input) {
      banner(`Couldn't fill in the ${KIND_LABEL[kind]}. Type ${entry.applNo} yourself.`, "error");
      return;
    }
    setValue(input, entry.applNo);
    input.scrollIntoView({ block: "center" });
    const captcha = document.querySelector('input[name="captcha"]');
    captcha?.focus();
    banner(`${KIND_LABEL[kind]} ${entry.applNo} filled in. Type the CAPTCHA and click Check status.`, "info");
  }

  // The one-time code Sahayi put in the link ("#sahayi=…"), read before the page can change its
  // address. Only the application it names is filled in; a page opened any other way (or for a
  // number Sahayi couldn't recognise) is left for staff to fill.
  const code = (/[#&]sahayi=([a-z0-9]{8,24})/.exec(location.hash) || [])[1] || null;
  async function start() {
    if (!code) return;
    // Sahayi passes the application on as the link opens: wait a moment if it isn't here yet
    for (let i = 0; i < 6; i++) {
      const entry = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: "handoff", code }, (r) => resolve(chrome.runtime.lastError ? null : r));
      });
      if (entry) { fill(entry); return; }
      await sleep(700);
    }
    banner("Couldn't tell which application this is. Reload the Sahayi page and open it from there again.", "error");
  }
  start();

  // The next application staff open from Sahayi is loaded in this same tab. Only the code after
  // "#" differs, and that alone wouldn't reload the page, so reload it: fresh form, fresh CAPTCHA.
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "open-here") {
      try {
        history.replaceState(null, "", msg.url);
        location.reload();
      } catch { // the page is on UIDAI's other address
        location.assign(msg.url);
      }
    }
    return false;
  });

  const NUMBER = /S\d{27}|S\d{13}|\d{28}|\d{14}|\b\d{8}\b/;
  const asNumber = (s) => (String(s || "").toUpperCase().replace(/[\s/-]/g, "").match(NUMBER) || [])[0] || null;

  /** The number the answer is for, when the request didn't show it: the result screen or the box. */
  async function numberOnPage() {
    await sleep(600);
    const shown = /(?:SID|SRN|URN|EID|Enrolment (?:No|Number))\s*:?\s*\n?\s*([S\d][\d\s/]{7,40})/i.exec(document.body.innerText || "");
    if (shown && asNumber(shown[1])) return asNumber(shown[1]);
    const box = [...document.querySelectorAll("input")]
      .find((i) => i.type !== "radio" && i.offsetParent && i.name !== "captcha" && asNumber(i.value));
    return box ? asNumber(box.value) : null;
  }

  // UIDAI's answer, passed on by uidai-main.js
  window.addEventListener("message", async (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const d = event.data;
    if (!d || d.source !== "sahayi-uidai") return;
    const number = d.number || (await numberOnPage());
    if (!number) return;
    if (!chrome.runtime?.id) { // this copy of the script can't reach the extension any more
      if (code) banner("The Sahayi Portal Helper was updated while this page was open, so Sahayi was not updated. Reload the Sahayi page and open the application from there again.", "error");
      return;
    }
    chrome.runtime.sendMessage(
      { type: "report", portal: "uidai", applNo: number, status: d.message || d.code, code: d.code, date: d.date },
      (r) => {
        if (chrome.runtime.lastError || !r || r.state === "none") return; // not opened from Sahayi
        banner(r.message, r.state === "ok" ? (r.changed ? "ok" : "info") : "error");
      }
    );
  });
})();
