// /logout: signs the user out of this browser (staff or customer) and opens
// the login page of their own organization (/login, or /portal/<slug>/login
// for another business). Remembered username and organization are kept.

import { useEffect, useRef } from "react";
import { Navigate } from "react-router-dom";
import { disconnectSocket } from "@/services/socket";
import { closeScreenSocket } from "@/services/screenShare";
import { loginPath } from "@/tenancy/org";
import { pushSignOut } from "@/utils/pushClient";

const SESSION_KEYS = [
  "token", "id", "role", "username", "name", "centre_id", "centre_name", "photo", "previous_sign_in",
  "customer_token", "customer_id", "customer_name",
  "customer_centre_id", "customer_centre_name", "customer_portal_mode",
];

export default function Logout() {
  // This browser must stop getting the person's notifications in its notification bar.
  // Needs the token that is about to be thrown away; runs once, in the background.
  const started = useRef(false);
  if (!started.current) {
    started.current = true;
    let token = null;
    try { token = localStorage.getItem("token"); } catch { /* storage blocked */ }
    pushSignOut(token);
  }

  // Clear before rendering the redirect, so the login page never sees a stale session.
  try {
    for (const key of SESSION_KEYS) localStorage.removeItem(key);
  } catch {
    /* storage blocked: nothing stored */
  }

  useEffect(() => {
    try {
      disconnectSocket();
      closeScreenSocket();
    } catch {
      /* not connected */
    }
  }, []);

  return <Navigate to={loginPath()} replace />;
}
