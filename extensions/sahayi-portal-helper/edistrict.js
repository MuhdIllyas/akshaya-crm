// Runs on eDistrict's Track Application result page. Reads the application number and status
// shown there (never the applicant's name) and, if the application was opened from Sahayi,
// sends them to Sahayi and shows what Sahayi did.

(function () {
  /** "Application No" → "118047416", from the Application Details block. */
  function readDetails() {
    const box = document.getElementById("detailDiv");
    if (!box) return null;
    const out = {};
    for (const row of box.querySelectorAll(".row")) {
      const label = row.querySelector('label[lang="en"]');
      const value = row.querySelector("span");
      if (!label || !value) continue;
      out[label.textContent.replace(/\s+/g, " ").trim().toLowerCase()] = value.textContent.replace(/\s+/g, " ").trim();
    }
    const applNo = out["application no"];
    const status = out["application status"];
    if (!applNo || !status) return null;
    return { applNo, status, service: out["service name"] || null };
  }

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
      el.style.cssText = "position:fixed;top:16px;right:16px;z-index:2147483647;max-width:360px;padding:12px 16px;"
        + "border-radius:12px;border:1px solid;font:600 14px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.15);cursor:pointer";
      el.title = "Click to hide";
      el.addEventListener("click", () => el.remove());
      document.body.appendChild(el);
    }
    el.style.background = colours[0];
    el.style.color = colours[1];
    el.style.borderColor = colours[2];
    el.textContent = `Sahayi: ${text}`;
  }

  const details = readDetails();
  if (!details) return;

  let tries = 0;
  function report() {
    chrome.runtime.sendMessage({ type: "report", portal: "edistrict", ...details }, (r) => {
      if (chrome.runtime.lastError || !r) return;
      // Not opened from Sahayi (or the hand-off hasn't arrived yet): try once more, then stay quiet
      if (r.state === "none") {
        if (++tries < 3) setTimeout(report, 1500);
        return;
      }
      banner(r.message, r.state === "ok" ? (r.changed ? "ok" : "info") : "error");
    });
  }
  report();
})();
