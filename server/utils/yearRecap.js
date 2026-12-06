// Year recap: one staff member's year, shown as a slideshow the first time they
// sign in after 31 December (client: components/recap/YearRecap.jsx).
//
// A finished year is worked out once and frozen in staff_year_recaps. The
// current year can be worked out live for the admin's preview (never saved).
// Only the person's own figures: no rankings and no comparing staff with each
// other. A supervisor also gets their centre's totals.
//
// service_entries / payments created_at are naive IST timestamps;
// wallet_transactions.created_at is timestamptz.

import pool from '../db.js';
import { currentYearIST, istParts, yearBounds } from './dates.js';
import { BADGE_BY_KEY, computePeriod } from './staffBadges.js';
import { getSetting, setSetting } from './orgSettings.js';
import { STAFF_ROLES_SQL } from './roles.js';

const ENTRY_OK = `se.status IN ('completed', 'pending')`;
const CUSTOMER_KEY = `COALESCE(NULLIF(TRIM(se.phone), ''), LOWER(TRIM(se.customer_name)))`;
const num = (v) => (v == null ? 0 : Number(v) || 0);

// A table the local / older database doesn't have yet counts as nothing.
const MISSING = new Set(['42P01', '42703']);
const optional = async (sql, params) => {
  try {
    return (await pool.query(sql, params)).rows;
  } catch (err) {
    if (MISSING.has(err.code)) return [];
    throw err;
  }
};

/** Payments for these entries' staff, split cash / online. */
const collectedSql = (staffFilter) => `
  SELECT COALESCE(SUM(t.amount), 0) AS total,
         COALESCE(SUM(t.amount) FILTER (WHERE w.wallet_type = 'cash'), 0) AS cash
    FROM (
      SELECT DISTINCT ON (COALESCE(NULLIF(wt.correction_group_id::text, ''), wt.id::text))
             wt.amount, wt.is_reversal, wt.wallet_id
        FROM wallet_transactions wt
       WHERE ${staffFilter}
         AND wt.category = 'Service Payment' AND wt.type = 'credit' AND wt.reference_type = 'payment'
         AND wt.created_at >= ($2::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND wt.created_at <  ($3::timestamp AT TIME ZONE 'Asia/Kolkata')
       ORDER BY COALESCE(NULLIF(wt.correction_group_id::text, ''), wt.id::text), wt.created_at DESC, wt.is_reversal ASC
    ) t
    LEFT JOIN wallets w ON w.id = t.wallet_id
   WHERE t.is_reversal IS NOT TRUE`;

export const centreTotals = async (centreId, start, end) => {
  const P = [centreId, start, end];
  const [entries, collected, team, reviews, centre] = await Promise.all([
    pool.query(`
      SELECT COUNT(*) AS services, COUNT(DISTINCT ${CUSTOMER_KEY}) AS customers
        FROM service_entries se JOIN staff s ON s.id = se.staff_id
       WHERE s.centre_id = $1 AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < $3::date`, P),
    pool.query(collectedSql(`wt.staff_id IN (SELECT id FROM staff WHERE centre_id = $1)`), P),
    pool.query(`
      SELECT COUNT(DISTINCT s.id) AS team
        FROM staff s
       WHERE s.centre_id = $1 AND s.role IN ${STAFF_ROLES_SQL}
         AND (EXISTS (SELECT 1 FROM service_entries se WHERE se.staff_id = s.id
                       AND se.created_at >= $2::date AND se.created_at < $3::date)
           OR EXISTS (SELECT 1 FROM attendance a WHERE a.staff_id = s.id
                       AND a.date >= $2::date AND a.date < $3::date))`, P),
    optional(`
      SELECT COUNT(*) AS reviews, AVG(COALESCE(service_rating, staff_rating)) AS avg
        FROM service_reviews
       WHERE centre_id = $1 AND is_submitted = TRUE
         AND created_at >= $2::date AND created_at < $3::date`, P),
    pool.query(`SELECT name FROM centres WHERE id = $1`, [centreId]),
  ]);
  const e = entries.rows[0] || {};
  const c = collected.rows[0] || {};
  const r = reviews[0] || {};
  return {
    name: centre.rows[0]?.name || null,
    services: num(e.services),
    customers: num(e.customers),
    collected: Math.round(num(c.total)),
    team: num(team.rows[0]?.team),
    reviews: num(r.reviews),
    rating: r.avg == null ? null : Math.round(Number(r.avg) * 10) / 10,
  };
};

