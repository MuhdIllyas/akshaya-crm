import React, { useState } from "react";
import { getAvatarUrl } from "@/components/chat/chatUtils";

/* The signed-in person's own photo (saved at sign-in), or their initials when there
   is no photo or it fails to load. */
const initials = (name) =>
  String(name || "").trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() || "").join("") || "?";

const MyAvatar = ({ name, className = "h-12 w-12 text-base" }) => {
  const [failed, setFailed] = useState(false);
  const raw = localStorage.getItem("photo");
  const photo = raw && raw !== "null" && raw !== "undefined" ? (raw.startsWith("data:image") ? raw : getAvatarUrl(raw)) : "";
  return (
    <span className={`grid shrink-0 place-items-center overflow-hidden rounded-full bg-navy-700 font-bold text-white ${className}`} aria-hidden="true">
      {photo && !failed ? <img src={photo} alt="" className="h-full w-full object-cover" onError={() => setFailed(true)} /> : initials(name)}
    </span>
  );
};

export default MyAvatar;
