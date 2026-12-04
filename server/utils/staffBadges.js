// Weekly / monthly staff reports and badges.
//
// When a week (Mon–Sun) or a calendar month has finished, every staff member's
// figures for it are worked out once per centre and saved in staff_period_stats,
// and the badges are saved in staff_badge_awards. Reports read the saved rows,
// so a past week never changes later. Periods are worked out by the Monday /
// 1st-of-month job (routes/staffBadges.js) and, if that didn't run, the first
// time someone asks for them.
//
// Two kinds of badge:
//   crown     — the one person (ties share) who led their centre on a measure
//   milestone — everyone who clears a bar
//
// service_entries.created_at is a naive IST timestamp: compare with ::date only.

import pool from '../db.js';
import { todayIST, addDays } from './dates.js';
import { STAFF_ROLES_SQL } from './roles.js';
import { paymentsLateralJoin, computeIncentiveScore } from './performanceScore.js';

/* ---------------- periods ---------------- */

const weekdayMon0 = (ymd) => (new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
const ymdUTC = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const daysIncl = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1;

export const PERIOD_TYPES = ['week', 'month'];

/** The first day of the week / month that contains `ymd`. */
export const periodStartOf = (type, ymd) => {
  if (type === 'week') return addDays(ymd, -weekdayMon0(ymd));
  return `${ymd.slice(0, 7)}-01`;
};

export const periodEnd = (type, start) => {
  if (type === 'week') return addDays(start, 6);
  const [y, m] = start.split('-').map(Number);
  return ymdUTC(y, m + 1, 0);
};

export const shiftPeriod = (type, start, n) => {
  if (type === 'week') return addDays(start, 7 * n);
  const [y, m] = start.split('-').map(Number);
  return ymdUTC(y, m + n, 1);
};

/** The last week / month that has fully finished (IST). */
export const lastCompletedStart = (type, today = todayIST()) => shiftPeriod(type, periodStartOf(type, today), -1);

export const isCompleted = (type, start, today = todayIST()) => periodEnd(type, start) < today;

/** Mon–Sat days in the range (Sunday is the usual day off). */
const workingDaysIn = (start, end) => {
  let n = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) if (weekdayMon0(d) !== 6) n += 1;
  return n;
};

/* ---------------- badges ---------------- */

const inr = (v) => `₹${Math.round(Number(v) || 0).toLocaleString('en-IN')}`;
const n0 = (v) => Math.round(Number(v) || 0).toLocaleString('en-IN');
const hrs = (v) => {
  const h = Number(v) || 0;
  const whole = Math.floor(h);
  const m = Math.round((h - whole) * 60);
  return m ? `${whole}h ${m}m` : `${whole}h`;
};
const by = (type, week, month) => (type === 'week' ? week : month);

