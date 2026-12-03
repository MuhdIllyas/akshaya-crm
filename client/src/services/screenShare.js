// Screen sharing (view only): the /screen socket and small WebRTC helpers.
// Used by the top-bar Screen chip (share / help a colleague) and the
// Live Screens page (admin / superadmin).
import { io } from "socket.io-client";

const API_URL = import.meta.env.VITE_API_URL;

let screenSocket = null;

export const getScreenSocket = () => {
  if (!screenSocket) {
    screenSocket = io(`${API_URL}/screen`, {
      // Own connection: without this it shares the main socket's connection,
      // which is created with autoConnect:false, so /screen never connected.
      forceNew: true,
      autoConnect: true,
      // function form: a reconnect always sends the current login token
      auth: (cb) => cb({ token: localStorage.getItem("token") }),
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
    });
  }
  if (!screenSocket.connected && !screenSocket.active) screenSocket.connect();
  return screenSocket;
};

export const closeScreenSocket = () => {
  if (screenSocket) {
    screenSocket.disconnect();
    screenSocket = null;
  }
};

// thumb = Live Screens grid tiles (cheap), full = the screen someone opened
export const QUALITY = {
  thumb: { maxFramerate: 2, scaleResolutionDownBy: 4, maxBitrate: 150_000 },
  full: { maxFramerate: 15, scaleResolutionDownBy: 1, maxBitrate: 2_500_000 },
};

export const DEFAULT_ICE = [{ urls: "stun:stun.l.google.com:19302" }];

// Every signal says which way it goes, so a person who is sharing AND watching
// the same colleague never mixes up the two connections.
export const TO_VIEWER = "s2v";
export const TO_SHARER = "v2s";

export const createPeer = ({ iceServers, peerId, socket, dir }) => {
  const pc = new RTCPeerConnection({ iceServers: iceServers || DEFAULT_ICE });
  pc._pending = []; // ICE candidates that arrive before the remote description
  pc.onicecandidate = (e) => {
    if (e.candidate) {
      socket.emit("signal", { to: peerId, data: { dir, candidate: e.candidate.toJSON() } });
    }
  };
  return pc;
};

export const plainSdp = (desc) => ({ type: desc.type, sdp: desc.sdp });

export const setRemote = async (pc, sdp) => {
  await pc.setRemoteDescription(sdp);
  for (const c of pc._pending.splice(0)) {
    try {
      await pc.addIceCandidate(c);
    } catch (e) {
      console.warn("screenShare: queued candidate failed", e);
    }
  }
};

export const addRemoteCandidate = async (pc, candidate) => {
  if (!pc.remoteDescription) {
    pc._pending.push(candidate);
    return;
  }
  try {
    await pc.addIceCandidate(candidate);
  } catch (e) {
    console.warn("screenShare: candidate failed", e);
  }
};

export const applyQuality = async (pc, quality) => {
  const sender = pc.getSenders().find((s) => s.track && s.track.kind === "video");
  if (!sender) return;
  const params = sender.getParameters();
  if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
  Object.assign(params.encodings[0], QUALITY[quality] || QUALITY.thumb);
  try {
    await sender.setParameters(params);
  } catch (e) {
    console.warn("screenShare: setParameters failed", e);
  }
};

export const canCaptureScreen = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;
