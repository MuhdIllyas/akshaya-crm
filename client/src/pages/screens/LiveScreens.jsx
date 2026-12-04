// Live Screens: every shared staff screen in one grid.
// Admin -> own centre. Superadmin -> all centres (with a centre filter).
// Tiles are low quality (~2 fps); click one to open it in full quality.
// "Online, not sharing" lets you send a request; the staff member decides.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { FiMonitor, FiMaximize, FiMaximize2, FiX, FiSend, FiUsers, FiWifiOff, FiClock } from "react-icons/fi";
import { toast } from "react-toastify";
import {
  getScreenSocket,
  DEFAULT_ICE,
  TO_SHARER,
  TO_VIEWER,
  createPeer,
  plainSdp,
  setRemote,
  addRemoteCandidate,
} from "@/services/screenShare";
import VideoView from "@/components/screenshare/VideoView";

const timeOf = (iso) =>
  iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '';

const LiveScreens = () => {
  const role = localStorage.getItem('role');
  const allowed = role === 'admin' || role === 'superadmin';

  const [staffList, setStaffList] = useState([]);
  const [streams, setStreams] = useState({}); // sharerId -> MediaStream
  const [states, setStates] = useState({}); // sharerId -> 'connecting' | 'live' | 'failed'
  const [focusId, setFocusId] = useState(null);
  const [centreFilter, setCentreFilter] = useState('all');
  const [connected, setConnected] = useState(false);
  const [asked, setAsked] = useState({}); // socketId -> true (button feedback)

  const socketRef = useRef(null);
  const peersRef = useRef(new Map()); // sharerId -> RTCPeerConnection
  const joinedRef = useRef(new Set()); // sharerIds we've sent view:join for
  const iceRef = useRef(DEFAULT_ICE);
  const focusRef = useRef(null);
  const focusBoxRef = useRef(null);

  const setState = (id, value) =>
    setStates((s) => {
      const next = { ...s };
      if (value) next[id] = value;
      else delete next[id];
      return next;
    });

  const closePeer = useCallback((sharerId, notifyServer = true) => {
    peersRef.current.get(sharerId)?.close();
    peersRef.current.delete(sharerId);
    if (notifyServer && joinedRef.current.has(sharerId)) {
      socketRef.current?.emit('view:leave', { socketId: sharerId });
    }
    joinedRef.current.delete(sharerId);
    setStreams((s) => {
      const next = { ...s };
      delete next[sharerId];
      return next;
    });
    setState(sharerId, null);
  }, []);

  const closeAll = useCallback(
    (notifyServer) => {
      [...joinedRef.current, ...peersRef.current.keys()].forEach((id) => closePeer(id, notifyServer));
    },
    [closePeer]
  );

  // ---------------- socket wiring ----------------
  useEffect(() => {
    if (!allowed || !localStorage.getItem('token')) return undefined;
    const socket = getScreenSocket();
    socketRef.current = socket;
    setConnected(socket.connected);

    const onIce = (servers) => {
      iceRef.current = servers;
    };
    const onList = (list) => setStaffList(list);

    const onSignal = async ({ from, data }) => {
      try {
        if (data?.dir !== TO_VIEWER) return;
        if (data.sdp && data.sdp.type === 'offer') {
          if (!joinedRef.current.has(from)) return; // we didn't ask for this one
          peersRef.current.get(from)?.close();
          const pc = createPeer({ iceServers: iceRef.current, peerId: from, socket, dir: TO_SHARER });
          peersRef.current.set(from, pc);
          pc.ontrack = (e) => {
            const stream = e.streams[0] || new MediaStream([e.track]);
            setStreams((s) => ({ ...s, [from]: stream }));
          };
          pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'connected') setState(from, 'live');
            if (pc.connectionState === 'failed') setState(from, 'failed');
          };
          await setRemote(pc, data.sdp);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit('signal', { to: from, data: { dir: TO_SHARER, sdp: plainSdp(pc.localDescription) } });
        } else if (data.candidate) {
          const pc = peersRef.current.get(from);
          if (pc) await addRemoteCandidate(pc, data.candidate);
        }
      } catch (err) {
        console.error('LiveScreens.jsx: signal error', err);
        setState(from, 'failed');
      }
    };

    const onEnded = ({ socketId }) => closePeer(socketId, false);
    const onError = ({ message, socketId }) => {
      if (socketId) closePeer(socketId, false);
      toast.error(message);
    };
    const onConnect = () => {
      setConnected(true);
      closeAll(false); // server forgot our old pairings; the join effect re-joins
    };
    const onDisconnect = () => {
      setConnected(false);
      closeAll(false);
    };

    socket.on('ice:config', onIce);
    socket.on('staff:list', onList);
    socket.on('signal', onSignal);
    socket.on('share:ended', onEnded);
    socket.on('screen:error', onError);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    const onConnectError = (err) => console.error('LiveScreens.jsx: socket error', err.message);
    socket.on('connect_error', onConnectError);

    // In case the socket was already connected (e.g. opened by StaffScreenShare)
    if (socket.connected) socket.emit('screen:sync');

    return () => {
      socket.off('ice:config', onIce);
      socket.off('staff:list', onList);
      socket.off('signal', onSignal);
      socket.off('share:ended', onEnded);
      socket.off('screen:error', onError);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      closeAll(true);
    };
  }, [allowed, closePeer, closeAll]);

  // ---------------- derived lists ----------------
  const centres = useMemo(() => {
    const map = new Map();
    staffList.forEach((s) => map.set(String(s.centreId), s.centreName));
    return [...map.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  }, [staffList]);

  const visible = useMemo(
    () =>
      staffList.filter((s) => centreFilter === 'all' || String(s.centreId) === centreFilter),
    [staffList, centreFilter]
  );
  const sharingList = useMemo(() => visible.filter((s) => s.sharing), [visible]);
  const idleList = useMemo(() => visible.filter((s) => !s.sharing), [visible]);

  // ---------------- join / leave screens as the list changes ----------------
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !connected) return;
    const wanted = new Set(sharingList.map((s) => s.socketId));
    wanted.forEach((id) => {
      if (!joinedRef.current.has(id)) {
        joinedRef.current.add(id);
        setState(id, 'connecting');
        socket.emit('view:join', { socketId: id, quality: id === focusRef.current ? 'full' : 'thumb' });
      }
    });
    [...joinedRef.current].forEach((id) => {
      if (!wanted.has(id)) closePeer(id, true);
    });
    if (focusRef.current && !wanted.has(focusRef.current)) setFocusId(null);
  }, [sharingList, connected, closePeer]);

  // ---------------- focus: full quality for the opened screen ----------------
  useEffect(() => {
    const socket = socketRef.current;
    const prev = focusRef.current;
    if (socket && prev && prev !== focusId && joinedRef.current.has(prev)) {
      socket.emit('view:quality', { socketId: prev, quality: 'thumb' });
    }
    if (socket && focusId && joinedRef.current.has(focusId)) {
      socket.emit('view:quality', { socketId: focusId, quality: 'full' });
    }
    focusRef.current = focusId;
  }, [focusId]);

  const retry = (id) => {
    closePeer(id, true);
    // the join effect only runs on list changes, so join again directly
    const socket = socketRef.current;
    if (!socket) return;
    joinedRef.current.add(id);
    setState(id, 'connecting');
    socket.emit('view:join', { socketId: id, quality: id === focusRef.current ? 'full' : 'thumb' });
  };

  const askToShare = (s) => {
    socketRef.current?.emit('share:ask', { socketId: s.socketId });
    setAsked((a) => ({ ...a, [s.socketId]: true }));
    toast.info(`Request sent to ${s.username}`);
    setTimeout(() => setAsked((a) => ({ ...a, [s.socketId]: false })), 15000);
  };

  const goFullscreen = () => focusBoxRef.current?.requestFullscreen?.();

  if (!allowed) {
    return (
      <div className="p-10 text-center text-slate-600">Only admins and superadmins can view staff screens.</div>
    );
  }

  const focused = focusId ? staffList.find((s) => s.socketId === focusId) : null;

  return (
    <div>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-navy-700 text-white flex items-center justify-center">
            <FiMonitor size={20} />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-800">Live Screens</h1>
            <p className="text-sm text-slate-500">
              {sharingList.length} sharing · {idleList.length} online, not sharing
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {role === 'superadmin' && (
            <select
              value={centreFilter}
              onChange={(e) => setCentreFilter(e.target.value)}
              className="px-3 py-2 border border-slate-300 rounded-lg bg-white text-sm focus:ring-2 focus:ring-navy-700"
            >
              <option value="all">All centres</option>
              {centres.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <span
            className={`flex items-center gap-2 text-xs font-medium px-3 py-1.5 rounded-full ${
              connected ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${connected ? 'bg-green-500' : 'bg-red-500'}`} />
            {connected ? 'Connected' : 'Reconnecting…'}
          </span>
        </div>
      </div>

      {/* Screen grid */}
      {sharingList.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center">
          <FiMonitor className="mx-auto text-slate-400" size={36} />
          <p className="mt-3 text-slate-700 font-medium">No one is sharing their screen right now</p>
          <p className="text-sm text-slate-500 mt-1">Use “Ask to share” below to send a request to a staff member.</p>
        </div>
      ) : (
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {sharingList.map((s) => {
            const state = states[s.socketId] || 'connecting';
            return (
              <motion.div
                key={s.socketId}
                layout
                className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden group"
              >
                <button
                  onClick={() => setFocusId(s.socketId)}
                  className="relative block w-full aspect-video bg-slate-900"
                  title="Open full quality"
                >
                  {streams[s.socketId] && (
                    <VideoView stream={streams[s.socketId]} className="w-full h-full object-contain" />
                  )}
                  {state !== 'live' && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-300 text-sm gap-2">
                      {state === 'failed' ? (
                        <>
                          <FiWifiOff size={22} />
                          Could not connect
                        </>
                      ) : (
                        <>
                          <span className="w-6 h-6 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" />
                          Connecting…
                        </>
                      )}
                    </div>
                  )}
                  <span className="absolute top-2 left-2 flex items-center gap-1 bg-red-600 text-white text-[10px] font-bold px-2 py-0.5 rounded">
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" /> LIVE
                  </span>
                  <span className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition bg-black/30">
                    <FiMaximize2 className="text-white" size={28} />
                  </span>
                </button>
                <div className="px-4 py-3 flex items-center justify-between">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800 truncate">{s.username}</p>
                    <p className="text-xs text-slate-500 truncate">
                      {s.centreName}
                      {s.role === 'admin' ? ' · Admin' : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="flex items-center gap-1 text-xs text-slate-500">
                      <FiClock size={12} /> {timeOf(s.startedAt)}
                    </span>
                    {state === 'failed' && (
                      <button
                        onClick={() => retry(s.socketId)}
                        className="text-xs text-navy-700 font-semibold hover:underline"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Online but not sharing */}
      <div className="mt-8 bg-white rounded-2xl border border-slate-200">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
          <FiUsers className="text-navy-700" />
          <h2 className="font-semibold text-slate-800">Online, not sharing</h2>
        </div>
        {idleList.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">No other staff online.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {idleList.map((s) => (
              <li key={s.socketId} className="px-5 py-3 flex items-center justify-between">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center font-semibold">
                    {s.username?.[0]?.toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium text-slate-800 truncate">{s.username}</p>
                    <p className="text-xs text-slate-500 truncate">
                      {s.centreName}
                      {s.role === 'admin' ? ' · Admin' : ''}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => askToShare(s)}
                  disabled={asked[s.socketId]}
                  className="flex items-center gap-2 text-sm px-3 py-1.5 rounded-lg bg-navy-700 text-white hover:bg-navy-800 disabled:bg-slate-300 disabled:cursor-not-allowed"
                >
                  <FiSend size={14} /> {asked[s.socketId] ? 'Requested' : 'Ask to share'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Focused screen (full quality) */}
      <AnimatePresence>
        {focused && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/90 flex flex-col"
          >
            <div className="flex items-center justify-between px-5 py-3 text-white">
              <div>
                <p className="font-semibold">{focused.username}</p>
                <p className="text-xs text-slate-400">
                  {focused.centreName} · sharing since {timeOf(focused.startedAt)} · view only
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={goFullscreen}
                  className="p-2 rounded-lg hover:bg-white/10"
                  title="Full screen"
                >
                  <FiMaximize size={20} />
                </button>
                <button
                  onClick={() => setFocusId(null)}
                  className="p-2 rounded-lg hover:bg-white/10"
                  title="Close"
                >
                  <FiX size={22} />
                </button>
              </div>
            </div>
            <div ref={focusBoxRef} className="flex-1 flex items-center justify-center p-4 bg-black">
              {streams[focused.socketId] ? (
                <VideoView stream={streams[focused.socketId]} className="max-w-full max-h-full" />
              ) : (
                <p className="text-slate-400">Connecting…</p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default LiveScreens;
