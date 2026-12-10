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

/* Does this reading already pass the centre's rule (the same test the server makes)?
   rule: { lat, lng, radius_m, max_accuracy_m } from GET /attendance-location. */
export const passesRule = (reading, rule) => {
  if (!reading || !rule || !Number.isFinite(Number(rule.lat)) || !Number.isFinite(Number(rule.lng))) return false;
  const maxAccuracy = Number(rule.max_accuracy_m) || 20;
  const radius = Number(rule.radius_m) || 10;
  return reading.accuracy <= maxAccuracy && distanceMetres(reading.lat, reading.lng, Number(rule.lat), Number(rule.lng)) <= radius;
};

/* ---- Warm GPS ----
   A screen with a punch button starts the GPS when it opens (warmLocation), so that by
   the time the person taps, the phone already knows where it is and the punch goes
   through at once. The watch stops when the screen closes or the phone is put away. */
const FRESH_MS = 30000; // a warm reading older than this is not used for a punch
let warm = null; // { watchId, users, best }

const keepBest = (reading) => {
  if (!warm) return;
  const old = warm.best;
  const oldStale = !old || Date.now() - old.taken_at > 10000;
  if (oldStale || reading.accuracy <= old.accuracy) warm.best = reading;
};

const toReading = (pos) => ({
  lat: pos.coords.latitude,
  lng: pos.coords.longitude,
  accuracy: pos.coords.accuracy,
  taken_at: Date.now(), // when it reached us; some phones stamp a cached fix with an old time
});

/** Start the GPS for a screen with a punch button. Returns the function that stops it. */
export const warmLocation = () => {
  if (!("geolocation" in navigator) || !window.isSecureContext) return () => {};
  if (!warm) {
    warm = { users: 0, best: null, watchId: null };
    warm.watchId = navigator.geolocation.watchPosition(
      (pos) => keepBest(toReading(pos)),
      () => {}, // the punch itself reports problems
      { enableHighAccuracy: true, maximumAge: 10000 }
    );
  }
  warm.users += 1;
  let stopped = false;
  return () => {
    if (stopped || !warm) return;
    stopped = true;
    warm.users -= 1;
    if (warm.users <= 0) {
      navigator.geolocation.clearWatch(warm.watchId);
      warm = null;
    }
  };
};

/** The warm reading, if it is recent enough for a punch. */
export const warmReading = () => (warm?.best && Date.now() - warm.best.taken_at <= FRESH_MS ? warm.best : null);

/* Watches the position for up to maxWaitMs and resolves with the most accurate
   reading: sooner if one is already within goodEnoughM, or passes enough(reading)
   (the punch passes `passesRule`: once the phone is plainly inside the centre, a
   sharper reading changes nothing). GPS starts vague and sharpens over a few
   seconds, so the first reading is rarely the one to use. A warm reading (see
   warmLocation) counts as the first one. onProgress gets each better reading.
   Rejects with an Error whose message can be shown as is. */
export const getBestPosition = ({ maxWaitMs = 20000, goodEnoughM = 8, enough, onProgress } = {}) =>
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
    let watchId = null;
    let timer = null;

    const finish = () => {
      if (done) return;
      done = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      clearTimeout(timer);
      if (best) resolve(best);
      else reject(new Error(PROBLEMS[lastError?.code] || PROBLEMS[3]));
    };

    const take = (reading) => {
      keepBest(reading);
      if (!best || reading.accuracy <= best.accuracy) {
        best = reading;
        onProgress?.(reading);
      }
      if (reading.accuracy <= goodEnoughM || enough?.(reading)) finish();
    };

    const already = warmReading();
    if (already) {
      take(already);
      if (done) return; // the phone already knew: no wait at all
    }

    watchId = navigator.geolocation.watchPosition(
      (pos) => take(toReading(pos)),
      (err) => {
        lastError = err;
        if (err.code === 1) finish(); // permission denied: waiting will not help
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: maxWaitMs }
    );
    timer = setTimeout(finish, maxWaitMs);
  });

/* ---- Was location allowed here before? ----
   Warming the GPS must never be what makes the phone ask for permission. The Android
   app's screen cannot always say whether it is allowed, so a punch that used the
   location also leaves a note on this phone. */
const ALLOWED_KEY = "sahayi_location_ok";
export const markLocationAllowed = () => {
  try { localStorage.setItem(ALLOWED_KEY, "1"); } catch { /* private mode */ }
};
export const locationAllowedBefore = async () => {
  try {
    const state = (await navigator.permissions?.query({ name: "geolocation" }))?.state;
    if (state === "granted") return true;
    // "denied" or "prompt" is not trusted: the Android app's screen can say so even when
    // the app allows location. A phone that really blocks it is never asked again anyway.
  } catch { /* not supported here */ }
  try { return localStorage.getItem(ALLOWED_KEY) === "1"; } catch { return false; }
};
