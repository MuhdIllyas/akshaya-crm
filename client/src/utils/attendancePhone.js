/* One phone per staff member (attendance): who this phone is.
   Inside the Android app the app gives its own identity (window.SahayiApp), which
   survives clearing the page's data. Anywhere else a random marker is kept in this
   browser; clearing the browser's data or reinstalling loses it, and the person then
   has to ask for approval again. The server only ever keeps a hash of it. */

const KEY = "sahayi_phone_id";

const randomId = () => {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

const appId = () => {
  try {
    const id = window.SahayiApp?.deviceId?.();
    return typeof id === "string" && id.length >= 16 ? id : null;
  } catch {
    return null;
  }
};

const label = (inApp) => {
  const ua = navigator.userAgent || "";
  const kind = /iPhone|iPod/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android phone" : "Computer";
  return inApp ? `${kind} (Sahayi app)` : `${kind} (browser)`;
};

// { id, label } to send with a punch, or null where nothing can be saved (private mode).
export const thisPhone = () => {
  const fromApp = appId();
  if (fromApp) return { id: `app:${fromApp}`, label: label(true) };
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = `web:${randomId()}`;
      localStorage.setItem(KEY, id);
    }
    return { id, label: label(false) };
  } catch {
    return null;
  }
};
