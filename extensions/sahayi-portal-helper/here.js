// Runs on the portal pages whose tab is reused (as early as possible, so it also answers while a
// slow page is loading). Tells the extension that this tab is still on the portal.

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "still-here") sendResponse({ ok: true });
  return false;
});

// The link's one-time code has arrived here, so the new application really did load (background.js
// tries again when it hears nothing)
{
  const landed = (/[#&]sahayi=([a-z0-9]{8,24})/.exec(location.hash) || [])[1];
  if (landed) chrome.runtime.sendMessage({ type: "landed", code: landed }, () => void chrome.runtime.lastError);
}
