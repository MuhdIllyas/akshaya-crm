/* Sahayi's background worker: its only job is to show a notification in the phone's
   (or computer's) notification bar when the server pushes one, and to open Sahayi when
   it is tapped. It does not cache pages or work offline.
   The server sends the title only (server/utils/push.js). */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const title = typeof data.title === "string" && data.title ? data.title : "Akshaya Sahayi";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === "string" ? data.body : "",
      tag: typeof data.tag === "string" ? data.tag : undefined,
      // A newer one with the same tag takes the old one's place; without this it would do so silently
      renotify: typeof data.tag === "string" && data.tag !== "",
      icon: "/logo-128.png",
      badge: "/logo-128.png",
      data: { url: typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/dashboard" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/dashboard", self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // Sahayi already open: bring it forward and take it to the page
    for (const client of windows) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      try {
        await client.focus();
        if ("navigate" in client) await client.navigate(url);
        return;
      } catch { /* try the next one, or open a new window */ }
    }
    await self.clients.openWindow(url);
  })());
});