/** Work out one staff member's year. Returns null when they did nothing that year. */
export const computeRecap = async (staffId, year) => {
  const { start, end } = yearBounds(year);
  const P = [staffId, start, end];

  const staffRow = (await pool.query(
    `SELECT s.id, s.name, s.role, s.centre_id, c.name AS centre_name
       FROM staff s LEFT JOIN centres c ON c.id = s.centre_id WHERE s.id = $1`, [staffId])).rows[0];
  if (!staffRow) return null;

  const [totals, months, top, returning, collected, attendance, fullWeeks, badges, reviews, quote, tasks,
    first, milestones, days, variety, varietyEnds, hours, reminders] = await Promise.all([
    pool.query(`
      SELECT COUNT(*) AS services,
             COUNT(DISTINCT ${CUSTOMER_KEY}) AS customers,
             COUNT(DISTINCT se.created_at::date) AS active_days
        FROM service_entries se
       WHERE se.staff_id = $1 AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < $3::date`, P),
    pool.query(`
      SELECT EXTRACT(MONTH FROM se.created_at)::int AS m, COUNT(*) AS n
        FROM service_entries se
       WHERE se.staff_id = $1 AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < $3::date
       GROUP BY 1`, P),
    pool.query(`
      SELECT COALESCE(s.name, 'Other services') AS name, COUNT(*) AS n
        FROM service_entries se LEFT JOIN services s ON s.id = se.category_id
       WHERE se.staff_id = $1 AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < $3::date
       GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 3`, P),
    // customers who came to them on two or more different days this year
    pool.query(`
      SELECT COUNT(*) AS n FROM (
        SELECT ${CUSTOMER_KEY} AS k
          FROM service_entries se
         WHERE se.staff_id = $1 AND ${ENTRY_OK}
           AND se.created_at >= $2::date AND se.created_at < $3::date
         GROUP BY 1 HAVING COUNT(DISTINCT se.created_at::date) >= 2) x`, P),
    pool.query(collectedSql('wt.staff_id = $1'), P),
    pool.query(`
      SELECT COUNT(DISTINCT date) FILTER (WHERE LOWER(COALESCE(status, 'present')) <> 'absent') AS present_days,
             COUNT(DISTINCT date) FILTER (WHERE LOWER(COALESCE(status, 'present')) <> 'absent'
                                         AND (late = TRUE OR LOWER(status) = 'late' OR COALESCE(late_minutes, 0) > 0)) AS late_days
        FROM attendance
       WHERE staff_id = $1 AND date >= $2::date AND date < $3::date`, P),
    // weeks with all six working days (Mon–Sat) present
    pool.query(`
      SELECT COUNT(*) AS n FROM (
        SELECT date_trunc('week', date) AS w
          FROM attendance
         WHERE staff_id = $1 AND date >= $2::date AND date < $3::date
           AND EXTRACT(ISODOW FROM date) <> 7 AND LOWER(COALESCE(status, 'present')) <> 'absent'
         GROUP BY 1 HAVING COUNT(DISTINCT date) >= 6) x`, P),
    optional(`
      SELECT badge_key, kind, COUNT(*) AS n
        FROM staff_badge_awards
       WHERE staff_id = $1 AND period_start >= $2::date AND period_start < $3::date
       GROUP BY 1, 2 ORDER BY 3 DESC, 1`, P),
    optional(`
      SELECT COUNT(*) AS n, AVG(staff_rating) AS avg, COUNT(*) FILTER (WHERE staff_rating >= 4) AS good
        FROM service_reviews
       WHERE staff_id = $1 AND is_submitted = TRUE AND staff_rating IS NOT NULL
         AND created_at >= $2::date AND created_at < $3::date`, P),
    // one kind thing a customer wrote (5 stars, not too short or long)
    optional(`
      SELECT review_text, EXTRACT(MONTH FROM COALESCE(submitted_at, created_at))::int AS m
        FROM service_reviews
       WHERE staff_id = $1 AND is_submitted = TRUE AND staff_rating = 5
         AND LENGTH(TRIM(COALESCE(review_text, ''))) BETWEEN 25 AND 220
         AND created_at >= $2::date AND created_at < $3::date
       ORDER BY LENGTH(review_text) DESC, created_at DESC LIMIT 1`, P),
    optional(`
      SELECT COUNT(*) AS n FROM tasks
       WHERE assigned_to = $1 AND status = 'completed'
         AND COALESCE(closed_at, completed_at, updated_at) >= $2::date
         AND COALESCE(closed_at, completed_at, updated_at) < $3::date`, P),
    // where the year began: their first service
    pool.query(`
      SELECT se.created_at::date::text AS d, COALESCE(s.name, 'service') AS name
        FROM service_entries se LEFT JOIN services s ON s.id = se.category_id
       WHERE se.staff_id = $1 AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < $3::date
       ORDER BY se.created_at, se.id LIMIT 1`, P),
    // the 100th, 500th, 1,000th… service of the year
    pool.query(`
      SELECT n, d, name FROM (
        SELECT ROW_NUMBER() OVER (ORDER BY se.created_at, se.id) AS n,
               se.created_at::date::text AS d, COALESCE(s.name, 'service') AS name
          FROM service_entries se LEFT JOIN services s ON s.id = se.category_id
         WHERE se.staff_id = $1 AND ${ENTRY_OK}
           AND se.created_at >= $2::date AND se.created_at < $3::date) x
       WHERE n IN (100, 500, 1000, 2000, 3000, 5000) ORDER BY n`, P),
    // every day they worked, with how many services (biggest day, weekday, streak)
    pool.query(`
      SELECT se.created_at::date::text AS d, EXTRACT(ISODOW FROM se.created_at)::int AS dow, COUNT(*) AS n
        FROM service_entries se
       WHERE se.staff_id = $1 AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < $3::date
       GROUP BY 1, 2 ORDER BY 1`, P),
    pool.query(`
      SELECT COUNT(DISTINCT se.category_id) AS services,
             COUNT(DISTINCT (se.category_id, se.subcategory_id)) AS kinds
        FROM service_entries se
       WHERE se.staff_id = $1 AND ${ENTRY_OK} AND se.category_id IS NOT NULL
         AND se.created_at >= $2::date AND se.created_at < $3::date`, P),
    // their most-done and least-done service, for "from X to Y"
    pool.query(`
      SELECT s.name, COUNT(*) AS n
        FROM service_entries se JOIN services s ON s.id = se.category_id
       WHERE se.staff_id = $1 AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < $3::date
       GROUP BY 1 ORDER BY 2 DESC, 1`, P),
    pool.query(`
      SELECT EXTRACT(HOUR FROM se.created_at)::int AS h, COUNT(*) AS n
        FROM service_entries se
       WHERE se.staff_id = $1 AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < $3::date
       GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 1`, P),
    // customers who'll be reminded before a document expires, because they saved the date
    pool.query(`
      SELECT COUNT(DISTINCT ${CUSTOMER_KEY}) AS n
        FROM service_entries se
       WHERE se.staff_id = $1 AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < $3::date
         AND se.expiry_date >= $3::date AND se.is_expiry_dismissed IS NOT TRUE`, P),
  ]);

  const t = totals.rows[0] || {};
  const services = num(t.services);
  const presentDays = num(attendance.rows[0]?.present_days);
  if (!services && !presentDays) return null;

  const monthCounts = Array(12).fill(0);
  months.rows.forEach((r) => { monthCounts[r.m - 1] = num(r.n); });
  const bestIdx = monthCounts.reduce((b, v, i) => (v > monthCounts[b] ? i : b), 0);
  const lateDays = num(attendance.rows[0]?.late_days);
  const activeDays = num(t.active_days);
  const c = collected.rows[0] || {};
  const total = Math.round(num(c.total));
  const cash = Math.round(num(c.cash));
  const r = reviews[0] || {};

  const badgeList = badges
    .map((b) => ({ key: b.badge_key, name: BADGE_BY_KEY.get(b.badge_key)?.name || b.badge_key, kind: b.kind, count: num(b.n) }))
    .sort((a, b) => (a.kind === b.kind ? b.count - a.count : a.kind === 'crown' ? -1 : 1));

  // Days with work: the biggest one, the favourite weekday, and the longest run of
  // working days in a row (a Sunday off doesn't break it).
  const dayRows = days.rows.map((d) => ({ d: d.d, dow: num(d.dow), n: num(d.n) }));
  const biggest = dayRows.reduce((b, d) => (!b || d.n > b.n ? d : b), null);
  const byDow = Array(8).fill(0);
  dayRows.forEach((d) => { byDow[d.dow] += d.n; });
  const favDow = byDow.reduce((b, v, i) => (v > byDow[b] ? i : b), 1);
  let streak = 0;
  let run = 0;
  let prev = null;
  for (const d of dayRows) {
    const cur = new Date(`${d.d}T00:00:00Z`);
    let gap = prev ? Math.round((cur - prev) / 86400000) : null;
    if (gap === 2 && new Date(prev.getTime() + 86400000).getUTCDay() === 0) gap = 1; // skipped a Sunday
    run = gap === 1 ? run + 1 : 1;
    streak = Math.max(streak, run);
    prev = cur;
  }
  const ends = varietyEnds.rows;
  const v = variety.rows[0] || {};

  const data = {
    year,
    name: String(staffRow.name || '').trim(),
    role: staffRow.role,
    centre_name: staffRow.centre_name || null,
    services,
    active_days: activeDays,
    per_day: activeDays ? Math.round((services / activeDays) * 10) / 10 : 0,
    months: monthCounts,
    best_month: services ? { month: bestIdx + 1, services: monthCounts[bestIdx] } : null,
    top_services: top.rows.map((x) => ({ name: String(x.name).trim(), count: num(x.n) })),
    customers: num(t.customers),
    returning: num(returning.rows[0]?.n),
    collected: { total, cash, online: Math.max(0, total - cash) },
    attendance: {
      present_days: presentDays,
      on_time_pct: presentDays ? Math.round(((presentDays - lateDays) / presentDays) * 100) : null,
      full_weeks: num(fullWeeks.rows[0]?.n),
    },
    badges: {
      total: badgeList.reduce((s, b) => s + b.count, 0),
      crowns: badgeList.filter((b) => b.kind === 'crown').reduce((s, b) => s + b.count, 0),
      list: badgeList.slice(0, 8),
    },
    reviews: {
      count: num(r.n),
      good: num(r.good),
      rating: r.avg == null ? null : Math.round(Number(r.avg) * 10) / 10,
      quote: quote[0] ? { text: String(quote[0].review_text).trim(), month: quote[0].m } : null,
    },
    tasks_done: num(tasks[0]?.n),
    first: first.rows[0] ? { date: first.rows[0].d, service: String(first.rows[0].name).trim() } : null,
    milestones: milestones.rows.map((m) => ({ n: num(m.n), date: m.d, service: String(m.name).trim() })),
    biggest_day: biggest && biggest.n >= 2 ? { date: biggest.d, services: biggest.n } : null,
    variety: {
      services: num(v.services),
      kinds: num(v.kinds),
      from: ends[0] ? String(ends[0].name).trim() : null,
      to: ends.length > 1 ? String(ends[ends.length - 1].name).trim() : null,
    },
    rhythm: {
      weekday: services ? favDow : null, // ISO: 1 = Monday
      weekday_services: services ? byDow[favDow] : 0,
      hour: hours.rows[0] ? num(hours.rows[0].h) : null,
      streak,
    },
    reminders: num(reminders.rows[0]?.n),
    centre: null,
  };
  if (String(staffRow.role).toLowerCase() === 'supervisor' && staffRow.centre_id) {
    data.centre = await centreTotals(staffRow.centre_id, start, end);
  }
  return { centreId: staffRow.centre_id || null, data };
};