/*
  metric(m)  → the value compared / checked (m = one staff member's metrics)
  min        → a crown also needs at least this much ({week, month} or a number)
  lower      → smaller is better (crowns only)
  earned(m, ctx) → milestones: true when the bar is cleared
  detail(m, ctx) → short text shown under the badge
  types      → periods the badge exists for (default both)
*/
export const BADGES = [
  // Earnings
  { key: 'golden_ledger', name: 'Golden Ledger', kind: 'crown', category: 'earnings',
    rule: 'Most service charge collected', metric: (m) => m.service_charge, min: 1, detail: (m) => `${inr(m.service_charge)} service charge` },
  { key: 'rainmaker', name: 'Rainmaker', kind: 'crown', category: 'earnings',
    rule: 'Highest total revenue (service + department charges)', metric: (m) => m.revenue, min: 1, detail: (m) => `${inr(m.revenue)} revenue` },
  { key: 'sure_collector', name: 'Sure Collector', kind: 'milestone', category: 'earnings',
    rule: 'Collected 95% or more of what they billed (at least 5 services)',
    earned: (m, c) => m.services >= 5 && m.collection_rate >= 95 && m.revenue >= by(c.type, 1000, 4000),
    detail: (m) => `${Math.round(m.collection_rate)}% collected` },
  { key: 'target_smasher', name: 'Target Smasher', kind: 'milestone', category: 'earnings', types: ['month'],
    rule: 'Hit 100% of the monthly target', earned: (m) => m.target_pct != null && m.target_pct >= 100,
    detail: (m) => `${Math.round(m.target_pct)}% of target` },

  // Customers
  { key: 'crowd_magnet', name: 'Crowd Magnet', kind: 'crown', category: 'customers',
    rule: 'Most different customers served', metric: (m) => m.customers, min: 3, detail: (m) => `${n0(m.customers)} customers` },
  { key: 'regulars_choice', name: 'Regulars’ Choice', kind: 'crown', category: 'customers',
    rule: 'Most customers who came back to them again', metric: (m) => m.repeat_customers, min: 2, detail: (m) => `${n0(m.repeat_customers)} returning customers` },
  { key: 'swift_pickup', name: 'Swift Pickup', kind: 'crown', category: 'customers',
    rule: 'Most online bookings taken and worked on', metric: (m) => m.bookings_taken, min: 2, detail: (m) => `${n0(m.bookings_taken)} online bookings` },
  { key: 'lead_catcher', name: 'Lead Catcher', kind: 'crown', category: 'customers',
    rule: 'Most leads turned into customers', metric: (m) => m.leads_converted, min: 1, detail: (m) => `${n0(m.leads_converted)} leads converted` },

  // Quality
  { key: 'five_star_hero', name: 'Five-Star Hero', kind: 'crown', category: 'quality',
    rule: 'Most 4★ and 5★ customer reviews', metric: (m) => m.good_reviews, min: 2, detail: (m) => `${n0(m.good_reviews)} good reviews` },
  { key: 'spotless', name: 'Spotless', kind: 'milestone', category: 'quality',
    rule: 'No entries edited and no payment corrections, with plenty of entries',
    earned: (m, c) => m.services >= by(c.type, 20, 60) && m.edited === 0 && m.corrected === 0,
    detail: (m) => `${n0(m.services)} entries, none corrected` },
  { key: 'renewal_guardian', name: 'Renewal Guardian', kind: 'crown', category: 'quality',
    rule: 'Most services renewed before they expired', metric: (m) => m.renewals, min: 2, detail: (m) => `${n0(m.renewals)} renewed on time` },
  { key: 'knowledge_sharer', name: 'Knowledge Sharer', kind: 'crown', category: 'quality',
    rule: 'Most knowledge-base updates', metric: (m) => m.knowledge_edits, min: 1, detail: (m) => `${n0(m.knowledge_edits)} knowledge updates` },

  // Time & attendance
  { key: 'iron_shift', name: 'Iron Shift', kind: 'crown', category: 'time',
    rule: 'Most working hours', metric: (m) => m.hours, min: { week: 20, month: 80 }, detail: (m) => `${hrs(m.hours)} worked` },
  { key: 'early_bird', name: 'Early Bird', kind: 'milestone', category: 'time',
    rule: 'Checked in on time every day they worked',
    earned: (m, c) => m.present_days >= by(c.type, 5, 20) && m.late_days === 0,
    detail: (m) => `on time all ${n0(m.present_days)} days` },
  { key: 'full_house', name: 'Full House', kind: 'milestone', category: 'time',
    rule: 'Present every working day (Monday to Saturday)',
    earned: (m, c) => c.workingDays > 0 && m.present_days >= c.workingDays,
    detail: (m) => `${n0(m.present_days)} days present` },

  // Speed & tasks
  { key: 'lightning_hands', name: 'Lightning Hands', kind: 'crown', category: 'speed', lower: true,
    rule: 'Fastest average time to finish their tasks',
    metric: (m, c) => (m.tasks_done >= by(c.type, 3, 8) && m.avg_task_hours != null ? m.avg_task_hours : null),
    detail: (m) => `tasks done in ${hrs(m.avg_task_hours)} on average` },
  { key: 'task_slayer', name: 'Task Slayer', kind: 'crown', category: 'speed',
    rule: 'Most tasks completed', metric: (m) => m.tasks_done, min: 3, detail: (m) => `${n0(m.tasks_done)} tasks done` },
  { key: 'clean_desk', name: 'Clean Desk', kind: 'milestone', category: 'speed',
    rule: 'No overdue tasks when the period ended', earned: (m) => m.tasks_done >= 1 && m.overdue_tasks === 0,
    detail: (m) => `${n0(m.tasks_done)} tasks, none overdue` },
  { key: 'last_mile', name: 'Last Mile', kind: 'crown', category: 'speed',
    rule: 'Most services delivered to customers', metric: (m) => m.deliveries, min: 2, detail: (m) => `${n0(m.deliveries)} delivered` },

  // Growth & teamwork
  { key: 'rocket', name: 'Rocket', kind: 'crown', category: 'growth',
    rule: 'Biggest rise in service charge on their own last period',
    metric: (m) => m.growth_pct, min: 10, detail: (m) => `+${Math.round(m.growth_pct)}% service charge` },
  { key: 'personal_best', name: 'Personal Best', kind: 'milestone', category: 'growth',
    rule: 'Beat their own best week or month for service charge or customers',
    earned: (m) => !!m.personal_best, detail: (m) => m.personal_best || '' },
  { key: 'hot_streak', name: 'Hot Streak', kind: 'milestone', category: 'growth',
    rule: 'Served customers every working day',
    earned: (m, c) => c.workingDays > 0 && m.active_days >= c.workingDays,
    detail: (m) => `served customers all ${n0(m.active_days)} days` },
  { key: 'all_rounder', name: 'All-Rounder', kind: 'crown', category: 'growth',
    rule: 'Handled the most different kinds of service', metric: (m) => m.categories, min: 3, detail: (m) => `${n0(m.categories)} kinds of service` },
  { key: 'helping_hand', name: 'Helping Hand', kind: 'crown', category: 'growth',
    rule: 'Joined the most colleagues’ entries as a helper', metric: (m) => m.helped, min: 2, detail: (m) => `helped on ${n0(m.helped)} entries` },
  { key: 'fresh_spark', name: 'Fresh Spark', kind: 'milestone', category: 'growth', types: ['week'],
    rule: 'A new joiner’s first full week with work done', earned: (m) => !!m.first_full_week,
    detail: () => 'first full week' },
];

