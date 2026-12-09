// Report 40: Business Summary.
// The day's (or period's) service charges, expenses, profit, hours worked and
// what the centre earned per hour worked, by centre and staff, plus an hour-by-
// hour picture of when service charges came in. Also the previous period's
// totals, so the message can say "up 8% on yesterday".
//
// created_at on service_entries is naive IST, so EXTRACT(HOUR ...) is the IST hour.

import { SUMMARY_TEMPLATE_BODY, summaryTemplateValues } from '../../utils/businessSummaryMessage.js';

const TZ = 'Asia/Kolkata';
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const shortCentre = (name) => String(name || 'No centre').replace(/^akshaya\s+e[-\s]*centre\s+/i, '');
const round1 = (n) => Math.round(n * 10) / 10;

const addDays = (ymd, n) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000) + 1;

// Hours a staff member worked on an attendance row. A shift still open today
// counts up to now, so a report sent at 7 pm includes people still at work.
const HOURS_SQL = `
  CASE
    WHEN a.punch_in IS NULL THEN 0
    WHEN a.punch_out IS NOT NULL AND COALESCE(a.hours, 0) > 0 THEN a.hours
    WHEN a.punch_out IS NOT NULL THEN GREATEST(EXTRACT(EPOCH FROM (a.punch_out - a.punch_in)) / 3600, 0)
    WHEN a.date = (NOW() AT TIME ZONE '${TZ}')::date
      THEN GREATEST(EXTRACT(EPOCH FROM ((NOW() AT TIME ZONE '${TZ}')::time - a.punch_in)) / 3600, 0)
    ELSE 0
  END`;

// Work done on days the staff member has hours recorded. Per-hour figures use
// only this, so someone who did services but never punched in does not make
// "earned per hour" look higher than it is. Rows: staff_id, centre_id, sc, svc.
const fetchWorkWithHours = async (client, centreId, from, to) => {
  const res = await client.query(`
    WITH h AS (
      SELECT a.staff_id, a.date::date AS d, SUM(${HOURS_SQL}) AS hours
        FROM attendance a
       WHERE a.date >= $2 AND a.date <= $3
       GROUP BY 1, 2
    ),
    w AS (
      SELECT se.staff_id, se.created_at::date AS d, COUNT(se.id) AS svc, COALESCE(SUM(se.service_charges), 0) AS sc
        FROM service_entries se
       WHERE se.created_at::date >= $2 AND se.created_at::date <= $3 AND se.status = 'completed'
       GROUP BY 1, 2
    )
    SELECT w.staff_id, st.centre_id, SUM(w.sc) AS sc, SUM(w.svc) AS svc
      FROM w
      JOIN h ON h.staff_id = w.staff_id AND h.d = w.d AND h.hours > 0
      JOIN staff st ON st.id = w.staff_id
     WHERE ($1::int IS NULL OR st.centre_id = $1::int)
     GROUP BY 1, 2
  `, [centreId, from, to]);
  return res.rows.map((r) => ({ staff_id: r.staff_id, centre_id: r.centre_id, sc: Number(r.sc), svc: Number(r.svc) }));
};
const sumWork = (rows, pick = () => true) => rows.filter(pick).reduce((a, r) => ({ sc: a.sc + r.sc, svc: a.svc + r.svc }), { sc: 0, svc: 0 });

const fetchTotals = async (client, centreId, from, to) => {
  const [work, exp, hrs, withHours] = await Promise.all([
    client.query(`
      SELECT COUNT(se.id) AS services,
             COUNT(DISTINCT NULLIF(se.phone, '')) AS customers,
             COALESCE(SUM(se.service_charges), 0) AS service_charges,
             COALESCE(SUM(se.total_charges), 0) AS billed
        FROM service_entries se JOIN staff st ON st.id = se.staff_id
       WHERE ($1::int IS NULL OR st.centre_id = $1::int)
         AND se.created_at::date >= $2 AND se.created_at::date <= $3 AND se.status = 'completed'
    `, [centreId, from, to]),
    client.query(`
      SELECT COALESCE(SUM(amount), 0) AS expenses
        FROM expenses
       WHERE ($1::int IS NULL OR centre_id = $1::int) AND expense_date >= $2 AND expense_date <= $3
         AND status IN ('approved', 'auto_approved') AND (is_reversal IS NULL OR is_reversal = FALSE)
    `, [centreId, from, to]),
    client.query(`
      SELECT COALESCE(SUM(${HOURS_SQL}), 0) AS hours,
             COUNT(DISTINCT a.staff_id) FILTER (WHERE (${HOURS_SQL}) > 0) AS staff
        FROM attendance a JOIN staff s ON s.id = a.staff_id
       WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND a.date >= $2 AND a.date <= $3
    `, [centreId, from, to]),
    fetchWorkWithHours(client, centreId, from, to),
  ]);
  const matched = sumWork(withHours);
  const w = work.rows[0];
  const serviceCharges = Number(w.service_charges);
  const expenses = Number(exp.rows[0].expenses);
  const hours = round1(Number(hrs.rows[0].hours));
  const services = Number(w.services);
  return {
    serviceCharges,
    billed: Number(w.billed),
    expenses,
    profit: serviceCharges - expenses,
    services,
    customers: Number(w.customers),
    staffWorked: Number(hrs.rows[0].staff),
    hoursWorked: hours,
    // Service charges from days with hours recorded (what the per-hour figures use)
    chargesWithHours: matched.sc,
    chargesPerHour: hours > 0 ? Math.round(matched.sc / hours) : 0,
    servicesPerHour: hours > 0 ? round1(matched.svc / hours) : 0,
    withHoursList: withHours,
  };
};

