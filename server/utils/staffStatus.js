// Staff employment status (staff.status): "Active", "On Leave" or "Terminated".
//
// Only Active staff may sign in or use the app. On Leave and Terminated staff
// are kept (they may come back, and their past work stays on record), but they
// can't sign in, an open session stops working on its next request, and they
// drop out of pickers, directories and notification lists.
//
// A missing status counts as Active (rows created before the column was used).

import pool from "../db.js";
import { currentTenant } from "../tenancy/context.js";

/** SQL condition: the staff row is Active. `alias` is the table alias, e.g. "s". */
export const activeStaffSql = (alias = "") =>
  `LOWER(COALESCE(${alias ? `${alias}.` : ""}status::text, 'active')) = 'active'`;

export const isActiveStatus = (status) => !status || String(status).trim().toLowerCase() === "active";

/** What a blocked person is told, at sign-in or when their session is cut off. */
export const inactiveMessage = (status) =>
  String(status).trim().toLowerCase() === "on leave"
    ? "Your account is paused while you are on leave. Ask your admin to reactivate it when you're back."
    : "Your account is no longer active. Contact your admin if you think this is a mistake.";

export const STAFF_INACTIVE_CODE = "STAFF_INACTIVE";

// Every staff API request checks the caller's status. Cache it briefly so a
// busy page doesn't hit the database on each call; changing a status clears
// that person's entry at once (forgetStaffStatus).
const TTL_MS = 30_000;
const cache = new Map(); // "<org>|<id>" -> { status, exists, at }

const cacheKey = (id) => `${currentTenant()?.slug || "_"}|${id}`;

export function forgetStaffStatus(id) {
  cache.delete(cacheKey(id));
}

/** { exists, status } for a staff id, from the cache when fresh. */
export async function staffStatusOf(id) {
  const key = cacheKey(id);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit;
  const { rows } = await pool.query("SELECT status FROM staff WHERE id = $1", [id]);
  const entry = { exists: rows.length > 0, status: rows[0]?.status ?? null, at: Date.now() };
  cache.set(key, entry);
  if (cache.size > 5000) cache.clear();
  return entry;
}