export const BADGE_BY_KEY = new Map(BADGES.map((b) => [b.key, b]));
const minFor = (b, type) => (b.min == null ? 0 : typeof b.min === 'number' ? b.min : b.min[type] ?? 0);

/* ---------------- metrics ---------------- */

const num = (v) => (v == null ? 0 : Number(v) || 0);

// A table or column the local / older database doesn't have yet: that measure
// just counts as 0 instead of stopping the whole report.
const MISSING = new Set(['42P01', '42703']);
const optional = async (db, label, sql, params) => {
  try {
    return (await db.query(sql, params)).rows;
  } catch (err) {
    if (MISSING.has(err.code)) {
      console.warn(`[staffBadges] skipped "${label}": ${err.message}`);
      return [];
    }
    throw err;
  }
};

const ENTRY_OK = `se.status IN ('completed', 'pending')`;

/** Every listed staff member's figures for one period. Returns Map(staffId → metrics). */
export const loadMetrics = async (db, staffIds, type, start) => {
  const end = periodEnd(type, start);
  const prevStart = shiftPeriod(type, start, -1);
  const histStart = shiftPeriod(type, start, type === 'week' ? -26 : -12);
  const P = [staffIds, start, end];
  const out = new Map(staffIds.map((id) => [Number(id), {
    services: 0, customers: 0, active_days: 0, categories: 0, service_charge: 0, revenue: 0, collected: 0,
    collection_rate: 0, edited: 0, corrected: 0, repeat_customers: 0, renewals: 0,
    reviews: 0, good_reviews: 0, avg_rating: null, hours: 0, present_days: 0, late_days: 0,
    tasks_done: 0, avg_task_hours: null, overdue_tasks: 0, deliveries: 0, bookings_taken: 0,
    leads_converted: 0, knowledge_edits: 0, helped: 0, target_pct: null,
    prev_service_charge: 0, growth_pct: null, personal_best: null, first_full_week: false,
  }]));
  const put = (rows, fn) => rows.forEach((r) => { const m = out.get(Number(r.staff_id)); if (m) fn(m, r); });

  const [entries, corrected, repeat, renewals, reviews, attendance, tasksDone, overdue,
    deliveries, bookings, leads, knowledge, helped, history] = await Promise.all([
    db.query(`
      SELECT se.staff_id,
             COUNT(DISTINCT se.id)                    AS services,
             COUNT(DISTINCT se.customer_name)         AS customers,
             COUNT(DISTINCT se.created_at::date)      AS active_days,
             COUNT(DISTINCT se.category_id)           AS categories,
             COALESCE(SUM(se.service_charges), 0)     AS service_charge,
             COALESCE(SUM(se.total_charges), 0)       AS revenue,
             COALESCE(SUM(p.amount), 0)               AS collected,
             COUNT(*) FILTER (WHERE se.is_edited)     AS edited
        FROM service_entries se
        ${paymentsLateralJoin()}
       WHERE se.staff_id = ANY($1) AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < ($3::date + 1)
       GROUP BY se.staff_id`, P).then((r) => r.rows),
    optional(db, 'payment corrections', `
      SELECT se.staff_id, COUNT(DISTINCT se.id) AS corrected
        FROM service_entries se
        JOIN payments py ON py.service_entry_id = se.id
       WHERE se.staff_id = ANY($1) AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < ($3::date + 1)
         AND (py.is_reversal = TRUE OR py.original_payment_id IS NOT NULL)
       GROUP BY se.staff_id`, P),
    // customers this person served before the period who came back to them
    db.query(`
      SELECT se.staff_id, COUNT(DISTINCT se.phone) AS repeat_customers
        FROM service_entries se
       WHERE se.staff_id = ANY($1) AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < ($3::date + 1)
         AND COALESCE(se.phone, '') <> ''
         AND EXISTS (SELECT 1 FROM service_entries o
                      WHERE o.staff_id = se.staff_id AND o.phone = se.phone
                        AND o.status IN ('completed', 'pending') AND o.created_at < $2::date)
       GROUP BY se.staff_id`, P).then((r) => r.rows),
    // the same customer's same service, done again before the earlier one expired
    // (up to 90 days before its expiry date)
    db.query(`
      SELECT se.staff_id, COUNT(DISTINCT se.id) AS renewals
        FROM service_entries se
       WHERE se.staff_id = ANY($1) AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < ($3::date + 1)
         AND COALESCE(se.phone, '') <> ''
         AND EXISTS (SELECT 1 FROM service_entries o
                      WHERE o.phone = se.phone AND o.category_id = se.category_id AND o.id <> se.id
                        AND o.created_at < se.created_at AND o.expiry_date IS NOT NULL
                        AND o.expiry_date >= se.created_at::date
                        AND o.expiry_date <= se.created_at::date + 90)
       GROUP BY se.staff_id`, P).then((r) => r.rows),
    db.query(`
      SELECT staff_id, COUNT(*) AS reviews,
             COUNT(*) FILTER (WHERE staff_rating >= 4) AS good_reviews,
             AVG(staff_rating) AS avg_rating
        FROM service_reviews
       WHERE staff_id = ANY($1) AND is_submitted = TRUE
         AND created_at >= $2::date AND created_at < ($3::date + 1)
       GROUP BY staff_id`, P).then((r) => r.rows),
    db.query(`
      SELECT staff_id,
             COALESCE(SUM(hours), 0) AS hours,
             COUNT(DISTINCT date) FILTER (WHERE LOWER(COALESCE(status, 'present')) <> 'absent') AS present_days,
             COUNT(DISTINCT date) FILTER (WHERE late = TRUE OR LOWER(status) = 'late' OR COALESCE(late_minutes, 0) > 0) AS late_days
        FROM attendance
       WHERE staff_id = ANY($1) AND date BETWEEN $2::date AND $3::date
       GROUP BY staff_id`, P).then((r) => r.rows),
    db.query(`
      SELECT assigned_to AS staff_id, COUNT(*) AS tasks_done,
             AVG(EXTRACT(EPOCH FROM (COALESCE(closed_at, completed_at) - created_at)) / 3600)
               FILTER (WHERE COALESCE(closed_at, completed_at) IS NOT NULL) AS avg_task_hours
        FROM tasks
       WHERE assigned_to = ANY($1) AND status = 'completed'
         AND COALESCE(closed_at, completed_at, updated_at) >= $2::date
         AND COALESCE(closed_at, completed_at, updated_at) < ($3::date + 1)
       GROUP BY assigned_to`, P).then((r) => r.rows),
    // due by the end of the period and still not done when it ended
    db.query(`
      SELECT assigned_to AS staff_id, COUNT(*) AS overdue_tasks
        FROM tasks
       WHERE assigned_to = ANY($1)
         AND due_date IS NOT NULL AND due_date < ($2::date + 1) AND created_at < ($2::date + 1)
         AND status NOT IN ('cancelled', 'declined')
         AND (status <> 'completed' OR COALESCE(closed_at, completed_at, updated_at) >= ($2::date + 1))
       GROUP BY assigned_to`, [staffIds, end]).then((r) => r.rows),
    db.query(`
      SELECT assigned_to AS staff_id, COUNT(*) AS deliveries
        FROM service_tracking
       WHERE assigned_to = ANY($1) AND LOWER(status) IN ('completed', 'paid', 'delivered')
         AND updated_at >= $2::date AND updated_at < ($3::date + 1)
       GROUP BY assigned_to`, P).then((r) => r.rows),
    optional(db, 'online bookings', `
      SELECT assigned_staff_id AS staff_id, COUNT(*) AS bookings_taken
        FROM customer_services
       WHERE assigned_staff_id = ANY($1)
         AND taken_at >= $2::date AND taken_at < ($3::date + 1)
       GROUP BY assigned_staff_id`, P),
    optional(db, 'leads', `
      SELECT assigned_to AS staff_id, COUNT(*) AS leads_converted
        FROM leads
       WHERE assigned_to = ANY($1) AND status = 'converted'
         AND converted_at >= $2::date AND converted_at < ($3::date + 1)
       GROUP BY assigned_to`, P),
    optional(db, 'knowledge base', `
      SELECT edited_by AS staff_id, COUNT(*) AS knowledge_edits
        FROM knowledge_history
       WHERE edited_by = ANY($1)
         AND created_at >= $2::date AND created_at < ($3::date + 1)
       GROUP BY edited_by`, P),
    optional(db, 'helpers', `
      SELECT sp.staff_id, COUNT(DISTINCT sp.service_entry_id) AS helped
        FROM service_participants sp
        JOIN service_entries se ON se.id = sp.service_entry_id
       WHERE sp.staff_id = ANY($1) AND sp.staff_id <> se.staff_id
         AND sp.added_at >= $2::date AND sp.added_at < ($3::date + 1)
       GROUP BY sp.staff_id`, P),
    // earlier weeks / months, for Personal Best and Rocket
    db.query(`
      SELECT se.staff_id,
             date_trunc('${type}', se.created_at)::date::text AS bucket,
             COALESCE(SUM(se.service_charges), 0) AS service_charge,
             COUNT(DISTINCT se.customer_name) AS customers
        FROM service_entries se
       WHERE se.staff_id = ANY($1) AND ${ENTRY_OK}
         AND se.created_at >= $2::date AND se.created_at < $3::date
       GROUP BY 1, 2`, [staffIds, histStart, start]).then((r) => r.rows),
  ]);

  put(entries, (m, r) => {
    m.services = num(r.services); m.customers = num(r.customers); m.active_days = num(r.active_days);
    m.categories = num(r.categories); m.service_charge = num(r.service_charge); m.revenue = num(r.revenue);
    m.collected = num(r.collected); m.edited = num(r.edited);
    m.collection_rate = m.revenue > 0 ? Math.round((m.collected / m.revenue) * 10000) / 100 : 0;
  });
  put(corrected, (m, r) => { m.corrected = num(r.corrected); });
  put(repeat, (m, r) => { m.repeat_customers = num(r.repeat_customers); });
  put(renewals, (m, r) => { m.renewals = num(r.renewals); });
  put(reviews, (m, r) => {
    m.reviews = num(r.reviews); m.good_reviews = num(r.good_reviews);
    m.avg_rating = r.avg_rating == null ? null : Math.round(Number(r.avg_rating) * 10) / 10;
  });
  put(attendance, (m, r) => {
    m.hours = Math.round(num(r.hours) * 100) / 100; m.present_days = num(r.present_days); m.late_days = num(r.late_days);
  });
  put(tasksDone, (m, r) => {
    m.tasks_done = num(r.tasks_done);
    m.avg_task_hours = r.avg_task_hours == null ? null : Math.round(Number(r.avg_task_hours) * 10) / 10;
  });
  put(overdue, (m, r) => { m.overdue_tasks = num(r.overdue_tasks); });
  put(deliveries, (m, r) => { m.deliveries = num(r.deliveries); });
  put(bookings, (m, r) => { m.bookings_taken = num(r.bookings_taken); });
  put(leads, (m, r) => { m.leads_converted = num(r.leads_converted); });
  put(knowledge, (m, r) => { m.knowledge_edits = num(r.knowledge_edits); });
  put(helped, (m, r) => { m.helped = num(r.helped); });

  if (type === 'month') {
    const targets = await optional(db, 'monthly targets', `
      SELECT staff_id,
             COALESCE(achievement_percent,
                      CASE WHEN target_amount > 0 THEN achieved_amount / target_amount * 100 END) AS pct
        FROM staff_monthly_targets
       WHERE staff_id = ANY($1) AND month = $2::date AND target_amount > 0`, [staffIds, start]);
    put(targets, (m, r) => { m.target_pct = r.pct == null ? null : Math.round(Number(r.pct) * 10) / 10; });
  }

  // Personal Best: at least 4 earlier periods with work, and this one beats all of them.
  const hist = new Map();
  history.forEach((r) => {
    const id = Number(r.staff_id);
    if (!hist.has(id)) hist.set(id, []);
    hist.get(id).push({ bucket: r.bucket, sc: num(r.service_charge), cu: num(r.customers) });
  });
  const word = type === 'week' ? 'week' : 'month';
  out.forEach((m, id) => {
    const rows = hist.get(id) || [];
    const prev = rows.find((r) => r.bucket === prevStart);
    m.prev_service_charge = prev ? prev.sc : 0;
    const base = by(type, 1000, 4000);
    if (m.prev_service_charge >= base && m.service_charge > 0) {
      m.growth_pct = Math.round(((m.service_charge - m.prev_service_charge) / m.prev_service_charge) * 1000) / 10;
    }
    if (rows.length >= 4) {
      const bestSc = Math.max(...rows.map((r) => r.sc));
      const bestCu = Math.max(...rows.map((r) => r.cu));
      if (m.service_charge > bestSc && m.service_charge > 0) m.personal_best = `highest service charge in a ${word}`;
      else if (m.customers > bestCu && m.customers > 0) m.personal_best = `most customers in a ${word}`;
    }
  });

  return out;
};

