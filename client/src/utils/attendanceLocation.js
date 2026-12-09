/* GPS attendance, browser side: get the phone's position for a punch.
   The server decides whether the punch is allowed (server/utils/attendanceLocation.js);
   the distance worked out here is only to tell the person where they stand. */

const toRad = (deg) => (deg * Math.PI) / 180;

export const distanceMetres = (lat1, lng1, lat2, lng2) => {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
};

const PROBLEMS = {
  1: "Location access is blocked. Allow location for this site in your phone's settings, then try again.",
  2: "Your phone could not find its location. Turn on Location (GPS) and try again.",
  3: "Finding your location took too long. Move near a door or window and try again.",
};

/* Watches the position for up to maxWaitMs and resolves with the most accurate
   reading: sooner if one is already within goodEnoughM. GPS starts vague and
   sharpens over a few seconds, so the first reading is rarely the one to use.
   onProgress gets each better reading. Rejects with an Error whose message can
   be shown as is. */
export const getBestPosition = ({ maxWaitMs = 20000, goodEnoughM = 8, onProgress } = {}) =>
  new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("This browser cannot share its location. Use your phone."));
      return;
    }
    if (!window.isSecureContext) {
      reject(new Error("Location only works on a secure (https) page."));
      return;
    }

    let best = null;
    let lastError = null;
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      navigator.geolocation.clearWatch(watchId);
      clearTimeout(timer);
      if (best) resolve(best);
      else reject(new Error(PROBLEMS[lastError?.code] || PROBLEMS[3]));
    };

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const reading = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          taken_at: pos.timestamp || Date.now(),
        };
        if (!best || reading.accuracy <= best.accuracy) {
          best = reading;
          onProgress?.(reading);
        }
        if (reading.accuracy <= goodEnoughM) finish();
      },
      (err) => {
        lastError = err;
        if (err.code === 1) finish(); // permission denied: waiting will not help
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: maxWaitMs }
    );
    const timer = setTimeout(finish, maxWaitMs);
  });
