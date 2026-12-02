// Watching ONE colleague's screen (staff / supervisor), after they allowed it.
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "react-toastify";
import { createPeer, plainSdp, setRemote, addRemoteCandidate, TO_SHARER, TO_VIEWER } from "@/services/screenShare";

export default function useColleagueViewer(socket, iceRef) {
  const [viewing, setViewing] = useState(null); // { socketId, username }
  const [stream, setStream] = useState(null);
  const [status, setStatus] = useState("connecting");
  const [invite, setInvite] = useState(null); // { socketId, username }

  const pcRef = useRef(null);
  const viewingRef = useRef(null);

  const stopViewing = useCallback(
    (notifyServer = true) => {
      const id = viewingRef.current;
      pcRef.current?.close();
      pcRef.current = null;
      if (id && notifyServer) socket?.emit("view:leave", { socketId: id });
      viewingRef.current = null;
      setViewing(null);
      setStream(null);
    },
    [socket]
  );

  const startViewing = useCallback(
    (socketId, username) => {
      if (!socket || viewingRef.current === socketId) return;
      if (viewingRef.current) stopViewing(true);
      viewingRef.current = socketId;
      setViewing({ socketId, username });
      setStatus("connecting");
      setStream(null);
      setInvite(null);
      socket.emit("view:join", { socketId, quality: "full" });
    },
    [socket, stopViewing]
  );

  useEffect(() => {
    if (!socket) return undefined;

    const onSignal = async ({ from, data }) => {
      if (data?.dir !== TO_VIEWER || from !== viewingRef.current) return;
      try {
        if (data.sdp?.type === "offer") {
          pcRef.current?.close();
          const pc = createPeer({ iceServers: iceRef.current, peerId: from, socket, dir: TO_SHARER });
          pcRef.current = pc;
          pc.ontrack = (e) => setStream(e.streams[0] || new MediaStream([e.track]));
          pc.onconnectionstatechange = () => {
            if (pc.connectionState === "connected") setStatus("live");
            if (pc.connectionState === "failed") setStatus("failed");
          };
          await setRemote(pc, data.sdp);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit("signal", { to: from, data: { dir: TO_SHARER, sdp: plainSdp(pc.localDescription) } });
        } else if (data.candidate && pcRef.current) {
          await addRemoteCandidate(pcRef.current, data.candidate);
        }
      } catch (err) {
        console.error("useColleagueViewer: signal error", err);
        setStatus("failed");
      }
    };

    const onGranted = ({ socketId, username }) => {
      toast.success(`${username} allowed you to view their screen`);
      startViewing(socketId, username);
    };
    const onInvited = ({ socketId, username }) => setInvite({ socketId, username });
    const onEnded = ({ socketId, reason }) => {
      if (socketId !== viewingRef.current) return;
      toast.info(reason === "removed" ? "You were removed from this screen" : "Your colleague stopped sharing");
      stopViewing(false);
    };
    const onError = ({ message, socketId }) => {
      if (socketId && socketId === viewingRef.current) {
        stopViewing(false);
        toast.error(message);
      }
    };
    const onDisconnect = () => stopViewing(false);

    socket.on("signal", onSignal);
    socket.on("share:granted", onGranted);
    socket.on("share:invited", onInvited);
    socket.on("share:ended", onEnded);
    socket.on("screen:error", onError);
    socket.on("disconnect", onDisconnect);
    return () => {
      socket.off("signal", onSignal);
      socket.off("share:granted", onGranted);
      socket.off("share:invited", onInvited);
      socket.off("share:ended", onEnded);
      socket.off("screen:error", onError);
      socket.off("disconnect", onDisconnect);
      stopViewing(true);
    };
  }, [socket, iceRef, startViewing, stopViewing]);

  return { viewing, stream, status, invite, setInvite, startViewing, stopViewing };
}