/* ---------------- awarding ---------------- */

/** Badges for one centre's staff. `rows` = [{ staffId, name, metrics, ranked, joinDate }]. */
export const pickAwards = (rows, type, start) => {
  const end = periodEnd(type, start);
  const ctx = { type, start, end, workingDays: workingDaysIn(start, end) };
  const ranked = rows.filter((r) => r.ranked);
  const awards = [];

  for (const b of BADGES) {
    if (b.types && !b.types.includes(type)) continue;
    if (b.kind === 'crown') {
      if (ranked.length < 2) continue; // a crown means leading someone
      const vals = ranked
        .map((r) => ({ r, v: b.metric(r.metrics, ctx) }))
        .filter(({ v }) => v != null && Number.isFinite(v) && (b.lower ? v > 0 : v > 0 && v >= minFor(b, type)));
      if (!vals.length) continue;
      const best = b.lower ? Math.min(...vals.map((x) => x.v)) : Math.max(...vals.map((x) => x.v));
      vals.filter((x) => x.v === best).forEach(({ r, v }) => awards.push({
        staffId: r.staffId, key: b.key, kind: 'crown', value: v, detail: b.detail(r.metrics, ctx),
      }));
    } else {
      ranked.forEach((r) => {
        if (b.earned(r.metrics, ctx)) {
          awards.push({ staffId: r.staffId, key: b.key, kind: 'milestone', value: null, detail: b.detail(r.metrics, ctx) });
        }
      });
    }
  }
  return awards;
};

