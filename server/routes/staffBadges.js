// Weekly / monthly staff reports and badges — see utils/staffBadges.js.
//
//   GET /api/staffbadges/catalogue          every badge (name, kind, rule)
//   GET /api/staffbadges/report             one person's report for a finished week / month
//   GET /api/staffbadges/names              latest crowns per staff, for badges beside names
//   GET /api/staffbadges/staff/:id          one person's latest week's and month's badges (staff card)
//   GET /api/staffbadges/collection         how often one person earned each badge

import express from 'express';
import jwt from 'jsonwebtoken';
import pool from '../db.js';
import { scheduleForEachOrg } from '../tenancy/jobs.js';
import { isYMD, addDays } from '../utils/dates.js';
import {
  BADGES, BADGE_BY_KEY, PERIOD_TYPES, computePeriod, ensureRecentPeriods, lastCompletedStart,
  periodStartOf, periodEnd, shiftPeriod, isCompleted,
} from '../utils/staffBadges.js';

const router = express.Router();

router.use((req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access token required' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(403).json({ error: 'Invalid or expired token' });
  }
});

const role = (req) => String(req.user?.role || '').toLowerCase();

/** Whose report may be read: your own; an admin or supervisor their centre's staff; a superadmin anyone. */
const resolveStaff = async (req) => {
  const me = Number(req.user.id);
  const wanted = req.query.staffId ? Number(req.query.staffId) : me;
  if (!Number.isInteger(wanted) || wanted <= 0) return { error: [400, 'Bad staffId'] };
  if (wanted === me || role(req) === 'superadmin') return { staffId: wanted };
  if (['admin', 'supervisor'].includes(role(req))) {
    const { rows } = await pool.query('SELECT centre_id FROM staff WHERE id = $1', [wanted]);
    if (rows[0] && Number(rows[0].centre_id) === Number(req.user.centre_id)) return { staffId: wanted };
  }
  return { error: [403, 'You can only see your own report'] };
};

const resolvePeriod = (req) => {
  const type = req.query.type || 'week';
  if (!PERIOD_TYPES.includes(type)) return { error: 'type must be week or month' };
  let start = req.query.start;
  if (start && !isYMD(start)) return { error: 'start must be YYYY-MM-DD' };
  start = start ? periodStartOf(type, start) : lastCompletedStart(type);
  if (!isCompleted(type, start)) return { error: 'That period has not finished yet' };
  if (start < '2020-01-01') return { error: 'Too far back' };
  return { type, start, end: periodEnd(type, start) };
};

const badgePublic = (b) => ({ key: b.key, name: b.name, kind: b.kind, category: b.category, rule: b.rule, types: b.types || PERIOD_TYPES });

router.get('/catalogue', (req, res) => res.json({ badges: BADGES.map(badgePublic) }));

/* ---------------- report ---------------- */

const KPIS = [
  { key: 'service_charge', label: 'Service charge', format: 'inr' },
  { key: 'revenue', label: 'Total revenue', format: 'inr' },
  { key: 'collection_rate', label: 'Collected', format: 'pct' },
  { key: 'customers', label: 'Customers served', format: 'int' },
  { key: 'avg_rating', label: 'Average rating', format: 'rating' },
  { key: 'hours', label: 'Hours worked', format: 'hours' },
  { key: 'tasks_done', label: 'Tasks completed', format: 'int' },
  { key: 'deliveries', label: 'Deliveries', format: 'int' },
];

// How far behind the leader someone is, for "Close to your next badge".
const GAP = {
  golden_ledger: ['inr'], rainmaker: ['inr'], iron_shift: ['hours'],
  crowd_magnet: ['int', 'customer', 'customers'], regulars_choice: ['int', 'returning customer', 'returning customers'],
  swift_pickup: ['int', 'booking', 'bookings'], lead_catcher: ['int', 'lead', 'leads'],
  five_star_hero: ['int', 'good review', 'good reviews'], renewal_guardian: ['int', 'renewal', 'renewals'],
  knowledge_sharer: ['int', 'update', 'updates'], task_slayer: ['int', 'task', 'tasks'],
  last_mile: ['int', 'delivery', 'deliveries'], all_rounder: ['int', 'kind of service', 'kinds of service'],
  helping_hand: ['int', 'entry helped', 'entries helped'],
};
const fmtGap = ([f, one, many], v) => {
  if (f === 'inr') return `₹${Math.round(v).toLocaleString('en-IN')}`;
  if (f === 'hours') return `${Math.round(v * 10) / 10}h`;
  const n = Math.round(v);
  return `${n} ${n === 1 ? one : many}`;
};

