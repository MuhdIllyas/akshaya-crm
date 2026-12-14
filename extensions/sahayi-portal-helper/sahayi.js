// Runs on Sahayi pages. Marks the page so Sahayi knows the helper is installed, and passes on
// which application staff are opening on eDistrict ("Open on eDistrict" posts it).

document.documentElement.dataset.sahayiHelper = chrome.runtime.getManifest().version;

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const d = event.data;
  if (!d || d.source !== "sahayi" || d.type !== "portal-open") return;
  if (d.portal !== "edistrict" || !/^\d{6,15}$/.test(String(d.applNo || "")) || typeof d.token !== "string") return;
  chrome.runtime.sendMessage({
    type: "remember",
    entry: { portal: d.portal, applNo: String(d.applNo), token: d.token, api: String(d.api || ""), org: d.org || null },
  });
});
