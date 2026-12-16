// Runs on Sahayi pages. Marks the page so Sahayi knows the helper is installed, and passes on
// which application staff are opening on a portal ("Open on eDistrict / UIDAI / UTIITSL / Civil Supplies / PEARL / FSSAI" posts it).

document.documentElement.dataset.sahayiHelper = chrome.runtime.getManifest().version;
// Portals this version opens itself, always in the same tab
document.documentElement.dataset.sahayiHelperTabs = "uidai edistrict utiitsl civilsupplies pearl fssai";

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const d = event.data;
  if (!d || d.source !== "sahayi" || d.type !== "portal-open") return;
  const NUMBERS = { edistrict: /^\d{6,15}$/, uidai: /^(S\d{27}|S\d{13}|\d{28}|\d{14}|\d{8})$/, utiitsl: /^[A-Z]\d{9}$/, civilsupplies: /^\d{7,10}$/, pearl: /^P\d{7,9}$/, fssai: /^\d{17}$/ };
  if (!NUMBERS[d.portal]?.test(String(d.applNo || "")) || typeof d.token !== "string") return;
  const url = typeof d.url === "string" ? d.url : null; // set when Sahayi wants us to open it
  // The extension was updated, reloaded or turned off while this page was open: this copy of the
  // script can't reach it any more, and only reloading the page brings a new one
  if (!chrome.runtime?.id) {
    window.postMessage({ source: "sahayi-helper", type: "helper-gone", openId: d.openId }, window.location.origin);
    return;
  }
  chrome.runtime.sendMessage({
    type: "remember",
    url,
    clickedAt: Number(d.clickedAt) || 0,
    entry: {
      portal: d.portal, applNo: String(d.applNo), numberKind: d.numberKind || null,
      dob: /^\d{2}\/\d{2}\/\d{4}$/.test(String(d.dob || "")) ? d.dob : null, // UTIITSL asks for it
      handoff: typeof d.handoff === "string" ? d.handoff : null,
      token: d.token, api: String(d.api || ""), org: d.org || null,
    },
  }, (r) => {
    // Sahayi opens an ordinary new tab if it doesn't hear this
    if (chrome.runtime.lastError || !url || !r?.opened) return;
    window.postMessage({ source: "sahayi-helper", type: "portal-opened", openId: d.openId }, window.location.origin);
  });
});
