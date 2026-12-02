import React, { useEffect, useRef } from "react";

// <video> for a live MediaStream (muted, so browsers allow autoplay).
export default function VideoView({ stream, className }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream || null;
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted className={className} />;
}
