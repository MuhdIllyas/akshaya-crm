// Top-bar "Screen" chip (staff, supervisor, admin).
//
// - Share my screen (must be "Entire screen"); red while sharing, with Stop.
// - Admin / superadmin of the centre can watch once you share (Live Screens page).
// - Colleagues in the same centre:  Request to view  -> they must click Allow
//                                    Invite to help   -> they get a pop-up to open your screen
// - "Watching your screen" list: remove any colleague; stop sharing ends everything.
// - Admins see a link to Live Screens instead of the colleague list.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { FiMonitor, FiStopCircle, FiX, FiEye, FiSend, FiUserPlus, FiUserX, FiMaximize, FiGrid } from "react-icons/fi";
import { toast } from "react-toastify";
import {
  getScreenSocket,
  QUALITY,
  DEFAULT_ICE,
  TO_SHARER,
  TO_VIEWER,
  createPeer,
  plainSdp,
  setRemote,
  addRemoteCandidate,
  applyQuality,
  canCaptureScreen,
} from "@/services/screenShare";
import useColleagueViewer from "./useColleagueViewer";
import VideoView from "./VideoView";

const BOSS_ROLES = ["admin", "superadmin"];

const useTimedFlags = () => {
  const [flags, setFlags] = useState({});
  const mark = useCallback((key) => {
    setFlags((f) => ({ ...f, [key]: true }));
    setTimeout(() => setFlags((f) => ({ ...f, [key]: false })), 15000);
  }, []);
  return [flags, mark];
};

function Popup({ children, onClose }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: 16, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 16, opacity: 0 }}
        className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </motion.div>
    </motion.div>
  );
}

