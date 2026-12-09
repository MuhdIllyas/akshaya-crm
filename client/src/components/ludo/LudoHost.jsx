import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "react-toastify";
import { socket } from "@/services/socket";

/* The way into the hidden game room. Nothing in the menus leads to it.

   - Computer: click an empty part of any page and type  l u d o  (letters in a
     row, each within 2 seconds). Typing inside a text box, a search field, a
     note or a chat never counts, so a customer called "Ludovic" is just a name.
   - Phone: hold the logo in the top bar for 3 seconds.
   - Or accept a colleague's invite (a small pop-up, bottom left).

   The server decides whether the room may open (staff logins only, and the
   centre admin's switch in Settings → Game room). When it may not, nothing
   happens at all, apart from one line saying the hours when hours are set.

   Work comes first: a notification or a token handed to you hides the room.
   Your seat is kept; type "ludo" again to go back. */

const LudoRoom = lazy(() => import("./LudoRoom"));

const API = import.meta.env.VITE_API_URL;
const WORD = "ludo";
const KEY_GAP_MS = 2000;
const HOLD_MS = 3000;
const INVITE_MS = 30000;
const STAFF_ROLES = ["staff", "supervisor", "admin", "superadmin"];

const isTypingTarget = (el) => {
  if (!el || el === document.body) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable || !!el.closest?.('[contenteditable="true"], [role="textbox"], [role="combobox"]');
};

const to12h = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
};

const fetchAccess = () =>
  fetch(`${API}/api/games/ludo/access`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } })
    .then((r) => (r.ok ? r.json() : { allowed: false }))
    .catch(() => ({ allowed: false }));

export default function LudoHost() {
  const role = String(localStorage.getItem("role") || "").trim().toLowerCase();
  const enabled = STAFF_ROLES.includes(role);
  const [open, setOpen] = useState(false);
  const [joinTableId, setJoinTableId] = useState(null);
  const [invite, setInvite] = useState(null);
  const openRef = useRef(false);
  openRef.current = open;

  const tryOpen = useCallback(async (tableId = null) => {
    if (openRef.current) return;
    const access = await fetchAccess();
    if (!access.allowed) {
      if (access.mode === "hours") toast.info(`Opens from ${to12h(access.from)} to ${to12h(access.to)}.`);
      return;
    }
    setJoinTableId(tableId);
    setOpen(true);
  }, []);

  const close = useCallback(() => { setOpen(false); setJoinTableId(null); }, []);

  // The secret word.
  useEffect(() => {
    if (!enabled) return undefined;
    let typed = "";
    let last = 0;
    const onKey = (e) => {
      if (openRef.current || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) { typed = ""; return; }
      const now = Date.now();
      if (now - last > KEY_GAP_MS) typed = "";
      last = now;
      typed = (typed + e.key.toLowerCase()).slice(-WORD.length);
      if (typed === WORD) { typed = ""; tryOpen(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, tryOpen]);

  // Phone: hold the logo.
  useEffect(() => {
    if (!enabled) return undefined;
    let timer = null;
    const cancel = () => { clearTimeout(timer); timer = null; };
    const down = (e) => {
      if (!e.target.closest?.("[data-hold-logo]")) return;
      cancel();
      timer = setTimeout(() => { timer = null; tryOpen(); }, HOLD_MS);
    };
    const noMenu = (e) => { if (e.target.closest?.("[data-hold-logo]")) e.preventDefault(); };
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", cancel);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("pointermove", cancel);
    document.addEventListener("contextmenu", noMenu);
    return () => {
      cancel();
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", cancel);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("pointermove", cancel);
      document.removeEventListener("contextmenu", noMenu);
    };
  }, [enabled, tryOpen]);

  // Invites, and work arriving.
  useEffect(() => {
    if (!enabled) return undefined;
    let hideTimer = null;
    const onInvited = async (data) => {
      if (openRef.current) return; // already in the room: the table shows under "Open tables"
      if (!(await fetchAccess()).allowed) return;
      setInvite(data);
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => setInvite(null), INVITE_MS);
    };
    const workArrived = () => { if (openRef.current) close(); };
    const onReassigned = (d) => { if (String(d?.staff_id) === String(localStorage.getItem("id"))) workArrived(); };
    socket.on("ludo:invited", onInvited);
    socket.on("notification", workArrived);
    socket.on("tokenReassigned", onReassigned);
    return () => {
      clearTimeout(hideTimer);
      socket.off("ludo:invited", onInvited);
      socket.off("notification", workArrived);
      socket.off("tokenReassigned", onReassigned);
    };
  }, [enabled, close]);

  if (!enabled) return null;

  return (
    <>
      {invite && !open && (
        <div role="status" className="fixed bottom-20 left-4 z-[9980] w-[min(320px,calc(100vw-2rem))] rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-xl md:bottom-4">
          <p className="text-sm"><strong className="font-semibold">{invite.from}</strong> invites you to a game of Ludo.</p>
          <div className="mt-3 flex gap-2">
            <button type="button" className="min-h-[44px] flex-1 rounded-xl bg-navy-700 px-3 text-sm font-semibold text-white hover:bg-navy-800"
              onClick={() => { const id = invite.tableId; setInvite(null); tryOpen(id); }}>
              Join
            </button>
            <button type="button" className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50" onClick={() => setInvite(null)}>
              Not now
            </button>
          </div>
        </div>
      )}
      {open && (
        <Suspense fallback={null}>
          <LudoRoom onClose={close} joinTableId={joinTableId} />
        </Suspense>
      )}
    </>
  );
}
