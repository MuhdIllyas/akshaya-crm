// The day the portal agents started working here (org_settings "agents_start_date"). Applications
// entered before it are left alone: no checks, no tasks, no passport emails, not in any summary.
// Staff keep those up to date by hand. Without a date nothing is followed.

import { getSetting, setSetting } from "./orgSettings.js";

const KEY = "agents_start_date";

export const AGENTS_START_SQL = `(SELECT (value #>> '{}')::date FROM org_settings WHERE key = '${KEY}')`;
/** SQL: was this service entry made on or after the start date? (created_at is Indian time) */
export const followedSql = (entry = "se") => `COALESCE(${entry}.created_at >= ${AGENTS_START_SQL}, FALSE)`;

/** "YYYY-MM-DD" or null. */
export const getAgentsStart = async () => (await getSetting(KEY)) || null;
export const setAgentsStart = (date, staffId) => setSetting(KEY, date, staffId);

export const NOT_FOLLOWED = "This application was entered before the agents started, so its status is updated by hand";

/** The portal an entry's application is checked on: its type's own ('none' = not checked), else the service's. Aliases: s, se. */
export const PORTAL_SQL = `NULLIF(COALESCE((SELECT t.portal FROM subcategories t WHERE t.id = se.subcategory_id), s.portal), 'none')`;