export const fetchBusinessSummaryAnalytics = async (client, centreId, dates) => {
  const from = dates.fromDate;
  const to = dates.toDate;
  const days = daysBetween(from, to);
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(from, -days);

  const [totals, previous, staffRes, centreRes, heatRes] = await Promise.all([
    fetchTotals(client, centreId, from, to),
    fetchTotals(client, centreId, prevFrom, prevTo),
    client.query(`
      WITH work AS (
        SELECT se.staff_id, COUNT(se.id) AS services, COALESCE(SUM(se.service_charges), 0) AS service_charges
          FROM service_entries se
         WHERE se.created_at::date >= $2 AND se.created_at::date <= $3 AND se.status = 'completed'
         GROUP BY se.staff_id
      ),
      hrs AS (
        SELECT a.staff_id, SUM(${HOURS_SQL}) AS hours
          FROM attendance a
         WHERE a.date >= $2 AND a.date <= $3
         GROUP BY a.staff_id
      )
      SELECT s.id AS staff_id, s.name AS staff_name, c.name AS centre_name,
             COALESCE(w.services, 0) AS services, COALESCE(w.service_charges, 0) AS service_charges,
             COALESCE(h.hours, 0) AS hours
        FROM staff s
        LEFT JOIN centres c ON c.id = s.centre_id
        LEFT JOIN work w ON w.staff_id = s.id
        LEFT JOIN hrs h ON h.staff_id = s.id
       WHERE ($1::int IS NULL OR s.centre_id = $1::int)
         AND (COALESCE(w.services, 0) > 0 OR COALESCE(h.hours, 0) > 0)
       ORDER BY service_charges DESC, s.name
    `, [centreId, from, to]),
    centreId ? Promise.resolve({ rows: [] }) : client.query(`
      WITH work AS (
        SELECT st.centre_id, COUNT(se.id) AS services, COALESCE(SUM(se.service_charges), 0) AS service_charges
          FROM service_entries se JOIN staff st ON st.id = se.staff_id
         WHERE se.created_at::date >= $1 AND se.created_at::date <= $2 AND se.status = 'completed'
         GROUP BY st.centre_id
      ),
      exp AS (
        SELECT centre_id, SUM(amount) AS expenses FROM expenses
         WHERE expense_date >= $1 AND expense_date <= $2
           AND status IN ('approved', 'auto_approved') AND (is_reversal IS NULL OR is_reversal = FALSE)
         GROUP BY centre_id
      ),
      hrs AS (
        SELECT s.centre_id, SUM(${HOURS_SQL}) AS hours, COUNT(DISTINCT a.staff_id) FILTER (WHERE (${HOURS_SQL}) > 0) AS staff
          FROM attendance a JOIN staff s ON s.id = a.staff_id
         WHERE a.date >= $1 AND a.date <= $2
         GROUP BY s.centre_id
      )
      SELECT c.id AS centre_id, c.name AS centre_name,
             COALESCE(w.services, 0) AS services, COALESCE(w.service_charges, 0) AS service_charges,
             COALESCE(e.expenses, 0) AS expenses, COALESCE(h.hours, 0) AS hours, COALESCE(h.staff, 0) AS staff
        FROM centres c
        LEFT JOIN work w ON w.centre_id = c.id
        LEFT JOIN exp e ON e.centre_id = c.id
        LEFT JOIN hrs h ON h.centre_id = c.id
       ORDER BY service_charges DESC
    `, [from, to]),
    // When the service charges came in: by hour, against centre / staff (one day) or weekday (longer)
    client.query(`
      SELECT EXTRACT(HOUR FROM se.created_at)::int AS hour,
             EXTRACT(ISODOW FROM se.created_at)::int AS dow,
             c.name AS centre_name, st.name AS staff_name,
             COUNT(se.id) AS services, COALESCE(SUM(se.service_charges), 0) AS service_charges
        FROM service_entries se
        JOIN staff st ON st.id = se.staff_id
        LEFT JOIN centres c ON c.id = st.centre_id
       WHERE ($1::int IS NULL OR st.centre_id = $1::int)
         AND se.created_at::date >= $2 AND se.created_at::date <= $3 AND se.status = 'completed'
       GROUP BY 1, 2, 3, 4
    `, [centreId, from, to]),
  ]);

  const perHour = (charges, hours) => (hours > 0 ? Math.round(charges / hours) : 0);
  const withHours = totals.withHoursList;
  delete totals.withHoursList;
  delete previous.withHoursList;

  const staff = staffRes.rows.map((r) => {
    const hours = round1(Number(r.hours));
    const charges = Number(r.service_charges);
    return {
      staff_name: r.staff_name,
      centre_name: shortCentre(r.centre_name),
      services: Number(r.services),
      service_charges: charges,
      hours,
      charges_per_hour: perHour(sumWork(withHours, (w) => w.staff_id === r.staff_id).sc, hours),
      services_per_hour: hours > 0 ? round1(sumWork(withHours, (w) => w.staff_id === r.staff_id).svc / hours) : 0,
    };
  });

  const centres = centreRes.rows
    .map((r) => {
      const hours = round1(Number(r.hours));
      const charges = Number(r.service_charges);
      const expenses = Number(r.expenses);
      return {
        centre_name: shortCentre(r.centre_name),
        services: Number(r.services),
        service_charges: charges,
        expenses,
        profit: charges - expenses,
        staff: Number(r.staff),
        hours,
        charges_per_hour: perHour(sumWork(withHours, (w) => w.centre_id === r.centre_id).sc, hours),
      };
    })
    .filter((c) => c.services > 0 || c.expenses > 0 || c.hours > 0);

  // Heatmap rows: centres (all centres, one day), staff (one centre, one day) or weekdays
  const rowKind = days > 1 ? 'weekday' : centreId ? 'staff' : 'centre';
  const rowOf = (r) => (rowKind === 'weekday' ? WEEKDAYS[r.dow - 1] : rowKind === 'staff' ? r.staff_name : shortCentre(r.centre_name));
  const cells = new Map();
  const rowTotals = new Map();
  // Columns run 7 am – 10 pm at most; anything outside is only counted in the total
  let minH = 9;
  let maxH = 18;
  let outside = 0;
  heatRes.rows.forEach((r) => {
    if (r.hour < 7 || r.hour > 21) {
      outside += Number(r.service_charges);
      return;
    }
    const row = rowOf(r);
    const key = `${row}|${r.hour}`;
    const cur = cells.get(key) || { charges: 0, services: 0 };
    cur.charges += Number(r.service_charges);
    cur.services += Number(r.services);
    cells.set(key, cur);
    rowTotals.set(row, (rowTotals.get(row) || 0) + Number(r.service_charges));
    minH = Math.min(minH, r.hour);
    maxH = Math.max(maxH, r.hour);
  });
  const hours = [];
  for (let h = minH; h <= maxH; h++) hours.push(h);
  const rowNames = rowKind === 'weekday'
    ? WEEKDAYS.filter((d) => rowTotals.has(d))
    : [...rowTotals.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, 12);
  const byHour = hours.map((h) => rowNames.reduce((t, n) => t + (cells.get(`${n}|${h}`)?.charges || 0), 0));
  const bestIdx = byHour.length ? byHour.indexOf(Math.max(...byHour)) : -1;

  let centreLabel = 'All centres';
  if (centreId) {
    const c = await client.query('SELECT name FROM centres WHERE id = $1', [centreId]);
    centreLabel = shortCentre(c.rows[0]?.name || 'Centre');
  }

  const summary = {
    centreLabel,
    period: { from, to, days, prevFrom, prevTo },
    totals,
    previous,
    staff,
    centres,
    heatmap: {
      rowKind,
      hours,
      rows: rowNames.map((name) => ({
        name,
        values: hours.map((h) => cells.get(`${name}|${h}`)?.charges || 0),
        services: hours.map((h) => cells.get(`${name}|${h}`)?.services || 0),
      })),
      byHour,
      outside,
      busiest: bestIdx >= 0 && byHour[bestIdx] > 0 ? { hour: hours[bestIdx], charges: byHour[bestIdx] } : null,
    },
  };
  // The WhatsApp message exactly as it will be sent, for the preview in the app
  const values = summaryTemplateValues(summary, centreLabel);
  summary.whatsappText = SUMMARY_TEMPLATE_BODY.replace(/\{\{(\d+)\}\}/g, (_, i) => values[Number(i) - 1]);
  return summary;
};