export default function ScreenShareChip({ role, liveScreensPath }) {
  const isBoss = BOSS_ROLES.includes(role);

  const [socket, setSocket] = useState(null);
  const [open, setOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [viewers, setViewers] = useState({}); // viewerId -> { name, role, quality }
  const [askedBy, setAskedBy] = useState(null); // { from, role, fromSocketId }
  const [colleagues, setColleagues] = useState([]);
  const [link, setLink] = useState({ ok: false, error: null }); // screen server connection
  const [requested, markRequested] = useTimedFlags();
  const [invited, markInvited] = useTimedFlags();

  const socketRef = useRef(null);
  const streamRef = useRef(null);
  const peersRef = useRef(new Map()); // viewerId -> RTCPeerConnection
  const iceRef = useRef(DEFAULT_ICE);
  const wrapRef = useRef(null);
  const viewBoxRef = useRef(null);

  const viewer = useColleagueViewer(isBoss ? null : socket, iceRef);

  /* ---------------- sharing ---------------- */
  const closePeer = useCallback((viewerId) => {
    peersRef.current.get(viewerId)?.close();
    peersRef.current.delete(viewerId);
    setViewers((v) => {
      const next = { ...v };
      delete next[viewerId];
      return next;
    });
  }, []);

  const closeAllPeers = useCallback(() => {
    peersRef.current.forEach((pc) => pc.close());
    peersRef.current.clear();
    setViewers({});
  }, []);

  const stopShare = useCallback(
    (notify = true) => {
      closeAllPeers();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setSharing(false);
      if (notify) socketRef.current?.emit("share:stopped");
    },
    [closeAllPeers]
  );

  // true when the screen is being shared
  const startShare = useCallback(async () => {
    setAskedBy(null);
    if (streamRef.current) return true;
    if (!canCaptureScreen()) {
      toast.error("Screen sharing works on a computer in Chrome or Edge.");
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: "monitor", frameRate: { max: 15 } },
        audio: false,
        monitorTypeSurfaces: "include",
        selfBrowserSurface: "exclude",
        surfaceSwitching: "exclude",
      });
      const track = stream.getVideoTracks()[0];
      const surface = track.getSettings().displaySurface;
      if (surface && surface !== "monitor") {
        stream.getTracks().forEach((t) => t.stop());
        toast.error('Please choose "Entire screen" so others can see everything.');
        return false;
      }
      track.contentHint = "detail"; // keeps text sharp
      track.addEventListener("ended", () => stopShare(true)); // Chrome's own "Stop sharing" bar
      streamRef.current = stream;
      setSharing(true);
      socketRef.current?.emit("share:started");
      toast.success("Your screen is now shared.");
      return true;
    } catch (err) {
      if (err.name !== "NotAllowedError") toast.error("Could not start screen sharing: " + err.message);
      return false;
    }
  }, [stopShare]);

  const acceptAsk = useCallback(async () => {
    const ask = askedBy;
    setAskedBy(null);
    if (!ask) return;
    const ok = await startShare();
    // Admin / superadmin can already watch once you share; a colleague needs your OK.
    if (ok && !BOSS_ROLES.includes(ask.role)) {
      socketRef.current?.emit("share:grant", { viewerId: ask.fromSocketId });
    }
  }, [askedBy, startShare]);

  const removeViewer = useCallback(
    (viewerId) => {
      socketRef.current?.emit("share:revoke", { viewerId });
      closePeer(viewerId);
    },
    [closePeer]
  );

  const requestView = (c) => {
    socketRef.current?.emit("share:ask", { socketId: c.socketId });
    markRequested(c.socketId);
    toast.info(`Request sent to ${c.username}. Waiting for them to allow…`);
  };

  const inviteHelp = (c) => {
    socketRef.current?.emit("share:invite", { socketId: c.socketId });
    markInvited(c.socketId);
    toast.info(`${c.username} has been invited to view your screen`);
  };

  /* ---------------- socket ---------------- */
  useEffect(() => {
    if (!localStorage.getItem("token")) return undefined;
    const s = getScreenSocket();
    socketRef.current = s;
    setSocket(s);

    const onIce = (servers) => {
      iceRef.current = servers;
    };
    const onList = (list) => setColleagues(list);

    const onAsked = ({ from, role: fromRole, fromSocketId }) => {
      // A boss's Live Screens page connects by itself once you're sharing.
      if (streamRef.current && BOSS_ROLES.includes(fromRole)) return;
      setAskedBy({ from, role: fromRole, fromSocketId });
    };

    const onViewNew = async ({ viewerId, viewerName, viewerRole, quality }) => {
      const stream = streamRef.current;
      if (!stream) return;
      peersRef.current.get(viewerId)?.close();
      const pc = createPeer({ iceServers: iceRef.current, peerId: viewerId, socket: s, dir: TO_VIEWER });
      peersRef.current.set(viewerId, pc);
      pc.onconnectionstatechange = () => {
        if (["failed", "closed"].includes(pc.connectionState)) closePeer(viewerId);
      };
      pc.addTransceiver(stream.getVideoTracks()[0], {
        direction: "sendonly",
        streams: [stream],
        sendEncodings: [{ ...(QUALITY[quality] || QUALITY.thumb) }],
      });
      setViewers((v) => ({ ...v, [viewerId]: { name: viewerName, role: viewerRole, quality } }));
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        s.emit("signal", { to: viewerId, data: { dir: TO_VIEWER, sdp: plainSdp(pc.localDescription) } });
      } catch (err) {
        console.error("ScreenShareChip: offer failed", err);
        closePeer(viewerId);
      }
    };

    const onViewQuality = ({ viewerId, quality }) => {
      const pc = peersRef.current.get(viewerId);
      if (!pc) return;
      applyQuality(pc, quality);
      setViewers((v) => (v[viewerId] ? { ...v, [viewerId]: { ...v[viewerId], quality } } : v));
    };

    const onViewLeft = ({ viewerId }) => closePeer(viewerId);

    const onSignal = async ({ from, data }) => {
      if (data?.dir !== TO_SHARER) return;
      const pc = peersRef.current.get(from);
      if (!pc) return;
      try {
        if (data.sdp) await setRemote(pc, data.sdp);
        else if (data.candidate) await addRemoteCandidate(pc, data.candidate);
      } catch (err) {
        console.error("ScreenShareChip: signal error", err);
      }
    };

    const onError = ({ message, socketId }) => {
      if (!socketId) toast.error(message);
    };

    // After a network drop the server gives us a new socket id: keep the captured
    // screen and announce it again; viewers reconnect by themselves.
    const onConnect = () => {
      setLink({ ok: true, error: null });
      if (streamRef.current) s.emit("share:started");
    };
    const onDisconnect = () => {
      setLink((l) => ({ ...l, ok: false }));
      closeAllPeers();
    };
    const onConnectError = (err) => setLink({ ok: false, error: err?.message || "Connection failed" });

    s.on("ice:config", onIce);
    s.on("staff:list", onList);
    s.on("share:asked", onAsked);
    s.on("view:new", onViewNew);
    s.on("view:quality", onViewQuality);
    s.on("view:left", onViewLeft);
    s.on("signal", onSignal);
    s.on("screen:error", onError);
    s.on("connect", onConnect);
    s.on("disconnect", onDisconnect);
    s.on("connect_error", onConnectError);

    setLink({ ok: s.connected, error: null });
    if (s.connected) s.emit("screen:sync");

    return () => {
      s.off("ice:config", onIce);
      s.off("staff:list", onList);
      s.off("share:asked", onAsked);
      s.off("view:new", onViewNew);
      s.off("view:quality", onViewQuality);
      s.off("view:left", onViewLeft);
      s.off("signal", onSignal);
      s.off("screen:error", onError);
      s.off("connect", onConnect);
      s.off("disconnect", onDisconnect);
      s.off("connect_error", onConnectError);
      if (streamRef.current) stopShare(true);
    };
  }, [closePeer, closeAllPeers, stopShare]);

  // close the dropdown on an outside click
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const viewerList = Object.entries(viewers);
  const watcherNames = [...new Set(viewerList.map(([, v]) => v.name))];
  const askIsColleague = askedBy && !BOSS_ROLES.includes(askedBy.role);
  const sharingColleagues = colleagues.filter((c) => c.sharing).length;

  return (
    <div ref={wrapRef} className="relative">
      {/* Chip */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title={sharing ? "You are sharing your screen" : "Screen sharing"}
        aria-label="Screen sharing"
        className={`inline-flex h-11 items-center gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors ${
          sharing
            ? "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
        }`}
      >
        {sharing ? (
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
          </span>
        ) : (
          <FiMonitor className="h-4 w-4" />
        )}
        <span className="hidden sm:inline">{sharing ? `Sharing${watcherNames.length ? ` · ${watcherNames.length}` : ""}` : "Screen"}</span>
        {!sharing && sharingColleagues > 0 && !isBoss && (
          <span className="rounded-full bg-navy-700 px-1.5 text-[11px] text-white">{sharingColleagues}</span>
        )}
      </button>

      {/* Dropdown */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="absolute right-0 top-full z-[960] mt-2 max-h-[75vh] w-[min(22rem,calc(100vw-1.5rem))] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl"
          >
            {!link.ok && (
              <div className="border-b border-amber-100 bg-amber-50 px-4 py-2 text-xs text-amber-800">
                Not connected to screen sharing{link.error ? ` (${link.error})` : ""} — retrying…
              </div>
            )}

            {/* My screen */}
            <div className="border-b border-slate-100 p-4">
              {sharing ? (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">You are sharing your screen</p>
                      <p className="text-xs text-slate-500">
                        {watcherNames.length ? `Viewed by ${watcherNames.join(", ")}` : "No one is watching right now"}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => stopShare(true)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      <FiStopCircle /> Stop
                    </button>
                  </div>
                  {viewerList.length > 0 && (
                    <ul className="mt-3 space-y-1.5">
                      {viewerList.map(([viewerId, v]) => (
                        <li key={viewerId} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
                          <span className="flex items-center gap-2 text-slate-700">
                            <FiEye className="text-slate-400" /> {v.name}
                            <span className="text-xs text-slate-400">({v.role})</span>
                          </span>
                          {BOSS_ROLES.includes(v.role) ? (
                            <span className="text-[11px] text-slate-400">Stop to end</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => removeViewer(viewerId)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:underline"
                            >
                              <FiUserX /> Remove
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : canCaptureScreen() ? (
                <>
                  <button
                    type="button"
                    onClick={startShare}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-navy-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-navy-800"
                  >
                    <FiMonitor /> Share my screen
                  </button>
                  <p className="mt-2 text-xs text-slate-500">
                    Choose <span className="font-semibold">“Entire screen”</span>. Others can only watch — they can’t click
                    or type.
                  </p>
                </>
              ) : (
                <p className="text-xs text-slate-500">Screen sharing works on a computer in Chrome or Edge.</p>
              )}
            </div>

            {/* Admin: go to Live Screens */}
            {isBoss ? (
              liveScreensPath && (
                <Link
                  to={liveScreensPath}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2 px-4 py-3 text-sm font-medium text-navy-700 hover:bg-slate-50"
                >
                  <FiGrid /> Open Live Screens
                </Link>
              )
            ) : (
              <div className="p-2">
                <p className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Help each other · your centre
                </p>
                {colleagues.length === 0 ? (
                  <p className="px-2 py-3 text-sm text-slate-500">No colleagues online right now.</p>
                ) : (
                  <ul>
                    {colleagues.map((c) => (
                      <li key={c.socketId} className="rounded-xl px-2 py-2.5 hover:bg-slate-50">
                        <div className="flex items-center gap-3">
                          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-100 text-sm font-semibold text-slate-600">
                            {c.username?.[0]?.toUpperCase()}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-slate-800">
                              {c.username}
                              {c.role !== "staff" && <span className="text-xs font-normal text-slate-400"> · {c.role}</span>}
                            </p>
                            <p className={`text-xs ${c.sharing ? "text-red-600" : "text-emerald-600"}`}>
                              {c.sharing ? "● Sharing screen" : "● Online"}
                            </p>
                          </div>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-2 pl-12">
                          {c.canWatch ? (
                            <button
                              type="button"
                              onClick={() => {
                                setOpen(false);
                                viewer.startViewing(c.socketId, c.username);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-navy-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-navy-800"
                            >
                              <FiEye /> View screen
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => requestView(c)}
                              disabled={requested[c.socketId]}
                              className="inline-flex items-center gap-1 rounded-lg border border-navy-700 px-2.5 py-1.5 text-xs font-medium text-navy-700 hover:bg-navy-50 disabled:opacity-50"
                            >
                              <FiSend /> {requested[c.socketId] ? "Requested" : "Request to view"}
                            </button>
                          )}
                          {sharing && (
                            <button
                              type="button"
                              onClick={() => inviteHelp(c)}
                              disabled={invited[c.socketId]}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            >
                              <FiUserPlus /> {invited[c.socketId] ? "Invited" : "Invite to help"}
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {!sharing && colleagues.length > 0 && canCaptureScreen() && (
                  <p className="px-2 pb-1 pt-2 text-xs text-slate-500">
                    Stuck? Share your screen first, then <span className="font-semibold">Invite to help</span>.
                  </p>
                )}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Someone asked to see my screen */}
      <AnimatePresence>
        {askedBy && (
          <Popup onClose={() => setAskedBy(null)}>
            <div className="flex items-start justify-between">
              <div className="grid h-12 w-12 place-items-center rounded-xl bg-navy-700 text-white">
                <FiMonitor size={22} />
              </div>
              <button type="button" onClick={() => setAskedBy(null)} className="rounded-full p-2 text-slate-500 hover:bg-slate-100">
                <FiX />
              </button>
            </div>
            <h3 className="mt-4 text-lg font-bold text-slate-900">Screen share request</h3>
            <p className="mt-1 text-sm text-slate-600">
              <span className="font-semibold">{askedBy.from}</span>
              {askIsColleague ? " (colleague)" : ` (${askedBy.role})`} wants to see your screen. They can only{" "}
              <span className="font-semibold">view</span>, not click or type. You can
              {askIsColleague ? " remove them or" : ""} stop at any time.
            </p>
            {!sharing && (
              <p className="mt-3 text-xs text-slate-500">
                In the next window choose <span className="font-semibold">“Entire screen”</span> and click Share.
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAskedBy(null)}
                className="rounded-lg px-4 py-2 font-medium text-slate-600 hover:bg-slate-100"
              >
                Not now
              </button>
              <button
                type="button"
                onClick={acceptAsk}
                className="rounded-lg bg-navy-700 px-4 py-2 font-medium text-white hover:bg-navy-800"
              >
                {sharing ? "Allow" : "Allow & share"}
              </button>
            </div>
          </Popup>
        )}
      </AnimatePresence>

      {/* A colleague invited me to help */}
      <AnimatePresence>
        {viewer.invite && (
          <Popup onClose={() => viewer.setInvite(null)}>
            <div className="grid h-12 w-12 place-items-center rounded-xl bg-navy-700 text-white">
              <FiMonitor size={22} />
            </div>
            <h3 className="mt-4 text-lg font-bold text-slate-900">Help request</h3>
            <p className="mt-1 text-sm text-slate-600">
              <span className="font-semibold">{viewer.invite.username}</span> needs help and invited you to see their screen.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => viewer.setInvite(null)}
                className="rounded-lg px-4 py-2 font-medium text-slate-600 hover:bg-slate-100"
              >
                Not now
              </button>
              <button
                type="button"
                onClick={() => viewer.startViewing(viewer.invite.socketId, viewer.invite.username)}
                className="rounded-lg bg-navy-700 px-4 py-2 font-medium text-white hover:bg-navy-800"
              >
                View screen
              </button>
            </div>
          </Popup>
        )}
      </AnimatePresence>

      {/* Watching a colleague */}
      <AnimatePresence>
        {viewer.viewing && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[1001] flex flex-col bg-black/95"
          >
            <div className="flex items-center justify-between px-5 py-3 text-white">
              <div>
                <p className="font-semibold">{viewer.viewing.username}’s screen</p>
                <p className="text-xs text-slate-400">View only · they can remove you at any time</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => viewBoxRef.current?.requestFullscreen?.()}
                  className="rounded-lg p-2 hover:bg-white/10"
                  title="Full screen"
                >
                  <FiMaximize size={20} />
                </button>
                <button type="button" onClick={() => viewer.stopViewing(true)} className="rounded-lg p-2 hover:bg-white/10" title="Close">
                  <FiX size={22} />
                </button>
              </div>
            </div>
            <div ref={viewBoxRef} className="flex flex-1 items-center justify-center bg-black p-4">
              {viewer.stream ? (
                <VideoView stream={viewer.stream} className="max-h-full max-w-full" />
              ) : (
                <p className="text-slate-400">{viewer.status === "failed" ? "Could not connect" : "Connecting…"}</p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