// Rank by score. The score tops out easily (full service-charge marks at ₹600 a day),
// so many staff tie on it: equal scores are split by service charge, then by
// collection rate. Only staff equal on all three share a place.
// Keep in step with migrations/2026-12-08-staff-rank-tiebreak.sql.
const RANK_KEYS = ['score', 'service_charge', 'collection_rate'];
const rankCompare = (a, b) => {
  for (const k of RANK_KEYS) {
    const d = (Number(b.metrics[k]) || 0) - (Number(a.metrics[k]) || 0);
    if (d) return d;
  }
  return 0;
};
export const rankRows = (rows) => {
  const ranked = rows.filter((r) => r.ranked);
  rows.forEach((r) => { r.rank = r.ranked ? 1 + ranked.filter((o) => rankCompare(o, r) < 0).length : null; });
};

/**
 * Work out and save one finished period for every centre that doesn't have it yet.
 * Safe to call any number of times, from several requests at once.
 */
export const computePeriod = async (type, start) => {
  if (!PERIOD_TYPES.includes(type)) throw new Error(`bad period type ${type}`);
  start = periodStartOf(type, start);
  const end = periodEnd(type, start);
  if (!isCompleted(type, start)) return { skipped: 'not finished' };

  // Quick check without a lock: every centre with staff already done?
  const pending = await pool.query(`
    SELECT DISTINCT COALESCE(s.centre_id, 0) AS centre_id
      FROM staff s
     WHERE LOWER(s.role) IN ${STAFF_ROLES_SQL}
       AND NOT EXISTS (SELECT 1 FROM staff_badge_runs r
                        WHERE r.centre_id = COALESCE(s.centre_id, 0) AND r.period_type = $1 AND r.period_start = $2::date)`,
  [type, start]);
  if (!pending.rows.length) return { done: 0 };

  const client = await pool.connect();
  // Figures are read on their own connection: a query for a table this database
  // doesn't have would otherwise abort the saving transaction.
  const reader = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`staff-badges:${type}:${start}`]);

    const done = new Set((await client.query(
      'SELECT centre_id FROM staff_badge_runs WHERE period_type = $1 AND period_start = $2::date', [type, start],
    )).rows.map((r) => Number(r.centre_id)));

    // Staff who were with the centre during the period: active now, or created before it ended.
    const staff = (await client.query(`
      SELECT id, name, COALESCE(centre_id, 0) AS centre_id, join_date::text AS join_date, created_at::date::text AS created_on
        FROM staff
       WHERE LOWER(role) IN ${STAFF_ROLES_SQL}
         AND LOWER(COALESCE(status, 'active')) = 'active'
         AND COALESCE(join_date, created_at::date) <= $1::date`, [end])).rows
      .filter((s) => !done.has(Number(s.centre_id)));

    const centres = [...new Set(staff.map((s) => Number(s.centre_id)))];
    let awarded = 0;
    if (staff.length) {
      const metrics = await loadMetrics(reader, staff.map((s) => s.id), type, start);
      const totalDays = daysIncl(start, end);

      for (const centreId of centres) {
        const rows = staff.filter((s) => Number(s.centre_id) === centreId).map((s) => {
          const m = metrics.get(Number(s.id));
          const joined = s.join_date || s.created_on;
          m.first_full_week = type === 'week' && !!joined && joined > addDays(start, -7) && joined <= start
            && (m.services > 0 || m.present_days > 0);
          m.score = computeIncentiveScore({
            collectionRate: m.collection_rate,
            avgDailyServiceCharge: m.active_days > 0 ? m.service_charge / m.active_days : 0,
            activeDays: m.active_days,
            totalDays,
          });
          return { staffId: Number(s.id), name: s.name, metrics: m, ranked: m.services > 0 || m.present_days > 0 };
        });
        rankRows(rows);
        const awards = pickAwards(rows, type, start);

        for (const r of rows) {
          await client.query(`
            INSERT INTO staff_period_stats (staff_id, centre_id, period_type, period_start, period_end, ranked, rank, metrics)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            ON CONFLICT (staff_id, period_type, period_start) DO NOTHING`,
          [r.staffId, centreId, type, start, end, r.ranked, r.rank, JSON.stringify(r.metrics)]);
        }
        for (const a of awards) {
          await client.query(`
            INSERT INTO staff_badge_awards (staff_id, centre_id, badge_key, kind, period_type, period_start, period_end, value, detail)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            ON CONFLICT (staff_id, badge_key, period_type, period_start) DO NOTHING`,
          [a.staffId, centreId, a.key, a.kind, type, start, end, a.value, a.detail]);
        }
        awarded += awards.length;
      }
    }
    // Mark every pending centre done, including ones whose staff all joined later.
    for (const c of new Set([...centres, ...pending.rows.map((r) => Number(r.centre_id))])) {
      if (done.has(c)) continue;
      await client.query(`
        INSERT INTO staff_badge_runs (centre_id, period_type, period_start, period_end)
        VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [c, type, start, end]);
    }
    await client.query('COMMIT');
    return { done: centres.length, awarded };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    reader.release();
  }
};

/** Make sure the last finished week and month are worked out. */
export const ensureRecentPeriods = async () => {
  for (const type of PERIOD_TYPES) await computePeriod(type, lastCompletedStart(type));
};
