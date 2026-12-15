// Runs on the portal pages whose tab is reused (as early as possible, so it also answers while a
// slow page is loading). Tells the extension that this tab is still on the portal.

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "still-here") sendResponse({ ok: true });
  return false;
});
