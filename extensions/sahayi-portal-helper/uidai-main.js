// Runs inside UIDAI's "Check Enrolment / Update Status" page (the page's own world, so it can see
// the page's requests). When the page gets UIDAI's answer to a status check (after staff typed
// the CAPTCHA and clicked Check status), passes on only the number asked about, UIDAI's message
// code, its English message and the date the request finished: nothing else from the reply.

(function () {
  const STATUS_URL = /\/aadhaar-request-status/;
  const NUMBER = /S\d{27}|S\d{13}|\d{28}|\d{14}|\b\d{8}\b/;

  function pass(body, text) {
    let reply;
    try { reply = JSON.parse(text); } catch { return; }
    const number = (String(body || "").toUpperCase().replace(/[\s/-]/g, "").match(NUMBER) || [])[0] || null;
    const d = Array.isArray(reply?.statusData) ? reply.statusData[0] : null;
    const out = d
      ? { code: d.resMessageCode || null, message: d.resMessage || null, date: d.uidCompletedOrRejectedDate || null }
      : { code: reply?.errorCode || null, message: reply?.errorDetails?.messageEnglish || reply?.message || null, date: null };
    if (!out.code && !out.message) return;
    window.postMessage({ source: "sahayi-uidai", number, ...out }, window.location.origin);
  }

  const origFetch = window.fetch;
  window.fetch = async function (input, init) {
    const res = await origFetch.apply(this, arguments);
    try {
      const url = String(input?.url || input);
      if (STATUS_URL.test(url)) {
        const body = init?.body ?? null;
        res.clone().text().then((t) => pass(body, t)).catch(() => {});
      }
    } catch { /* never get in the page's way */ }
    return res;
  };

  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__sahayiUrl = String(url || "");
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    if (STATUS_URL.test(this.__sahayiUrl || "")) {
      this.addEventListener("load", () => {
        try { pass(body, this.responseText); } catch { /* ignore */ }
      });
    }
    return send.apply(this, arguments);
  };
})();
