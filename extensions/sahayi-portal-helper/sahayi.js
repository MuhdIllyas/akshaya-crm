// Runs on Sahayi pages. Marks the page so Sahayi knows the helper is installed, and passes on
// which application staff are opening on a portal ("Open on eDistrict / UIDAI" posts it).

document.documentElement.dataset.sahayiHelper = chrome.runtime.getManifest().version;

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const d = event.data;
  if (!d || d.source !== "sahayi" || d.type !== "portal-open") return;
  const NUMBERS = { edistrict: /^\d{6,15}$/, uidai: /^(S\d{27}|S\d{13}|\d{28}|\d{14}|\d{8})$/ };
  if (!NUMBERS[d.portal]?.test(String(d.applNo || "")) || typeof d.token !== "string") return;
  chrome.runtime.sendMessage({
    type: "remember",
    entry: {
      portal: d.portal, applNo: String(d.applNo), numberKind: d.numberKind || null,
      handoff: typeof d.handoff === "string" ? d.handoff : null,
      token: d.token, api: String(d.api || ""), org: d.org || null,
    },
  });
});