const loadStats = (centreId, type, start) => pool.query(`
  SELECT ps.staff_id, s.name, ps.ranked, ps.rank, ps.metrics
    FROM staff_period_stats ps JOIN staff s ON s.id = ps.staff_id
   WHERE ps.centre_id = $1 AND ps.period_type = $2 AND ps.period_start = $3::date`,
[centreId, type, start]).then((r) => r.rows);

const loadAwards = (centreId, type, start) => pool.query(`
  SELECT a.staff_id, s.name, a.badge_key AS key, a.kind, a.detail
    FROM staff_badge_awards a JOIN staff s ON s.id = a.staff_id
   WHERE a.centre_id = $1 AND a.period_type = $2 AND a.period_start = $3::date`,
[centreId, type, start]).then((r) => r.rows);

const badgeOrder = new Map(BADGES.map((b, i) => [b.key, i]));
const sortAwards = (rows) => rows.sort((a, b) =>
  (a.kind === b.kind ? 0 : a.kind === 'crown' ? -1 : 1) || badgeOrder.get(a.key) - badgeOrder.get(b.key) || a.name.localeCompare(b.name));

router.get('/report', async (req, res) => {
  try {
    const who = await resolveStaff(req);
    if (who.error) return res.status(who.error[0]).json({ error: who.error[1] });
    const period = resolvePeriod(req);
    if (period.error) return res.status(400).json({ error: period.error });
    const { type, start, end } = period;
    const prevStart = shiftPeriod(type, start, -1);
    const nextStart = shiftPeriod(type, start, 1);

    await computePeriod(type, start);
    await computePeriod(type, prevStart);

    const base = {
      period: { type, start, end, prevStart, nextStart: isCompleted(type, nextStart) ? nextStart : null },
    };
    const mine = (await pool.query(`
      SELECT ps.centre_id, ps.ranked, ps.rank, ps.metrics, s.name
        FROM staff_period_stats ps JOIN staff s ON s.id = ps.staff_id
       WHERE ps.staff_id = $1 AND ps.period_type = $2 AND ps.period_start = $3::date`,
    [who.staffId, type, start])).rows[0];
    if (!mine) return res.json({ ...base, empty: true });

    const centreId = Number(mine.centre_id);
    const [stats, awards, prevRow, daily] = await Promise.all([
      loadStats(centreId, type, start),
      loadAwards(centreId, type, start),
      pool.query(`SELECT rank, ranked, metrics FROM staff_period_stats
                   WHERE staff_id = $1 AND period_type = $2 AND period_start = $3::date`,
      [who.staffId, type, prevStart]).then((r) => r.rows[0] || null),
      pool.query(`
        SELECT se.created_at::date::text AS day, COALESCE(SUM(se.service_charges), 0) AS sc
          FROM service_entries se
         WHERE se.staff_id = $1 AND se.status IN ('completed', 'pending')
           AND se.created_at >= $2::date AND se.created_at < ($3::date + 1)
         GROUP BY 1`, [who.staffId, prevStart, end]).then((r) => r.rows),
    ]);

    const m = mine.metrics;
    const pm = prevRow?.metrics || null;
    const ranked = stats.filter((r) => r.ranked);
    const kpis = KPIS.map((k) => {
      const vals = ranked.map((r) => r.metrics[k.key]).filter((v) => v != null);
      const v = m[k.key];
      return {
        ...k,
        value: v,
        prev: pm ? pm[k.key] : null,
        avg: vals.length ? Math.round((vals.reduce((a, b) => a + Number(b), 0) / vals.length) * 10) / 10 : null,
        top: vals.length ? Math.max(...vals.map(Number)) : null,
        peerRank: mine.ranked && v != null ? 1 + vals.filter((x) => Number(x) > Number(v)).length : null,
        extra: k.key === 'avg_rating' ? { reviews: m.reviews } : k.key === 'tasks_done' ? { overdue: m.overdue_tasks } : undefined,
      };
    });

    // Week: day by day. Month: days 1–7, 8–14, 15–21, 22–28, 29–end.
    const byDay = new Map(daily.map((r) => [r.day, Number(r.sc)]));
    const sumRange = (a, b) => { let t = 0; for (let d = a; d <= b; d = addDays(d, 1)) t += byDay.get(d) || 0; return t; };
    let series;
    if (type === 'week') {
      series = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label, i) => ({
        label, now: byDay.get(addDays(start, i)) || 0, prev: byDay.get(addDays(prevStart, i)) || 0,
      }));
    } else {
      const prevEnd = periodEnd(type, prevStart);
      const part = (from, last, w) => {
        const a = addDays(from, w * 7);
        if (a > last) return null;
        return sumRange(a, w === 4 ? last : [addDays(a, 6), last].sort()[0]);
      };
      series = [0, 1, 2, 3, 4]
        .map((w) => ({ label: `Wk ${w + 1}`, now: part(start, end, w), prev: part(prevStart, prevEnd, w) }))
        .filter((x) => x.now != null || x.prev != null) // February has no week 5
        .map((x) => ({ ...x, now: x.now || 0, prev: x.prev || 0 }));
    }

    const earned = awards.filter((a) => Number(a.staff_id) === who.staffId);
    const earnedKeys = new Set(earned.map((a) => a.key));

    // Close to the next badge: crowns where they're behind the leader, and a few milestones.
    const next = [];
    for (const b of BADGES) {
      if (earnedKeys.has(b.key) || (b.types && !b.types.includes(type))) continue;
      if (b.kind === 'crown' && GAP[b.key] && mine.ranked) {
        const leader = ranked
          .map((r) => ({ r, v: Number(b.metric(r.metrics, { type })) || 0 }))
          .sort((a, c) => c.v - a.v)[0];
        const my = Number(b.metric(m, { type })) || 0;
        if (leader && leader.v > 0 && my > 0 && my < leader.v) {
          next.push({ key: b.key, pct: my / leader.v, left: `${fmtGap(GAP[b.key], leader.v - my)} behind ${leader.r.name}` });
        }
      }
    }
    if (mine.ranked) {
      if (!earnedKeys.has('sure_collector') && m.services >= 5 && m.collection_rate < 95) {
        next.push({ key: 'sure_collector', pct: m.collection_rate / 95, left: `collect 95% (now ${Math.floor(m.collection_rate)}%)` });
      }
      if (!earnedKeys.has('early_bird') && m.late_days > 0 && m.present_days > 0) {
        next.push({ key: 'early_bird', pct: (m.present_days - m.late_days) / m.present_days, left: `${m.late_days} late check-in${m.late_days === 1 ? '' : 's'}` });
      }
      if (type === 'month' && !earnedKeys.has('target_smasher') && m.target_pct != null && m.target_pct > 0) {
        next.push({ key: 'target_smasher', pct: m.target_pct / 100, left: `${Math.round(m.target_pct)}% of target` });
      }
    }
    next.sort((a, b) => b.pct - a.pct);

    res.json({
      ...base,
      staff: { id: who.staffId, name: mine.name },
      ranked: mine.ranked,
      rank: mine.rank,
      prevRank: prevRow?.ranked ? prevRow.rank : null,
      peers: ranked.length,
      kpis,
      series,
      badges: sortAwards(earned).map(({ key, kind, detail }) => ({ key, kind, detail })),
      next: next.slice(0, 4).map((n) => ({ ...n, pct: Math.round(Math.min(n.pct, 1) * 100) })),
      wall: sortAwards(awards).map((a) => ({ staffId: Number(a.staff_id), name: a.name, key: a.key, kind: a.kind, detail: a.detail })),
      score: m.score,
    });
  } catch (err) {
    console.error('[staffbadges] report failed:', err);
    res.status(500).json({ error: 'Failed to load the report' });
  }
});