/** A finished year's recap, worked out and frozen the first time it's asked for.
 *  Returns { data, seen_at } or null (nothing that year). */
/* Testing only (staging): RECAP_TEST_DATE=2027-01-01 in the server's .env makes the recap
   act as if today were that date. Recaps saved meanwhile are marked as tests and thrown
   away once the setting is removed, so the real January works them out again. */
const testDate = () => {
  const v = String(process.env.RECAP_TEST_DATE || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
};
export const recapTestMode = () => Boolean(testDate());
export const recapYearNow = () => (testDate() ? Number(testDate().slice(0, 4)) : currentYearIST());
/** A saved recap left from testing, now that testing is over. */
export const isStaleTest = (data) => Boolean(data?.test) && !recapTestMode();

export const getFrozenRecap = async (staffId, year) => {
  if (year >= recapYearNow()) return null;
  const read = async () => (await pool.query(
    `SELECT data, seen_at FROM staff_year_recaps WHERE staff_id = $1 AND year = $2`, [staffId, year])).rows[0];
  let saved = await read();
  if (saved && isStaleTest(saved.data)) {
    await pool.query(`DELETE FROM staff_year_recaps WHERE staff_id = $1 AND year = $2`, [staffId, year]);
    saved = null;
  }
  if (saved) return saved.data?.empty ? null : saved;
  // December's badges are normally given at 12:40 am on 1 January. Someone signing in
  // before that would freeze a recap without them, so give them now (safe to repeat).
  await computePeriod('month', `${year}-12-01`)
    .catch((err) => console.error('year recap: December badges:', err.message));
  const result = await computeRecap(staffId, year);
  await pool.query(
    `INSERT INTO staff_year_recaps (staff_id, year, centre_id, data) VALUES ($1, $2, $3, $4)
     ON CONFLICT (staff_id, year) DO NOTHING`,
    [staffId, year, result?.centreId ?? null,
      JSON.stringify({ ...(result ? result.data : { empty: true }), ...(recapTestMode() ? { test: true } : {}) })]);
  const row = await read();
  return row && !row.data?.empty ? row : null;
};

/** The recap pops up from 1 January to the end of February, until seen. */
export const recapWindowOpen = () => (testDate() ? Number(testDate().slice(5, 7)) : istParts().month) <= 2;

/* ---------------- the centre's thank-you message ---------------- */

export const DEFAULT_MESSAGE = {
  text: 'Every service you did this year was someone’s certificate, card, payment or application sorted out. Thank you for your patience, your care and the long days. You make this centre a place people trust.',
  signature: 'Your Centre',
};

const clean = (m) => ({
  text: String(m?.text || '').trim().slice(0, 1200),
  signature: String(m?.signature || '').trim().slice(0, 80),
});

/** { default: {text, signature}, centres: { [id]: {text, signature} } } */
const loadMessages = async () => {
  const v = await getSetting('year_recap_message');
  return v && typeof v === 'object' ? { default: v.default || null, centres: v.centres || {} } : { default: null, centres: {} };
};

/** The message staff at this centre see: the centre's own, else the organization's, else the built-in one. */
export const messageFor = async (centreId) => {
  const all = await loadMessages();
  const own = centreId ? all.centres[String(centreId)] : null;
  if (own?.text) return { ...clean(own), source: 'centre' };
  if (all.default?.text) return { ...clean(all.default), source: 'organization' };
  return { ...DEFAULT_MESSAGE, source: 'built-in' };
};

/** centreId = null saves the organization-wide message (superadmin). */
export const saveMessage = async (centreId, message, staffId) => {
  const all = await loadMessages();
  const m = clean(message);
  if (centreId) {
    if (m.text) all.centres[String(centreId)] = m; else delete all.centres[String(centreId)];
  } else {
    all.default = m.text ? m : null;
  }
  await setSetting('year_recap_message', all, staffId);
  return messageFor(centreId);
};
