/* Which notifications this screen shows. The same rule as the server's
   (server/utils/notificationDevices.js): "File from your phone" belongs on the computer,
   "File from your desk" on the phone; everything else shows on both. */

export const thisDevice = () => (window.matchMedia?.("(max-width: 767px)").matches ? "phone" : "desk");

export function showsHere(n, device = thisDevice()) {
  const type = n?.related_entity_type || n?.relatedEntityType;
  if (type !== "desk_scan") return true;
  const m = n.metadata || {};
  if (m.direction === "to_phone") return device === "phone";
  if (m.direction === "to_desk" && m.kind !== "customer") return device === "desk";
  return true;
}

/** The unread number for this screen, from { unread, unread_desk, unread_phone }. */
export const unreadHere = (counts) => counts?.[`unread_${thisDevice()}`] ?? counts?.unread;

/** Tells the server now and then that the person is using Sahayi on a computer, so that
    their phone stays quiet meanwhile. Returns a function that stops it. */
const REPORT_MS = 30000;
export function reportAtDesk(socket) {
  if (!window.matchMedia?.("(min-width: 768px) and (hover: hover) and (pointer: fine)").matches) return () => {};
  let last = 0;
  const onUse = () => {
    const now = Date.now();
    if (now - last < REPORT_MS || document.hidden || !socket.connected) return;
    last = now;
    socket.emit("at_desk");
  };
  const events = ["pointermove", "pointerdown", "keydown", "wheel"];
  events.forEach((e) => window.addEventListener(e, onUse, { passive: true, capture: true }));
  return () => events.forEach((e) => window.removeEventListener(e, onUse, { capture: true }));
}
