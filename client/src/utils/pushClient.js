/* Phone / browser notification bar for Sahayi notifications (Web Push).
   The server side is server/routes/push.js and server/utils/push.js; the worker that
   shows them is public/sw.js. Only titles are ever pushed.

   Works in: Chrome / Edge / Firefox on Android and computers, and on an iPhone ONLY when
   Sahayi was added to the Home Screen and opened from there (iOS 16.4 or newer).
   Does not work inside the Android app's own screen (a WebView has no push). */

const API = import.meta.env.VITE_API_URL;
const auth = (token) => ({ Authorization: `Bearer ${token || localStorage.getItem("token")}` });

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
const inApp = () => typeof window.SahayiApp !== "undefined";

/** Why push can't be used here, or "" when it can:
    "app" (inside the Android app), "ios-install" (iPhone, not opened from the Home Screen),
    "unsupported" (this browser has no push). */
export function pushBlocker() {
  if (inApp()) return "app";
  const has = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (!has) return isIOS() && !isStandalone() ? "ios-install" : "unsupported";
  return "";
}

const deviceName = () => {
  const ua = navigator.userAgent;
  if (isIOS()) return "iPhone or iPad";
  if (/Android/i.test(ua)) return "Android";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac OS X/i.test(ua)) return "Mac";
  return "Browser";
};

// The server's key arrives as URL-safe base64; the browser wants bytes
const keyBytes = (base64) => {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

const registration = () => navigator.serviceWorker.register("/sw.js");
const currentSubscription = async () => {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
};

const call = async (path, options = {}) => {
  const res = await fetch(`${API}/api/push${path}`, {
    ...options,
    headers: { ...auth(), ...(options.body ? { "Content-Type": "application/json" } : {}) },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error || `Failed (${res.status})`);
  return body;
};

/** { blocker, available, on, denied } for this phone or browser and the signed-in person. */
export async function pushState() {
  const blocker = pushBlocker();
  if (blocker) return { blocker, available: false, on: false, denied: false };
  const sub = await currentSubscription().catch(() => null);
  const status = await call(`/status${sub ? `?endpoint=${encodeURIComponent(sub.endpoint)}` : ""}`);
  return { blocker: "", available: !!status.available, on: !!sub && !!status.on, denied: Notification.permission === "denied" };
}

/** Switch on here. Must be called from a tap (the browser asks for permission). */
export async function pushOn() {
  const status = await call("/status");
  if (!status.available || !status.publicKey) throw new Error("Phone notifications are not set up on the server yet.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error(permission === "denied"
      ? "Notifications are blocked for Sahayi on this phone. Allow them in the phone's settings, then try again."
      : "You need to allow notifications when the phone asks.");
  }
  const reg = await registration();
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with an older server key can't be used: start again
  if (sub) {
    const had = sub.options?.applicationServerKey ? btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))) : "";
    const want = btoa(String.fromCharCode(...keyBytes(status.publicKey)));
    if (had && had !== want) { await sub.unsubscribe(); sub = null; }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(status.publicKey) });
  await call("/subscribe", { method: "POST", body: JSON.stringify({ subscription: sub.toJSON(), device: deviceName() }) });
}

/** Switch off here. */
export async function pushOff() {
  const sub = await currentSubscription();
  if (!sub) return;
  await call("/unsubscribe", { method: "POST", body: JSON.stringify({ endpoint: sub.endpoint }) });
  await sub.unsubscribe().catch(() => {});
}

export const pushTest = () => call("/test", { method: "POST" });

/** On sign-out: this browser must stop getting the person's notifications.
    `token` is the token being thrown away. Never throws. */
export async function pushSignOut(token) {
  try {
    if (pushBlocker()) return;
    const sub = await currentSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => {});
    if (token) {
      await fetch(`${API}/api/push/unsubscribe`, {
        method: "POST", keepalive: true,
        headers: { ...auth(token), "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint }),
      });
    }
  } catch { /* the server also drops a subscription the browser no longer has */ }
}

/** Once per visit: a subscription left in this browser by someone else (their session
    ended without signing out) must not keep delivering to it. If this browser has a
    subscription that is not the signed-in person's, drop it. Never throws. */
export async function pushReconcile() {
  try {
    if (pushBlocker() || !localStorage.getItem("token")) return;
    const sub = await currentSubscription();
    if (!sub) return;
    const status = await call(`/status?endpoint=${encodeURIComponent(sub.endpoint)}`);
    if (!status.on) await sub.unsubscribe();
  } catch { /* checked again on the next visit */ }
}