/* ---------------- badges beside names ---------------- */

router.get('/names', async (req, res) => {
  try {
    await ensureRecentPeriods();
    const week = lastCompletedStart('week');
    const month = lastCompletedStart('month');
    const { rows } = await pool.query(`
      SELECT staff_id, badge_key AS key, period_type, period_start::text AS period_start, detail
        FROM staff_badge_awards
       WHERE kind = 'crown'
         AND ((period_type = 'week' AND period_start = $1::date) OR (period_type = 'month' AND period_start = $2::date))
       ORDER BY staff_id, CASE period_type WHEN 'month' THEN 0 ELSE 1 END, id`, [week, month]);
    const staff = {};
    rows.forEach((r) => {
      (staff[r.staff_id] ||= []).push({ key: r.key, periodType: r.period_type, periodStart: r.period_start, detail: r.detail });
    });
    res.json({ week, month, staff });
  } catch (err) {
    console.error('[staffbadges] names failed:', err);
    res.status(500).json({ error: 'Failed to load badges' });
  }
});

router.get('/staff/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Bad staff id' });
  try {
    // Every badge from the person's latest month and latest week with badges
    // (a week starting 23 Nov must not push November's monthly crowns out).
    const [latest, totals] = await Promise.all([
      pool.query(`
        WITH last AS (
          SELECT period_type, MAX(period_start) AS period_start
            FROM staff_badge_awards WHERE staff_id = $1 GROUP BY period_type
        )
        SELECT a.badge_key AS key, a.kind, a.period_type, a.period_start::text AS period_start, a.detail
          FROM staff_badge_awards a
          JOIN last l ON l.period_type = a.period_type AND l.period_start = a.period_start
         WHERE a.staff_id = $1
         ORDER BY CASE a.period_type WHEN 'month' THEN 0 ELSE 1 END,
                  CASE a.kind WHEN 'crown' THEN 0 ELSE 1 END, a.id`, [id]),
      pool.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE kind = 'crown')::int AS crowns
                    FROM staff_badge_awards WHERE staff_id = $1`, [id]),
    ]);
    const groups = [];
    for (const r of latest.rows) {
      let g = groups.find((x) => x.periodType === r.period_type);
      if (!g) { g = { periodType: r.period_type, periodStart: r.period_start, badges: [] }; groups.push(g); }
      g.badges.push({ key: r.key, kind: r.kind, detail: r.detail });
    }
    res.json({ groups, ...totals.rows[0] });
  } catch (err) {
    console.error('[staffbadges] staff badges failed:', err);
    res.status(500).json({ error: 'Failed to load badges' });
  }
});

router.get('/collection', async (req, res) => {
  try {
    const who = await resolveStaff(req);
    if (who.error) return res.status(who.error[0]).json({ error: who.error[1] });
    const { rows } = await pool.query(`
      SELECT badge_key AS key,
             COUNT(*)::int AS count,
             COUNT(*) FILTER (WHERE period_type = 'month')::int AS monthly,
             MAX(period_start)::text AS last_start,
             (ARRAY_AGG(detail ORDER BY period_start DESC, period_type))[1] AS last_detail,
             (ARRAY_AGG(period_type ORDER BY period_start DESC, period_type))[1] AS last_type
        FROM staff_badge_awards WHERE staff_id = $1
       GROUP BY badge_key`, [who.staffId]);
    const got = new Map(rows.map((r) => [r.key, r]));
    res.json({
      badges: BADGES.map((b) => ({ ...badgePublic(b), ...(got.get(b.key) || { count: 0, monthly: 0, last_start: null, last_detail: null, last_type: null }) })),
    });
  } catch (err) {
    console.error('[staffbadges] collection failed:', err);
    res.status(500).json({ error: 'Failed to load badges' });
  }
});

/* ---------------- jobs ---------------- */

// Monday 00:30 IST: last week. 1st of the month 00:40 IST: last month.
scheduleForEachOrg('30 0 * * 1', () => computePeriod('week', lastCompletedStart('week')), { timezone: 'Asia/Kolkata' });
scheduleForEachOrg('40 0 1 * *', () => computePeriod('month', lastCompletedStart('month')), { timezone: 'Asia/Kolkata' });

export default router;
