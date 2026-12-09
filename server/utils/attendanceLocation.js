/* GPS attendance: is this punch being made from inside the centre?
   The phone sends its position; the distance is worked out here, on the server,
   so a changed app or page cannot simply claim "I am inside". */

// A reading worse than this (± metres) is too vague to trust against a small radius.
export const MAX_ACCURACY_M = 20;
// A position older than this was not taken for this punch.
export const MAX_AGE_MS = 2 * 60 * 1000;
export const MIN_RADIUS_M = 5;
export const MAX_RADIUS_M = 200;

const toRad = (deg) => (deg * Math.PI) / 180;

// Great-circle distance in metres.
export const distanceMetres = (lat1, lng1, lat2, lng2) => {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
};

export const validCoords = (lat, lng) =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

// Number(null) and Number('') are 0, which would pass as a real reading.
const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

/* centre: a centres row; its latitude/longitude is the spot (saved as text or number). location: { lat, lng, accuracy, taken_at } from the phone.
   Returns { ok: true, distance, accuracy } (both null when the centre has no rule)
   or { ok: false, code, error }. */
export const checkPunchLocation = (centre, location, now = Date.now()) => {
  const required =
    centre?.attendance_gps_required &&
    validCoords(num(centre.latitude), num(centre.longitude));
  if (!required) return { ok: true, distance: null, accuracy: null };

  const lat = num(location?.lat);
  const lng = num(location?.lng);
  const accuracy = num(location?.accuracy);
  if (!location || !validCoords(lat, lng) || !Number.isFinite(accuracy) || accuracy < 0) {
    return {
      ok: false,
      code: 'LOCATION_REQUIRED',
      error: 'This centre needs your location to mark attendance. Use your phone and allow location access.',
    };
  }

  const takenAt = num(location.taken_at);
  if (Number.isFinite(takenAt) && Math.abs(now - takenAt) > MAX_AGE_MS) {
    return { ok: false, code: 'LOCATION_STALE', error: 'That location is too old. Please try again.' };
  }

  if (accuracy > MAX_ACCURACY_M) {
    return {
      ok: false,
      code: 'LOCATION_INACCURATE',
      error: `Your phone's location is only accurate to ±${Math.round(accuracy)} m. Move near a door or window, wait a few seconds and try again.`,
    };
  }

  const radius = Number(centre.attendance_radius_m) || 10;
  const distance = distanceMetres(lat, lng, num(centre.latitude), num(centre.longitude));
  if (distance > radius) {
    return {
      ok: false,
      code: 'OUTSIDE_CENTRE',
      distance,
      error: `You are about ${Math.round(distance)} m from the centre. Attendance can only be marked within ${radius} m.`,
    };
  }
  return { ok: true, distance, accuracy };
};
