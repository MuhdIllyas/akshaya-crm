// analyticsService.js
import pool from "../../db.js";
import { fetchBusinessSummaryAnalytics } from './businessSummary.js';
import { todayIST , addDays, toYMD } from "../../utils/dates.js";
import { activeStaffSql } from "../../utils/staffStatus.js";

// ==========================================
// UTILS
// ==========================================

const getDateContext = () => {
  const today = todayIST();
  const currentMonthStr = today.substring(0, 7);
  return {
    today,
    yesterday: addDays(today, -1),
    sevenDaysAgo: addDays(today, -6),
    currentYear: Number(today.slice(0, 4)),
    currentMonthStr,
    firstDayOfMonth: `${currentMonthStr}-01`,
    fromDate: today,
    toDate: today,
  };
};

// ==========================================
// LAYER 1: FETCH LAYER
// ==========================================

// activeOnly (dashboard): leave On Leave / Terminated staff out of the top-staff list.
// Reports keep anyone who worked in the period.
const fetchStaffAnalytics = async (client, centreId, dates, { activeOnly = false } = {}) => {
  const [staffRes, attendanceRes, staffPerfRes] = await Promise.all([
    client.query(`
      SELECT 
        (SELECT COUNT(*) FROM staff WHERE ($1::int IS NULL OR centre_id = $1::int) AND status = 'Active') as total_staff,
        (SELECT COUNT(DISTINCT a.staff_id) FROM attendance a JOIN staff s ON a.staff_id = s.id WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND a.date = $2 AND a.status = 'present') as present_today
    `, [centreId, dates.today]),
    client.query(`
      SELECT TO_CHAR(a.date, 'Dy') as day, 
             COUNT(DISTINCT a.staff_id) FILTER (WHERE a.status = 'present') as present,
             COUNT(DISTINCT a.staff_id) FILTER (WHERE a.late_minutes > 0) as late
      FROM attendance a JOIN staff s ON a.staff_id = s.id 
      WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND a.date >= $2
      GROUP BY a.date ORDER BY a.date ASC
    `, [centreId, dates.sevenDaysAgo]),
    client.query(`
      SELECT s.id as staff_id, s.name as staff_name, COUNT(se.id) as service_count, COALESCE(SUM(se.service_charges), 0) as total_revenue
      FROM staff s 
      LEFT JOIN service_entries se ON s.id = se.staff_id AND se.created_at::date >= $2 AND se.created_at::date <= $3
      WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND s.role IN ('staff', 'supervisor')
        AND (${activeStaffSql('s')}${activeOnly ? '' : ' OR se.id IS NOT NULL'})
      GROUP BY s.id, s.name ORDER BY total_revenue DESC LIMIT 5
    `, [centreId, dates.periodFrom || dates.firstDayOfMonth, dates.periodTo || dates.today])
  ]);
  return { staff: staffRes.rows[0], attendance: attendanceRes.rows, performance: staffPerfRes.rows };
};

const fetchHRAnalytics = async (client, centreId, dates) => {
  const hrRes = await client.query(`
    SELECT 
      (SELECT COUNT(*) FROM leaves l JOIN staff s ON l.staff_id = s.id WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND l.status = 'pending') as pending_leaves,
      (SELECT COUNT(*) FROM salaries sal JOIN staff s ON sal.staff_id = s.id WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND sal.month = $2 AND sal.status = 'pending') as pending_salaries
  `, [centreId, dates.currentMonthStr]);
  return hrRes.rows[0];
};

const fetchServiceAnalytics = async (client, centreId, dates) => {
  const [opsRes, aovRes] = await Promise.all([
    client.query(`
      SELECT 
        COUNT(*) FILTER (WHERE st.status IN ('pending', 'Pending')) as pending_services,
        COUNT(*) FILTER (WHERE st.status = 'completed') as completed_services,
        COUNT(*) FILTER (WHERE st.status = 'in_progress') as in_progress_services,
        COUNT(*) FILTER (WHERE st.status = 'rejected') as delayed_services
      FROM service_tracking st 
      JOIN service_entries se ON st.service_entry_id = se.id 
      JOIN staff s ON se.staff_id = s.id 
      WHERE ($1::int IS NULL OR s.centre_id = $1::int)
    `, [centreId]),
    // AOV correctly moved to operational analytics
    client.query(`
      SELECT COALESCE(AVG(se.total_charges), 0) as avg_order_value
      FROM service_entries se 
      JOIN staff s ON se.staff_id = s.id 
      WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND se.status = 'completed' AND se.created_at::date = $2
    `, [centreId, dates.today])
  ]);
  
  return { ...opsRes.rows[0], avg_order_value: aovRes.rows[0].avg_order_value };
};

const fetchFinancialAnalytics = async (client, centreId, dates) => {
  const [todayRev, todayOpEx, monthlyRev, monthlyOpEx, periodRev, periodOpEx, periodReceived] = await Promise.all([

    // ✅ 1. Updated to use date ranges (fromDate and toDate)
    // NOTE: "revenue_collected" here is what was BILLED for entries made in the
    // period (paid or not). Money actually received is query 7 below.
    client.query(`
      SELECT
        COALESCE(SUM(se.total_charges), 0) as revenue_collected,
        COALESCE(SUM(se.department_charges), 0) as department_charges,
        COALESCE(SUM(se.service_charges), 0) as gross_profit
      FROM service_entries se 
      JOIN staff s ON se.staff_id = s.id 
      WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND se.created_at::date >= $2 AND se.created_at::date <= $3
    `, [centreId, dates.fromDate, dates.toDate]),
    
    // ✅ 2. Updated to use date ranges (fromDate and toDate)
    client.query(`
      SELECT COALESCE(SUM(amount), 0) as operating_expenses
      FROM expenses 
      WHERE ($1::int IS NULL OR centre_id = $1::int) AND expense_date >= $2 AND expense_date <= $3 
      AND status IN ('approved', 'auto_approved') 
      AND (is_reversal IS NULL OR is_reversal = FALSE)
    `, [centreId, dates.fromDate, dates.toDate]),
    
    // ✅ 3. Monthly Revenue
    client.query(`
      SELECT 
        EXTRACT(MONTH FROM se.created_at) as month_num,
        COALESCE(SUM(se.total_charges), 0) as revenue_collected,
        COALESCE(SUM(se.department_charges), 0) as department_charges,
        COALESCE(SUM(se.service_charges), 0) as gross_profit
      FROM service_entries se 
      JOIN staff s ON se.staff_id = s.id 
      WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND EXTRACT(YEAR FROM se.created_at) = $2 AND se.status = 'completed'
      GROUP BY month_num
    `, [centreId, dates.currentYear]),
    
    // ✅ 4. Monthly Operating Expenses
    client.query(`
      SELECT 
        EXTRACT(MONTH FROM expense_date) as month_num,
        COALESCE(SUM(amount), 0) as operating_expenses
      FROM expenses 
      WHERE ($1::int IS NULL OR centre_id = $1::int) AND EXTRACT(YEAR FROM expense_date) = $2 
      AND status IN ('approved', 'auto_approved') 
      AND (is_reversal IS NULL OR is_reversal = FALSE)
      GROUP BY month_num
    `, [centreId, dates.currentYear]),

    // ✅ 5. NEW: Dynamic Period Revenue (Grouped by Exact Date)
    client.query(`
      SELECT 
        TO_CHAR(se.created_at, 'YYYY-MM-DD') as date_label,
        COALESCE(SUM(se.total_charges), 0) as revenue_collected,
        COALESCE(SUM(se.service_charges), 0) as gross_profit
      FROM service_entries se 
      JOIN staff s ON se.staff_id = s.id 
      WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND se.created_at::date >= $2 AND se.created_at::date <= $3 AND se.status = 'completed'
      GROUP BY date_label
    `, [centreId, dates.fromDate, dates.toDate]),
    
    // ✅ 6. NEW: Dynamic Period Expenses (Grouped by Exact Date)
    client.query(`
      SELECT 
        TO_CHAR(expense_date, 'YYYY-MM-DD') as date_label,
        COALESCE(SUM(amount), 0) as operating_expenses
      FROM expenses 
      WHERE ($1::int IS NULL OR centre_id = $1::int) AND expense_date >= $2 AND expense_date <= $3 
      AND status IN ('approved', 'auto_approved') 
      AND (is_reversal IS NULL OR is_reversal = FALSE)
      GROUP BY date_label
    `, [centreId, dates.fromDate, dates.toDate]),

    // ✅ 7. Money actually received in the period, counted exactly like the
    // Accounting page's income (GET /api/accounting/income): service-payment
    // credits into wallets, latest version of each corrected payment, no
    // reversals, dated by when the money came in.
    client.query(`
      WITH latest_transactions AS (
        SELECT DISTINCT ON (COALESCE(correction_group_id::text, id::text))
          amount, created_at, reference_id, wallet_id
        FROM wallet_transactions
        WHERE category = 'Service Payment'
          AND type = 'credit'
          AND reference_type = 'payment'
          AND (is_reversal IS NULL OR is_reversal = FALSE)
        ORDER BY COALESCE(correction_group_id::text, id::text), created_at DESC
      )
      SELECT COALESCE(SUM(wt.amount), 0) AS amount_received
      FROM latest_transactions wt
      JOIN service_entries se ON se.id = wt.reference_id
      JOIN staff s ON s.id = se.staff_id
      JOIN services sv ON sv.id = se.category_id   -- same joins as Accounting,
      JOIN wallets w ON w.id = wt.wallet_id        -- so the totals always agree
      WHERE ($1::int IS NULL OR s.centre_id = $1::int)
        AND wt.created_at >= $2::date
        AND wt.created_at < ($3::date + INTERVAL '1 day')
    `, [centreId, dates.fromDate, dates.toDate])
  ]);

  return {
    todayRev: todayRev.rows[0],
    todayOpEx: todayOpEx.rows[0],
    monthlyRev: monthlyRev.rows,
    monthlyOpEx: monthlyOpEx.rows,
    periodRev: periodRev.rows,
    periodOpEx: periodOpEx.rows,
    periodReceived: periodReceived.rows[0]
  };
};

const fetchWalletAnalytics = async (client, centreId) => {
  const walletRes = await client.query(`
    SELECT wallet_type, COALESCE(SUM(balance), 0) as total_balance 
    FROM wallets WHERE ($1::int IS NULL OR centre_id = $1::int) GROUP BY wallet_type
  `, [centreId]);
  return walletRes.rows;
};

const fetchCustomerAnalytics = async (client, centreId, dates) => {
  const reviewsRes = await client.query(`
    SELECT COUNT(*) as review_count, COALESCE(AVG(staff_rating), 0) as avg_rating
    FROM service_reviews sr JOIN staff s ON sr.staff_id = s.id
    WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND sr.is_submitted = true AND sr.submitted_at::date >= $2 AND sr.submitted_at::date <= $3
  `, [centreId, dates.periodFrom || dates.firstDayOfMonth, dates.periodTo || dates.today]);
  return reviewsRes.rows[0];
};

const fetchActivityAnalytics = async (client, centreId, dates) => {
  const [pendingPaymentRes, transactionsRes, closingRes] = await Promise.all([
    client.query(`
      SELECT 
        COUNT(se.id) as count, 
        COALESCE(SUM(se.total_charges - COALESCE(p.paid_amount, 0)), 0) as total_pending
      FROM service_entries se
      JOIN staff s ON se.staff_id = s.id
      LEFT JOIN (
          SELECT service_entry_id, SUM(amount) as paid_amount 
          FROM payments 
          WHERE status = 'received' AND (is_reversal IS NULL OR is_reversal = FALSE)
          GROUP BY service_entry_id
      ) p ON p.service_entry_id = se.id
      WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND se.status != 'completed'
    `, [centreId]),
    client.query(`
      SELECT wt.category, wt.amount, wt.type as "transactionType", w.name as "walletName", wt.created_at
      FROM wallet_transactions wt JOIN wallets w ON wt.wallet_id = w.id
      WHERE ($1::int IS NULL OR w.centre_id = $1::int) AND (wt.is_reversal IS NULL OR wt.is_reversal = FALSE)
      ORDER BY wt.created_at DESC LIMIT 10
    `, [centreId]),
    client.query(`
      SELECT actual_cash, cash_variance FROM daily_accounting_closure 
      WHERE ($1::int IS NULL OR centre_id = $1::int) AND accounting_date = $2
    `, [centreId, dates.yesterday])
  ]);

  return {
    pendingPayments: pendingPaymentRes.rows[0],
    transactions: transactionsRes.rows, 
    closing: closingRes.rows[0] || null 
  };
};


// Staff targets for ONE centre (same rules staff see on their own dashboard):
//  monthly target = staff_monthly_targets.target_amount (frozen for the month)
//  achieved       = SUM(service_charges) of completed services
//  daily target   = ROUND(monthly target / days in month), every calendar day
const fetchStaffTargets = async (client, centreId) => {
  const { rows } = await client.query(`
    WITH cal AS (
      SELECT date_trunc('month', CURRENT_DATE)::date AS month_start,
             EXTRACT(DAY FROM CURRENT_DATE)::int AS day_of_month,
             EXTRACT(DAY FROM (date_trunc('month', CURRENT_DATE) + INTERVAL '1 month' - INTERVAL '1 day'))::int AS days_in_month
    ),
    daily AS (
      SELECT se.staff_id, se.created_at::date AS day, SUM(se.service_charges) AS sc
      FROM service_entries se
      WHERE se.status = 'completed'
        AND se.created_at >= date_trunc('month', CURRENT_DATE)
      GROUP BY se.staff_id, se.created_at::date
    )
    SELECT
      t.staff_id,
      st.name AS staff_name,
      t.target_amount,
      cal.day_of_month,
      cal.days_in_month,
      ROUND(t.target_amount / cal.days_in_month) AS daily_target,
      COALESCE((SELECT SUM(d.sc) FROM daily d WHERE d.staff_id = t.staff_id), 0) AS month_achieved,
      COALESCE((SELECT SUM(d.sc) FROM daily d WHERE d.staff_id = t.staff_id AND d.day = CURRENT_DATE), 0) AS today_achieved,
      (SELECT COUNT(*) FROM daily d
        WHERE d.staff_id = t.staff_id
          AND d.day < CURRENT_DATE
          AND d.sc >= ROUND(t.target_amount / cal.days_in_month))::int AS days_met
    FROM staff_monthly_targets t
    CROSS JOIN cal
    JOIN staff st ON st.id = t.staff_id
    WHERE t.month = cal.month_start
      AND t.target_amount > 0
      AND ($1::int IS NULL OR st.centre_id = $1::int)
      AND ${activeStaffSql('st')}   -- On Leave / Terminated staff leave the targets panel
    ORDER BY st.name
  `, [centreId]);

  const num = (v) => parseFloat(v) || 0;
  const staff = rows.map((r) => {
    const target = num(r.target_amount);
    const achieved = num(r.month_achieved);
    const dailyTarget = num(r.daily_target);
    const today = num(r.today_achieved);
    const expected = target * (r.day_of_month / r.days_in_month);
    return {
      id: r.staff_id,
      name: r.staff_name,
      target,
      achieved,
      progress: target > 0 ? (achieved / target) * 100 : 0,
      dailyTarget,
      today,
      todayMet: dailyTarget > 0 && today >= dailyTarget,
      daysMet: r.days_met || 0,
      completeDays: Math.max(r.day_of_month - 1, 0),
      onPace: achieved >= expected
    };
  });

  const first = rows[0];
  return {
    dayOfMonth: first ? first.day_of_month : null,
    daysInMonth: first ? first.days_in_month : null,
    summary: {
      staffCount: staff.length,
      metToday: staff.filter((x) => x.todayMet).length,
      onPace: staff.filter((x) => x.onPace).length,
      reached: staff.filter((x) => x.progress >= 100).length,
      totalTarget: staff.reduce((a, x) => a + x.target, 0),
      totalAchieved: staff.reduce((a, x) => a + x.achieved, 0),
      todayAchieved: staff.reduce((a, x) => a + x.today, 0),
      todayTarget: staff.reduce((a, x) => a + x.dailyTarget, 0)
    },
    staff
  };
};


// ==========================================
// PERIOD SUPPORT (dashboard period dropdown)
// ==========================================
// The dashboard sends ?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD (India dates) and, optionally,
// ?compareStart=&compareEnd= for the like-for-like earlier window.
// Without them everything falls back to "this month so far", which matches the old behaviour.
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;

const resolvePeriod = (filters = {}, dates) => {
  let from = dates.firstDayOfMonth;
  let to = dates.today;
  const ok = (a, b) => YMD.test(a) && YMD.test(b) && a <= b && daysBetween(a, b) <= 800 && !isNaN(Date.parse(`${a}T00:00:00Z`)) && !isNaN(Date.parse(`${b}T00:00:00Z`));

  if (ok(filters.startDate, filters.endDate)) { from = filters.startDate; to = filters.endDate; }

  const days = daysBetween(from, to);
  let compare = null;
  if (ok(filters.compareStart, filters.compareEnd) && filters.compareEnd < from) {
    compare = { from: filters.compareStart, to: filters.compareEnd };
  }
  return { from, to, days, bucket: days > 60 ? 'month' : 'day', compare };
};

// Completed services + approved expenses for one centre over a date range
const fetchPeriodTotals = async (client, centreId, from, to) => {
  const [svc, exp] = await Promise.all([
    client.query(`
      SELECT
        COALESCE(SUM(se.total_charges), 0)   AS revenue,
        COALESCE(SUM(se.service_charges), 0) AS service_charges,
        COUNT(*)                             AS services,
        COALESCE(AVG(se.total_charges), 0)   AS avg_order
      FROM service_entries se
      JOIN staff s ON se.staff_id = s.id
      WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND se.status = 'completed'
        AND se.created_at::date >= $2 AND se.created_at::date <= $3
    `, [centreId, from, to]),
    client.query(`
      SELECT COALESCE(SUM(amount), 0) AS expenses
      FROM expenses
      WHERE ($1::int IS NULL OR centre_id = $1::int)
        AND status IN ('approved', 'auto_approved')
        AND (is_reversal IS NULL OR is_reversal = FALSE)
        AND expense_date >= $2 AND expense_date <= $3
    `, [centreId, from, to])
  ]);
  const revenue = Number(svc.rows[0].revenue);
  const serviceCharges = Number(svc.rows[0].service_charges);
  const expenses = Number(exp.rows[0].expenses);
  return {
    revenue,
    serviceCharges,
    expenses,
    netProfit: serviceCharges - expenses,
    services: Number(svc.rows[0].services),
    avgOrder: Math.round(Number(svc.rows[0].avg_order))
  };
};

// Per-day (or per-month for long ranges) series for the trend chart and KPI sparklines
const fetchPeriodSeries = async (client, centreId, period) => {
  const fmt = period.bucket === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD';
  const [svc, exp] = await Promise.all([
    client.query(`
      SELECT TO_CHAR(se.created_at, '${fmt}') AS label,
             COALESCE(SUM(se.total_charges), 0)   AS revenue,
             COALESCE(SUM(se.service_charges), 0) AS service_charges
      FROM service_entries se
      JOIN staff s ON se.staff_id = s.id
      WHERE ($1::int IS NULL OR s.centre_id = $1::int) AND se.status = 'completed'
        AND se.created_at::date >= $2 AND se.created_at::date <= $3
      GROUP BY label
    `, [centreId, period.from, period.to]),
    client.query(`
      SELECT TO_CHAR(expense_date, '${fmt}') AS label, COALESCE(SUM(amount), 0) AS expenses
      FROM expenses
      WHERE ($1::int IS NULL OR centre_id = $1::int)
        AND status IN ('approved', 'auto_approved')
        AND (is_reversal IS NULL OR is_reversal = FALSE)
        AND expense_date >= $2 AND expense_date <= $3
      GROUP BY label
    `, [centreId, period.from, period.to])
  ]);

  const map = new Map();
  const slot = (label) => {
    if (!map.has(label)) map.set(label, { label, revenue: 0, serviceCharges: 0, expenses: 0 });
    return map.get(label);
  };
  svc.rows.forEach((r) => { const x = slot(r.label); x.revenue = Number(r.revenue); x.serviceCharges = Number(r.service_charges); });
  exp.rows.forEach((r) => { slot(r.label).expenses = Number(r.expenses); });

  // fill empty buckets so the chart shows quiet days as zero instead of skipping them
  const labels = [];
  if (period.bucket === 'month') {
    let [y, m] = period.from.split('-').map(Number);
    const [ey, em] = period.to.split('-').map(Number);
    while (y < ey || (y === ey && m <= em)) { labels.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  } else {
    for (let t = Date.parse(`${period.from}T00:00:00Z`); t <= Date.parse(`${period.to}T00:00:00Z`); t += DAY_MS) {
      labels.push(new Date(t).toISOString().slice(0, 10));
    }
  }
  return labels.map((label) => {
    const x = map.get(label) || { label, revenue: 0, serviceCharges: 0, expenses: 0 };
    return { ...x, netProfit: x.serviceCharges - x.expenses };
  });
};

// ✅ Service Revenue Fetcher
const fetchServiceRevenueAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        CASE 
          WHEN sub.name IS NOT NULL THEN srv.name || ' - ' || sub.name
          ELSE COALESCE(srv.name, 'Uncategorized Service')
        END as service_name,
        COUNT(se.id) as total_requests,
        COALESCE(SUM(se.total_charges), 0) as revenue_collected,
        COALESCE(SUM(se.department_charges), 0) as department_charges,
        COALESCE(SUM(se.service_charges), 0) as gross_profit
      FROM service_entries se 
      JOIN staff s ON se.staff_id = s.id 
      -- 👇 Join the services table (using category_id from entries)
      LEFT JOIN services srv ON se.category_id = srv.id 
      -- 👇 Join the subcategories table (using subcategory_id from entries)
      LEFT JOIN subcategories sub ON se.subcategory_id = sub.id 
      WHERE ($1::int IS NULL OR s.centre_id = $1::int) 
        AND se.created_at::date >= $2 
        AND se.created_at::date <= $3 
        AND se.status = 'completed'
      GROUP BY srv.name, sub.name -- 👈 Group by both to keep them distinct
      ORDER BY revenue_collected DESC
    `, [centreId, dates.fromDate, dates.toDate]);
    
    return res.rows.map(row => ({
      service_name: row.service_name,
      total_requests: Number(row.total_requests),
      revenue_collected: Number(row.revenue_collected),
      department_charges: Number(row.department_charges),
      gross_profit: Number(row.gross_profit)
    }));
  } catch (error) {
    console.error("SQL Error in fetchServiceRevenueAnalytics:", error.message);
    throw error;
  }
};

// ✅ Service Profit Fetcher (Ranked by Margins)
const fetchServiceProfitAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        CASE 
          WHEN sub.name IS NOT NULL THEN srv.name || ' - ' || sub.name
          ELSE COALESCE(srv.name, 'Uncategorized Service')
        END as service_name,
        COUNT(se.id) as total_requests,
        COALESCE(SUM(se.total_charges), 0) as revenue_collected,
        COALESCE(SUM(se.department_charges), 0) as department_charges,
        COALESCE(SUM(se.service_charges), 0) as gross_profit
      FROM service_entries se 
      JOIN staff s ON se.staff_id = s.id 
      LEFT JOIN services srv ON se.category_id = srv.id 
      LEFT JOIN subcategories sub ON se.subcategory_id = sub.id 
      WHERE ($1::int IS NULL OR s.centre_id = $1::int) 
        AND se.created_at::date >= $2 
        AND se.created_at::date <= $3 
        AND se.status = 'completed'
      GROUP BY srv.name, sub.name
      ORDER BY gross_profit DESC -- 👈 The crucial difference: Sorted by Margin!
    `, [centreId, dates.fromDate, dates.toDate]);
    
    return res.rows.map(row => ({
      service_name: row.service_name,
      total_requests: Number(row.total_requests),
      revenue_collected: Number(row.revenue_collected),
      department_charges: Number(row.department_charges),
      gross_profit: Number(row.gross_profit)
    }));
  } catch (error) {
    console.error("SQL Error in fetchServiceProfitAnalytics:", error.message);
    throw error;
  }
};

// ✅ Pending Services Fetcher (Filters out 'completed', 'paid', and 'delivered')
const fetchPendingServicesAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        se.created_at as application_date,
        se.token_id,
        COALESCE(se.customer_name, 'Anonymous') as customer_name,
        se.phone,
        CASE 
          WHEN sub.name IS NOT NULL THEN srv.name || ' - ' || sub.name
          ELSE COALESCE(srv.name, 'Uncategorized Service')
        END as service_name,
        st.name as assigned_staff,
        strak.status
      FROM service_entries se
      JOIN service_tracking strak ON strak.service_entry_id = se.id 
      JOIN staff st ON se.staff_id = st.id
      LEFT JOIN services srv ON se.category_id = srv.id
      LEFT JOIN subcategories sub ON se.subcategory_id = sub.id
      WHERE ($1::int IS NULL OR st.centre_id = $1::int) 
        -- 👇 CRITICAL FIX: Exclude ALL terminal statuses so finished bills drop off the list!
        AND LOWER(strak.status) NOT IN ('completed', 'paid', 'delivered')
        AND se.created_at::date >= $2 
        AND se.created_at::date <= $3
      ORDER BY se.created_at ASC 
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => {
      const applied = new Date(row.application_date);
      const today = new Date();
      const daysPending = Math.floor((today - applied) / (1000 * 60 * 60 * 24));

      return {
        date: applied.toISOString(),
        token_id: row.token_id || '-',
        customer_name: row.customer_name,
        phone: row.phone || 'N/A',
        service_name: row.service_name,
        assigned_staff: row.assigned_staff || 'Unassigned',
        status: row.status ? row.status.toLowerCase() : 'unknown',
        days_pending: daysPending
      };
    });
  } catch (error) {
    console.error("SQL Error in fetchPendingServicesAnalytics:", error.message);
    throw error;
  }
};

// Expense Category Fetcher
const fetchExpenseAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        COALESCE(category, 'Uncategorized') as expense_category,
        COUNT(id) as total_transactions,
        COALESCE(SUM(amount), 0) as total_amount
      FROM expenses 
      WHERE ($1::int IS NULL OR centre_id = $1::int) 
        AND expense_date >= $2 
        AND expense_date <= $3 
        AND status IN ('approved', 'auto_approved') 
        AND (is_reversal IS NULL OR is_reversal = FALSE)
      GROUP BY category
      ORDER BY total_amount DESC
    `, [centreId, dates.fromDate, dates.toDate]);
    
    return res.rows.map(row => ({
      category: row.expense_category,
      transactions: Number(row.total_transactions),
      amount: Number(row.total_amount)
    }));
  } catch (error) {
    console.error("SQL Error in fetchExpenseAnalytics:", error.message);
    throw error;
  }
};

// Expenses grouped by Wallet
const fetchExpenseByWalletAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        COALESCE(w.name, 'Cash / Uncategorized') as wallet_name,
        COALESCE(SUM(e.amount), 0) as total_amount
      FROM expenses e
      LEFT JOIN wallets w ON e.wallet_id = w.id
      WHERE ($1::int IS NULL OR e.centre_id = $1::int) 
        AND e.expense_date >= $2 
        AND e.expense_date <= $3 
        AND e.status IN ('approved', 'auto_approved') 
        AND (e.is_reversal IS NULL OR e.is_reversal = FALSE)
      GROUP BY w.name
      ORDER BY total_amount DESC
    `, [centreId, dates.fromDate, dates.toDate]);
    
    return res.rows.map(row => ({
      wallet_name: row.wallet_name,
      amount: Number(row.total_amount)
    }));
  } catch (error) {
    // If your expenses table doesn't have a wallet_id, this catches it safely!
    console.error("SQL Error in fetchExpenseByWalletAnalytics:", error.message);
    return []; 
  }
};

// ✅ Wallet Summary Fetcher
const fetchWalletSummaryAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      WITH period_summary AS (
        SELECT
          wallet_id,
          MIN(date) AS first_date,
          MAX(date) AS last_date,
          SUM(total_credit) AS total_credit,
          SUM(total_debit) AS total_debit
        FROM wallet_daily_balances
        WHERE date >= $2 AND date <= $3
        GROUP BY wallet_id
      )
      SELECT
        w.id AS wallet_id,
        w.name AS wallet_name,
        w.wallet_type,
        d_first.opening_balance AS opening_balance,
        p.total_credit,
        p.total_debit,
        d_last.closing_balance AS closing_balance
      FROM period_summary p
      JOIN wallets w ON w.id = p.wallet_id
      JOIN wallet_daily_balances d_first 
        ON d_first.wallet_id = p.wallet_id AND d_first.date = p.first_date
      JOIN wallet_daily_balances d_last 
        ON d_last.wallet_id = p.wallet_id AND d_last.date = p.last_date
      WHERE ($1::int IS NULL OR w.centre_id = $1::int)
      ORDER BY w.name ASC
    `, [centreId, dates.fromDate, dates.toDate]);
    
    // Map the database rows to the keys the React frontend expects
    return res.rows.map(row => ({
      wallet_name: row.wallet_name || 'Unknown Wallet',
      opening_balance: Number(row.opening_balance || 0),
      credit: Number(row.total_credit || 0), // 👈 Mapped exactly to your DB column
      debit: Number(row.total_debit || 0),   // 👈 Mapped exactly to your DB column
      closing_balance: Number(row.closing_balance || 0)
    }));
  } catch (error) {
    console.error("SQL Error in fetchWalletSummaryAnalytics:", error.message);
    throw error;
  }
};

// ✅ Cash Flow Fetcher (Daily Inflow vs Outflow)
const fetchCashFlowAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT
        TO_CHAR(d.date, 'YYYY-MM-DD') as flow_date,
        SUM(d.total_credit) AS total_in,
        SUM(d.total_debit)  AS total_out
      FROM wallet_daily_balances d
      JOIN wallets w ON w.id = d.wallet_id
      WHERE d.date >= $2 AND d.date <= $3
        AND ($1::int IS NULL OR w.centre_id = $1::int)
      GROUP BY d.date
      ORDER BY d.date ASC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      date: row.flow_date,
      inflow: Number(row.total_in || 0),
      outflow: Number(row.total_out || 0),
      // Net flow is Inflow minus Outflow
      net_flow: Number(row.total_in || 0) - Number(row.total_out || 0) 
    }));
  } catch (error) {
    console.error("SQL Error in fetchCashFlowAnalytics:", error.message);
    throw error;
  }
};

// ✅ General Ledger Fetcher (Strict Audit Trail with Reversals)
const fetchLedgerAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        wt.created_at as transaction_date,
        w.name as wallet_name,
        wt.type as transaction_type,
        COALESCE(wt.category, 'Uncategorized') as category,
        wt.amount,
        wt.is_reversal -- 👈 We fetch this so the UI knows it's a correction!
      FROM wallet_transactions wt
      JOIN wallets w ON wt.wallet_id = w.id
      WHERE ($1::int IS NULL OR w.centre_id = $1::int)
        AND wt.created_at::date >= $2 
        AND wt.created_at::date <= $3
        -- ❌ REMOVED the filter so Reversals can offset original mistakes!
      ORDER BY wt.created_at DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      date: new Date(row.transaction_date).toISOString(),
      wallet: row.wallet_name || 'Unknown Wallet',
      type: row.transaction_type, 
      category: row.category,
      amount: Number(row.amount || 0),
      isReversal: row.is_reversal === true // 👈 Pass boolean to frontend
    }));
  } catch (error) {
    console.error("SQL Error in fetchLedgerAnalytics:", error.message);
    throw error;
  }
};

// ✅ NEW: Pending Collections Fetcher (Customer Balances)
const fetchPendingCollectionsAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        se.created_at,
        se.customer_name,
        se.phone,
        se.token_id,
        CASE 
          WHEN sub.name IS NOT NULL THEN srv.name || ' - ' || sub.name
          ELSE COALESCE(srv.name, 'Uncategorized Service')
        END as service_name,
        se.total_charges,
        COALESCE(p.paid_amount, 0) as paid_amount,
        (se.total_charges - COALESCE(p.paid_amount, 0)) as balance_due
      FROM service_entries se
      JOIN staff s ON se.staff_id = s.id
      LEFT JOIN services srv ON se.category_id = srv.id
      LEFT JOIN subcategories sub ON se.subcategory_id = sub.id
      -- 👇 Calculate how much has been paid towards this specific service
      LEFT JOIN (
        SELECT service_entry_id, SUM(amount) as paid_amount 
        FROM payments 
        WHERE status = 'received' AND (is_reversal IS NULL OR is_reversal = FALSE)
        GROUP BY service_entry_id
      ) p ON p.service_entry_id = se.id
      WHERE ($1::int IS NULL OR s.centre_id = $1::int) 
        AND se.created_at::date >= $2 
        AND se.created_at::date <= $3
        -- 👇 Only show entries where they still owe money
        AND (se.total_charges - COALESCE(p.paid_amount, 0)) > 0
      ORDER BY balance_due DESC, se.created_at DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      date: new Date(row.created_at).toISOString(),
      customer_name: row.customer_name || 'Walk-in Customer',
      phone: row.phone || 'N/A',
      token_id: row.token_id || '-',
      service_name: row.service_name,
      total_charges: Number(row.total_charges || 0),
      paid_amount: Number(row.paid_amount || 0),
      balance_due: Number(row.balance_due || 0)
    }));
  } catch (error) {
    console.error("SQL Error in fetchPendingCollectionsAnalytics:", error.message);
    throw error;
  }
};

const fetchDetailedAttendanceAnalytics = async (client, centreId, dates) => {
  try {
    console.log(`[API] Fetching Attendance for Centre ${centreId} from ${dates.fromDate} to ${dates.toDate}`);
    
    const res = await client.query(`
      SELECT 
        a.date,
        s.id as staff_id,
        s.name as staff_name,
        COALESCE(s.role, 'staff') as role,
        MAX(a.status) as status, 
        MIN(a.punch_in) as punch_in,   
        MAX(a.punch_out) as punch_out, 
        MAX(COALESCE(a.late_minutes, 0)) as late_minutes,
        SUM(COALESCE(a.hours, 0)) as total_hours 
      FROM attendance a
      JOIN staff s ON a.staff_id = s.id
      WHERE ($1::int IS NULL OR s.centre_id = $1::int)
        AND a.date::date >= $2 
        AND a.date::date <= $3
      GROUP BY a.date, s.id, s.name, s.role 
      ORDER BY a.date DESC, s.name ASC
    `, [centreId, dates.fromDate, dates.toDate]);

    console.log(`[API] Found ${res.rows.length} Aggregated Attendance records in DB.`);

    return res.rows.map(row => ({
      date: new Date(row.date).toISOString().split('T')[0],
      staff_name: row.staff_name || 'Unknown',
      role: row.role,
      status: row.status ? row.status.toLowerCase() : 'unknown',
      check_in: row.punch_in ? row.punch_in.substring(0, 5) : '-', 
      check_out: row.punch_out ? row.punch_out.substring(0, 5) : '-',
      late_minutes: Number(row.late_minutes),
      total_hours: Number(row.total_hours).toFixed(2) 
    }));
  } catch (error) {
    console.error("SQL Error in fetchDetailedAttendanceAnalytics:", error.message);
    throw error; 
  }
};

// ✅ NEW: Staff Performance Fetcher (Revenue & Productivity)
const fetchPerformanceAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        s.id as staff_id,
        s.name as staff_name,
        COALESCE(s.role, 'staff') as role,
        COUNT(se.id) as total_services,
        COALESCE(SUM(se.total_charges), 0) as total_revenue,
        COALESCE(SUM(se.service_charges), 0) as gross_profit
      FROM staff s
      -- 👇 Join services completed within the date range
      LEFT JOIN service_entries se ON s.id = se.staff_id 
        AND se.created_at::date >= $2 
        AND se.created_at::date <= $3
        AND se.status = 'completed'
      WHERE ($1::int IS NULL OR s.centre_id = $1::int) 
        -- 👇 Include Active staff OR anyone who happened to complete a service
        AND (s.status = 'Active' OR se.id IS NOT NULL)
      GROUP BY s.id, s.name, s.role
      ORDER BY total_revenue DESC, total_services DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      staff_name: row.staff_name,
      role: row.role,
      total_services: Number(row.total_services),
      total_revenue: Number(row.total_revenue),
      gross_profit: Number(row.gross_profit)
    }));
  } catch (error) {
    console.error("SQL Error in fetchPerformanceAnalytics:", error.message);
    throw error;
  }
};

// ✅ Salary Report Fetcher (New Payroll Engine)
const fetchSalaryAnalytics = async (client, centreId, dates) => {
  try {
    console.log(`[API] Fetching Salaries for Centre ${centreId} from ${dates.fromDate} to ${dates.toDate}`);
    
    const res = await client.query(`
      SELECT 
        sr.id,
        st.name as staff_name,
        COALESCE(st.role, 'staff') as role,
        TO_CHAR(r.payroll_month, 'YYYY-MM') as month,
        sr.basic_pay as basic,
        
        -- 👇 Bundle all the new dynamic allowances together
        (COALESCE(sr.ta_pay, 0) + COALESCE(sr.fa_pay, 0) + COALESCE(sr.paid_offdays, 0) + COALESCE(sr.bonus, 0)) as total_allowances,
        
        sr.deductions,
        sr.net_pay as net_salary,
        COALESCE(sr.payment_status, 'pending') as status,
        
        sr.monthly_work_days as working_days,
        -- 👇 Convert the exact worked hours back into 'Days' for the old frontend UI
        (sr.total_worked_hours / NULLIF(sr.snapshot_daily_hours, 1)) as present_days
        
      FROM salary_records sr
      JOIN salary_runs r ON sr.salary_run_id = r.id
      JOIN staff st ON sr.staff_id = st.id
      WHERE ($1::int IS NULL OR r.centre_id = $1::int) 
        AND TO_CHAR(r.payroll_month, 'YYYY-MM') >= TO_CHAR($2::date, 'YYYY-MM')
        AND TO_CHAR(r.payroll_month, 'YYYY-MM') <= TO_CHAR($3::date, 'YYYY-MM')
        -- Only show data from runs that are finalized or at least generated
        AND r.status IN ('generated', 'finalized')
      ORDER BY r.payroll_month DESC, sr.net_pay DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      staff_name: row.staff_name,
      role: row.role,
      month: row.month,
      basic: Number(row.basic || 0),
      total_allowances: Number(row.total_allowances || 0),
      deductions: Number(row.deductions || 0),
      net_salary: Number(row.net_salary || 0),
      
      // Map the new 'paid' status back to 'sent' if the frontend UI relies on that exact word
      status: row.status.toLowerCase() === 'paid' ? 'sent' : 'pending', 
      
      working_days: Number(row.working_days || 0),
      present_days: Number(Number(row.present_days || 0).toFixed(1)) // e.g., 24.5 days
    }));
  } catch (error) {
    console.error("SQL Error in fetchSalaryAnalytics:", error.message);
    throw error;
  }
};

// ✅ Incentive Report Fetcher (Staff KPI & Bonus Calculator)
const fetchIncentiveAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      WITH service_agg AS (
        SELECT
          se.staff_id,
          COUNT(se.id) AS services_completed,
          COUNT(DISTINCT se.created_at::date) AS active_days,
          SUM(se.total_charges) AS expected_amount,
          SUM(se.service_charges) AS service_charge_earned,
          ROUND(SUM(se.total_charges)::numeric / NULLIF(COUNT(DISTINCT se.created_at::date), 0), 2) AS revenue_per_day,
          MAX(ROUND(SUM(se.total_charges)::numeric / NULLIF(COUNT(DISTINCT se.created_at::date), 0), 2)) OVER () AS max_revenue_per_day
        FROM service_entries se
        WHERE se.created_at::date >= $2 AND se.created_at::date <= $3
        GROUP BY se.staff_id
      ),
      payment_agg AS (
        SELECT
          se.staff_id,
          SUM(p.amount) FILTER (WHERE p.status = 'received') AS collected_amount
        FROM payments p
        JOIN service_entries se ON se.id = p.service_entry_id
        WHERE p.created_at::date >= $2 AND p.created_at::date <= $3
          AND COALESCE(p.is_reversal, FALSE) = FALSE
          AND NOT EXISTS (
            SELECT 1 FROM wallet_transactions wt 
            WHERE wt.reference_payment_id = p.id AND COALESCE(wt.is_reversal, FALSE) = TRUE
          )
        GROUP BY se.staff_id
      ),
      review_agg AS (
        SELECT
          sr.staff_id,
          COUNT(sr.id) AS total_reviews,
          ROUND(AVG(sr.staff_rating)::numeric, 2) AS avg_staff_rating
        FROM service_reviews sr
        WHERE sr.is_submitted = true AND sr.staff_rating IS NOT NULL
        GROUP BY sr.staff_id
      )
      SELECT
        s.id AS staff_id,
        s.name AS staff_name,
        COALESCE(sa.services_completed, 0) AS services_completed,
        COALESCE(sa.active_days, 0) AS active_days,
        COALESCE(sa.service_charge_earned, 0) AS service_charge_earned,
        COALESCE(pa.collected_amount, 0) AS collected_amount,
        COALESCE(ra.total_reviews, 0) AS total_reviews,
        COALESCE(ra.avg_staff_rating, 0) AS avg_staff_rating,
        -- Calculate Incentive Score (0 to 100) exactly as in staffReports.js
        ROUND(
          (
            (COALESCE(pa.collected_amount, 0) / NULLIF(sa.expected_amount, 0)) * 50
            +
            (sa.revenue_per_day / NULLIF(sa.max_revenue_per_day, 0)) * 30
            +
            (sa.active_days / NULLIF(($3::date - $2::date + 1), 0)) * 20
          )::numeric, 0
        ) AS incentive_score
      FROM staff s
      LEFT JOIN service_agg sa ON sa.staff_id = s.id
      LEFT JOIN payment_agg pa ON pa.staff_id = s.id
      LEFT JOIN review_agg ra ON ra.staff_id = s.id
      WHERE s.role IN ('staff', 'supervisor')
        AND ($1::int IS NULL OR s.centre_id = $1::int)   -- no centre = all centres (superadmin "All")
        AND (${activeStaffSql('s')} OR sa.staff_id IS NOT NULL)
      ORDER BY incentive_score DESC NULLS LAST
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => {
      const score = Number(row.incentive_score || 0);
      const profit = Number(row.service_charge_earned || 0);
      
      // Dynamic Suggestion: 10% of their generated profit, scaled by their KPI score!
      const suggestedBonus = Math.round(profit * 0.10 * (score / 100));

      return {
        staff_name: row.staff_name,
        services_completed: Number(row.services_completed),
        collected_amount: Number(row.collected_amount),
        service_charge_earned: profit, // 👈 ADD THIS LINE!
        total_reviews: Number(row.total_reviews),
        avg_staff_rating: Number(row.avg_staff_rating),
        incentive_score: score,
        suggested_bonus: suggestedBonus
      };
    }).filter(r => r.services_completed > 0);
  } catch (error) {
    console.error("SQL Error in fetchIncentiveAnalytics:", error.message);
    throw error;
  }
};

// ✅ Review Report Fetcher (Smart Service Name Mapping)
const fetchReviewAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        sr.submitted_at,
        COALESCE(sr.customer_name, se.customer_name, 'Anonymous') as customer_name,
        COALESCE(sr.customer_phone, se.phone) as customer_phone,
        
        COALESCE(
          CASE 
            WHEN sub.name IS NOT NULL THEN srv.name || ' - ' || sub.name
            ELSE srv.name
          END,
          direct_srv.name,
          'General Service'
        ) as service_name,
        
        st.name as staff_name,
        sr.service_rating,
        sr.staff_rating,
        sr.review_text
      FROM service_reviews sr
      LEFT JOIN staff st ON sr.staff_id = st.id
      
      -- 👇 THE FIX: Route through the tracking table first!
      LEFT JOIN service_tracking strak ON sr.tracking_id = strak.id
      LEFT JOIN service_entries se ON strak.service_entry_id = se.id
      
      LEFT JOIN services srv ON se.category_id = srv.id
      LEFT JOIN subcategories sub ON se.subcategory_id = sub.id
      LEFT JOIN services direct_srv ON sr.service_id = direct_srv.id
      WHERE ($1::int IS NULL OR sr.centre_id = $1::int) 
        AND sr.is_submitted = true
        AND sr.submitted_at::date >= $2 
        AND sr.submitted_at::date <= $3
      ORDER BY sr.submitted_at DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      date: new Date(row.submitted_at).toISOString(),
      customer_name: row.customer_name,
      phone: row.customer_phone || 'N/A',
      service_name: row.service_name,
      staff_name: row.staff_name || 'Unassigned',
      service_rating: Number(row.service_rating || 0),
      staff_rating: Number(row.staff_rating || 0),
      review_text: row.review_text || ''
    }));
  } catch (error) {
    console.error("SQL Error in fetchReviewAnalytics:", error.message);
    throw error;
  }
};

// ✅ Leave Report Fetcher (Staff Leave History)
const fetchLeaveAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        l.applied_date,
        s.name as staff_name,
        COALESCE(s.role, 'staff') as role,
        l.type as leave_type,
        l.from_date,
        l.to_date,
        l.reason,
        l.status
      FROM leaves l
      JOIN staff s ON l.staff_id = s.id
      WHERE ($1::int IS NULL OR s.centre_id = $1::int)
        -- 👇 Overlap Logic: Leave starts before Period Ends, AND ends after Period Starts
        AND l.from_date <= $3::date 
        AND l.to_date >= $2::date
      ORDER BY l.from_date DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => {
      // Calculate the number of days taken
      const start = new Date(row.from_date);
      const end = new Date(row.to_date);
      const days = Math.round((end - start) / (1000 * 60 * 60 * 24)) + 1;

      return {
        applied_date: new Date(row.applied_date).toISOString(),
        staff_name: row.staff_name,
        role: row.role,
        leave_type: row.leave_type || 'General',
        from_date: start.toISOString(),
        to_date: end.toISOString(),
        days_taken: days > 0 ? days : 1,
        reason: row.reason || 'No reason provided',
        status: row.status.toLowerCase()
      };
    });
  } catch (error) {
    console.error("SQL Error in fetchLeaveAnalytics:", error.message);
    throw error;
  }
};

// ✅ NEW: Completed Services Fetcher (Tracks Turnaround Time)
const fetchCompletedServicesAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        se.created_at as application_date,
        strak.updated_at as completion_date,
        se.token_id,
        COALESCE(se.customer_name, 'Anonymous') as customer_name,
        se.phone,
        CASE 
          WHEN sub.name IS NOT NULL THEN srv.name || ' - ' || sub.name
          ELSE COALESCE(srv.name, 'Uncategorized Service')
        END as service_name,
        st.name as assigned_staff,
        strak.status
      FROM service_entries se
      JOIN service_tracking strak ON strak.service_entry_id = se.id 
      JOIN staff st ON se.staff_id = st.id
      LEFT JOIN services srv ON se.category_id = srv.id
      LEFT JOIN subcategories sub ON se.subcategory_id = sub.id
      WHERE ($1::int IS NULL OR st.centre_id = $1::int) 
        -- 👇 Look ONLY for terminal operational statuses!
        AND LOWER(strak.status) IN ('completed', 'paid', 'delivered')
        AND se.created_at::date >= $2 
        AND se.created_at::date <= $3
      ORDER BY strak.updated_at DESC, se.created_at DESC 
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => {
      // Calculate Turnaround Time (TAT) in days
      const applied = new Date(row.application_date);
      const completed = row.completion_date ? new Date(row.completion_date) : new Date();
      const daysTaken = Math.max(0, Math.ceil((completed - applied) / (1000 * 60 * 60 * 24)));

      return {
        application_date: applied.toISOString(),
        completion_date: completed.toISOString(),
        token_id: row.token_id || '-',
        customer_name: row.customer_name,
        phone: row.phone || 'N/A',
        service_name: row.service_name,
        assigned_staff: row.assigned_staff || 'Unassigned',
        status: row.status ? row.status.toLowerCase() : 'completed',
        days_taken: daysTaken
      };
    });
  } catch (error) {
    console.error("SQL Error in fetchCompletedServicesAnalytics:", error.message);
    throw error;
  }
};

// ✅ Staff-wise Services Fetcher (Service Breakdown per Employee)
const fetchStaffWiseServicesAnalytics = async (client, centreId, dates, selectedStaffId) => {
  try {
    let staffFilter = '';
    const params = [centreId, dates.fromDate, dates.toDate];
    
    // If a specific staff member was selected in the UI dropdown, filter by them!
    if (selectedStaffId && selectedStaffId !== 'all') {
      params.push(selectedStaffId);
      staffFilter = `AND st.id = $4`;
    }

    const res = await client.query(`
      SELECT 
        st.name as staff_name,
        COALESCE(st.role, 'staff') as role,
        CASE 
          WHEN sub.name IS NOT NULL THEN srv.name || ' - ' || sub.name
          ELSE COALESCE(srv.name, 'Uncategorized Service')
        END as service_name,
        COUNT(se.id) as total_requests,
        COALESCE(SUM(se.total_charges), 0) as revenue_collected,
        COALESCE(SUM(se.service_charges), 0) as gross_profit
      FROM service_entries se
      JOIN staff st ON se.staff_id = st.id
      LEFT JOIN services srv ON se.category_id = srv.id
      LEFT JOIN subcategories sub ON se.subcategory_id = sub.id
      WHERE ($1::int IS NULL OR st.centre_id = $1::int) 
        AND se.created_at::date >= $2 
        AND se.created_at::date <= $3
        AND se.status = 'completed'
        ${staffFilter}
      GROUP BY st.id, st.name, st.role, srv.name, sub.name
      -- 👇 Sort by Staff Name alphabetically, then by their highest volume services
      ORDER BY st.name ASC, total_requests DESC
    `, params);

    return res.rows.map(row => ({
      staff_name: row.staff_name,
      role: row.role,
      service_name: row.service_name,
      total_requests: Number(row.total_requests),
      revenue_collected: Number(row.revenue_collected),
      gross_profit: Number(row.gross_profit)
    }));
  } catch (error) {
    console.error("SQL Error in fetchStaffWiseServicesAnalytics:", error.message);
    throw error;
  }
};

// ✅ Service Time Fetcher (Average Turnaround Time Calculation)
const fetchServiceTimeAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        CASE 
          WHEN sub.name IS NOT NULL THEN srv.name || ' - ' || sub.name
          ELSE COALESCE(srv.name, 'Uncategorized Service')
        END as service_name,
        COUNT(se.id) as total_requests,
        
        -- 👇 Calculates exact time difference in HOURS
        ROUND(AVG(GREATEST(0, EXTRACT(EPOCH FROM (strak.updated_at - se.created_at)) / 3600))::numeric, 1) as avg_hours,
        ROUND(MIN(GREATEST(0, EXTRACT(EPOCH FROM (strak.updated_at - se.created_at)) / 3600))::numeric, 1) as min_hours,
        ROUND(MAX(GREATEST(0, EXTRACT(EPOCH FROM (strak.updated_at - se.created_at)) / 3600))::numeric, 1) as max_hours
        
      FROM service_entries se
      JOIN service_tracking strak ON strak.service_entry_id = se.id 
      JOIN staff st ON se.staff_id = st.id
      LEFT JOIN services srv ON se.category_id = srv.id
      LEFT JOIN subcategories sub ON se.subcategory_id = sub.id
      WHERE ($1::int IS NULL OR st.centre_id = $1::int) 
        -- Only calculate time for services that actually finished!
        AND LOWER(strak.status) IN ('completed', 'paid', 'delivered')
        AND se.created_at::date >= $2 
        AND se.created_at::date <= $3
      GROUP BY srv.name, sub.name
      ORDER BY avg_hours DESC -- Sort by slowest services first
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      service_name: row.service_name,
      total_requests: Number(row.total_requests),
      avg_hours: Number(row.avg_hours),
      min_hours: Number(row.min_hours),
      max_hours: Number(row.max_hours)
    }));
  } catch (error) {
    console.error("SQL Error in fetchServiceTimeAnalytics:", error.message);
    throw error;
  }
};

// ✅ Customer Summary Fetcher (Handles both Walk-ins and Registered)
const fetchCustomerSummaryAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      WITH customer_activity AS (
        SELECT 
          se.phone,
          -- We use MAX to grab the latest name they used
          MAX(COALESCE(se.customer_name, 'Anonymous')) as customer_name,
          COUNT(se.id) as total_services,
          COALESCE(SUM(se.total_charges), 0) as total_spent,
          MAX(se.created_at) as last_visit,
          
          -- 👇 Smart logic: Did they have any services BEFORE the selected date range?
          EXISTS (
            SELECT 1 FROM service_entries se2 
            JOIN staff st2 ON se2.staff_id = st2.id
            WHERE se2.phone = se.phone 
              AND ($1::int IS NULL OR st2.centre_id = $1::int) 
              AND se2.created_at::date < $2
          ) as is_returning
          
        FROM service_entries se
        JOIN staff st ON se.staff_id = st.id
        WHERE ($1::int IS NULL OR st.centre_id = $1::int) 
          AND se.created_at::date >= $2 
          AND se.created_at::date <= $3
          AND se.phone IS NOT NULL AND se.phone != '' -- We need a phone to identify them
        GROUP BY se.phone
      )
      SELECT 
        ca.*,
        -- 👇 Smart logic: Do they have an official account in the customers table?
        CASE WHEN c.id IS NOT NULL THEN true ELSE false END as is_registered
      FROM customer_activity ca
      LEFT JOIN customers c ON ca.phone = c.primary_phone
      ORDER BY ca.total_spent DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      phone: row.phone,
      customer_name: row.customer_name,
      total_services: Number(row.total_services),
      total_spent: Number(row.total_spent),
      last_visit: new Date(row.last_visit).toISOString(),
      is_returning: row.is_returning === true,
      is_registered: row.is_registered === true
    }));
  } catch (error) {
    console.error("SQL Error in fetchCustomerSummaryAnalytics:", error.message);
    throw error;
  }
};

// ✅ NEW: New Customers Fetcher (Report ID 22)
const fetchNewCustomersAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      WITH customer_first_visits AS (
        SELECT 
          RIGHT(REGEXP_REPLACE(se.phone, '[^0-9]', '', 'g'), 10) as norm_phone,
          MAX(COALESCE(se.customer_name, 'Anonymous')) as customer_name,
          MIN(se.created_at) as first_visit_date,
          COUNT(se.id) as total_services,
          COALESCE(SUM(se.total_charges), 0) as total_spent
        FROM service_entries se
        JOIN staff st ON se.staff_id = st.id
        WHERE se.phone IS NOT NULL AND TRIM(se.phone) != ''
          AND ($1::int IS NULL OR st.centre_id = $1::int)
          AND se.created_at::date <= $3
        GROUP BY RIGHT(REGEXP_REPLACE(se.phone, '[^0-9]', '', 'g'), 10)
      )
      SELECT 
        fv.norm_phone as phone,
        fv.customer_name,
        fv.first_visit_date,
        fv.total_services,
        fv.total_spent,
        CASE WHEN c.id IS NOT NULL THEN true ELSE false END as is_registered
      FROM customer_first_visits fv
      LEFT JOIN customers c ON RIGHT(REGEXP_REPLACE(c.primary_phone, '[^0-9]', '', 'g'), 10) = fv.norm_phone
      -- 👇 A customer is "New" if their absolute first visit falls in the selected dates!
      WHERE fv.first_visit_date::date >= $2
      ORDER BY fv.first_visit_date DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      phone: row.phone,
      customer_name: row.customer_name,
      first_visit: new Date(row.first_visit_date).toISOString(),
      total_services: Number(row.total_services),
      total_spent: Number(row.total_spent),
      is_registered: row.is_registered === true
    }));
  } catch (error) {
    console.error("SQL Error in fetchNewCustomersAnalytics:", error.message);
    throw error;
  }
};

// ✅ NEW: Customer Activity Fetcher (Report ID 24)
const fetchCustomerActivityAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        se.created_at as service_date,
        se.token_id,
        COALESCE(se.customer_name, 'Anonymous') as customer_name,
        RIGHT(REGEXP_REPLACE(se.phone, '[^0-9]', '', 'g'), 10) as phone,
        CASE 
          WHEN sub.name IS NOT NULL THEN srv.name || ' - ' || sub.name
          ELSE COALESCE(srv.name, 'Uncategorized Service')
        END as service_name,
        st.name as staff_name,
        se.status,
        COALESCE(se.total_charges, 0) as total_charges,
        CASE WHEN c.id IS NOT NULL THEN true ELSE false END as is_registered
      FROM service_entries se
      JOIN staff st ON se.staff_id = st.id
      LEFT JOIN services srv ON se.category_id = srv.id
      LEFT JOIN subcategories sub ON se.subcategory_id = sub.id
      -- 👇 Map to the customers table to check if they have a portal account
      LEFT JOIN customers c ON RIGHT(REGEXP_REPLACE(c.primary_phone, '[^0-9]', '', 'g'), 10) = RIGHT(REGEXP_REPLACE(se.phone, '[^0-9]', '', 'g'), 10)
      WHERE ($1::int IS NULL OR st.centre_id = $1::int) 
        AND se.created_at::date >= $2 
        AND se.created_at::date <= $3
      ORDER BY se.created_at DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      date: new Date(row.service_date).toISOString(),
      token_id: row.token_id || '-',
      customer_name: row.customer_name,
      phone: row.phone || 'N/A',
      service_name: row.service_name,
      staff_name: row.staff_name || 'Unassigned',
      status: row.status ? row.status.toLowerCase() : 'unknown',
      amount: Number(row.total_charges),
      is_registered: row.is_registered === true
    }));
  } catch (error) {
    console.error("SQL Error in fetchCustomerActivityAnalytics:", error.message);
    throw error;
  }
};

// ✅ NEW: Customer Feedback Fetcher (Report ID 25)
const fetchCustomerFeedbackAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        sr.submitted_at,
        COALESCE(sr.customer_name, se.customer_name, 'Anonymous') as customer_name,
        COALESCE(sr.customer_phone, se.phone) as customer_phone,
        
        COALESCE(
          CASE 
            WHEN sub.name IS NOT NULL THEN srv.name || ' - ' || sub.name
            ELSE srv.name
          END,
          direct_srv.name,
          'General Service'
        ) as service_name,
        
        st.name as staff_name,
        sr.service_rating,
        sr.review_text
      FROM service_reviews sr
      LEFT JOIN staff st ON sr.staff_id = st.id
      
      -- 👇 THE FIX: Route through the tracking table first!
      LEFT JOIN service_tracking strak ON sr.tracking_id = strak.id
      LEFT JOIN service_entries se ON strak.service_entry_id = se.id
      
      LEFT JOIN services srv ON se.category_id = srv.id
      LEFT JOIN subcategories sub ON se.subcategory_id = sub.id
      LEFT JOIN services direct_srv ON sr.service_id = direct_srv.id
      WHERE ($1::int IS NULL OR sr.centre_id = $1::int) 
        AND sr.is_submitted = true
        AND sr.submitted_at::date >= $2 
        AND sr.submitted_at::date <= $3
      ORDER BY sr.submitted_at DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      date: new Date(row.submitted_at).toISOString(),
      customer_name: row.customer_name,
      phone: row.customer_phone || 'N/A',
      service_name: row.service_name,
      staff_name: row.staff_name || 'Unassigned',
      service_rating: Number(row.service_rating || 0),
      review_text: row.review_text || ''
    }));
  } catch (error) {
    console.error("SQL Error in fetchCustomerFeedbackAnalytics:", error.message);
    throw error;
  }
};

// ✅ Team Financials Fetcher (Report ID 26)
const fetchTeamFinancialAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      WITH team_service_stats AS (
        SELECT 
          t.id AS team_id,
          COUNT(DISTINCT se.id) AS total_services,
          COALESCE(SUM(se.total_charges), 0) AS total_revenue,
          COALESCE(SUM(se.service_charges), 0) AS gross_service_profit
        FROM teams t
        JOIN team_members tm ON t.id = tm.team_id
        JOIN service_entries se ON tm.staff_id = se.staff_id
        WHERE ($1::int IS NULL OR t.centre_id = $1::int)
          AND tm.is_active = true
          AND se.created_at::date >= $2
          AND se.created_at::date <= $3
          AND se.status = 'completed'
        GROUP BY t.id
      ),
      team_expense_stats AS (
        SELECT 
          team_id,
          COALESCE(SUM(amount), 0) AS total_expenses
        FROM expenses
        WHERE ($1::int IS NULL OR centre_id = $1::int)
          -- 👇 THE FIX: Using your exact schema column 'expense_date'
          AND expense_date >= $2
          AND expense_date <= $3
          AND team_id IS NOT NULL
          -- (Optional) If you only want approved expenses to count against profit:
          -- AND status = 'approved'
        GROUP BY team_id
      )
      SELECT 
        t.id,
        t.name as team_name,
        COALESCE(tss.total_services, 0) AS total_services,
        COALESCE(tss.total_revenue, 0) AS total_revenue,
        COALESCE(tss.gross_service_profit, 0) AS gross_service_profit,
        COALESCE(tes.total_expenses, 0) AS total_expenses,
        (COALESCE(tss.gross_service_profit, 0) - COALESCE(tes.total_expenses, 0)) AS net_team_profit
      FROM teams t
      LEFT JOIN team_service_stats tss ON t.id = tss.team_id
      LEFT JOIN team_expense_stats tes ON t.id = tes.team_id
      WHERE ($1::int IS NULL OR t.centre_id = $1::int)
        AND (tss.total_services > 0 OR tes.total_expenses > 0)
      ORDER BY net_team_profit DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      team_name: row.team_name,
      total_services: Number(row.total_services),
      total_revenue: Number(row.total_revenue),
      gross_profit: Number(row.gross_service_profit),
      total_expenses: Number(row.total_expenses),
      net_profit: Number(row.net_team_profit)
    }));
  } catch (error) {
    console.error("SQL Error in fetchTeamFinancialAnalytics:", error.message);
    throw error;
  }
};

// ✅ Team Performance & Productivity Fetcher (Report ID 27)
const fetchTeamPerformanceAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      WITH team_capacity AS (
        -- Step 1: Count active members per team
        SELECT team_id, COUNT(staff_id) AS active_members
        FROM team_members
        WHERE is_active = true
        GROUP BY team_id
      ),
      team_services AS (
        -- Step 2: Calculate Volume and Turnaround Time (TAT) in hours
        SELECT 
          t.id AS team_id,
          COUNT(DISTINCT se.id) AS total_services,
          ROUND(AVG(GREATEST(0, EXTRACT(EPOCH FROM (strak.updated_at - se.created_at)) / 3600))::numeric, 1) AS avg_tat_hours
        FROM teams t
        JOIN team_members tm ON t.id = tm.team_id
        JOIN service_entries se ON tm.staff_id = se.staff_id
        JOIN service_tracking strak ON se.id = strak.service_entry_id
        WHERE ($1::int IS NULL OR t.centre_id = $1::int)
          AND se.created_at::date >= $2
          AND se.created_at::date <= $3
          AND LOWER(strak.status) IN ('completed', 'paid', 'delivered')
        GROUP BY t.id
      ),
      team_ratings AS (
        -- Step 3: Calculate Average Customer Rating from Reviews
        SELECT 
          t.id AS team_id,
          ROUND(AVG(sr.service_rating)::numeric, 1) AS avg_rating
        FROM teams t
        JOIN team_members tm ON t.id = tm.team_id
        JOIN service_reviews sr ON tm.staff_id = sr.staff_id
        WHERE ($1::int IS NULL OR t.centre_id = $1::int)
          AND sr.submitted_at::date >= $2
          AND sr.submitted_at::date <= $3
        GROUP BY t.id
      )
      -- Step 4: Combine it all into a master scoreboard
      SELECT 
        t.name AS team_name,
        COALESCE(tc.active_members, 0) AS active_members,
        COALESCE(ts.total_services, 0) AS total_services,
        COALESCE(ts.avg_tat_hours, 0) AS avg_tat_hours,
        COALESCE(tr.avg_rating, 0) AS avg_rating
      FROM teams t
      LEFT JOIN team_capacity tc ON t.id = tc.team_id
      LEFT JOIN team_services ts ON t.id = ts.team_id
      LEFT JOIN team_ratings tr ON t.id = tr.team_id
      WHERE ($1::int IS NULL OR t.centre_id = $1::int)
        -- Only show teams that exist and have members or activity
        AND (tc.active_members > 0 OR ts.total_services > 0)
      ORDER BY ts.total_services DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      team_name: row.team_name,
      active_members: Number(row.active_members),
      total_services: Number(row.total_services),
      avg_tat_hours: Number(row.avg_tat_hours),
      avg_rating: Number(row.avg_rating)
    }));
  } catch (error) {
    console.error("SQL Error in fetchTeamPerformanceAnalytics:", error.message);
    throw error;
  }
};

// ✅ Team Contribution Fetcher (Report ID 28)
const fetchTeamContributionAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        t.name AS team_name,
        st.name AS staff_name,
        COALESCE(st.role, 'staff') AS role,
        COUNT(se.id) AS services_completed,
        COALESCE(SUM(se.total_charges), 0) AS revenue_generated,
        COALESCE(SUM(se.service_charges), 0) AS gross_profit
      FROM teams t
      JOIN team_members tm ON t.id = tm.team_id
      JOIN staff st ON tm.staff_id = st.id
      -- 👇 LEFT JOIN ensures staff with 0 completed services still appear on the report!
      LEFT JOIN service_entries se ON st.id = se.staff_id 
        AND se.created_at::date >= $2 
        AND se.created_at::date <= $3 
        AND se.status = 'completed'
      WHERE ($1::int IS NULL OR t.centre_id = $1::int)
        AND tm.is_active = true
      GROUP BY t.id, t.name, st.id, st.name, st.role
      -- Sort alphabetically by team, then rank staff by how much profit they made!
      ORDER BY t.name ASC, gross_profit DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      team_name: row.team_name,
      staff_name: row.staff_name,
      role: row.role,
      services_completed: Number(row.services_completed),
      revenue_generated: Number(row.revenue_generated),
      gross_profit: Number(row.gross_profit)
    }));
  } catch (error) {
    console.error("SQL Error in fetchTeamContributionAnalytics:", error.message);
    throw error;
  }
};

// ✅ Centre Comparison Fetcher (Report ID 29)
const fetchCentreComparisonAnalytics = async (client, dates) => {
  try {
    const res = await client.query(`
      WITH centre_services AS (
        SELECT 
          st.centre_id,
          COUNT(se.id) as total_services,
          COALESCE(SUM(se.total_charges), 0) as total_revenue,
          COALESCE(SUM(se.service_charges), 0) as gross_profit
        FROM service_entries se
        JOIN staff st ON se.staff_id = st.id
        WHERE se.created_at::date >= $1 AND se.created_at::date <= $2
          AND se.status = 'completed'
        GROUP BY st.centre_id
      ),
      centre_expenses AS (
        SELECT 
          centre_id,
          COALESCE(SUM(amount), 0) as total_expenses
        FROM expenses
        WHERE expense_date >= $1 AND expense_date <= $2
          AND status IN ('approved', 'auto_approved')
          AND (is_reversal IS NULL OR is_reversal = FALSE)
        GROUP BY centre_id
      ),
      centre_staff AS (
        SELECT centre_id, COUNT(id) as active_staff
        FROM staff
        WHERE status = 'Active'
        GROUP BY centre_id
      )
      SELECT 
        c.id as centre_id,
        c.name as centre_name,
        COALESCE(cs.total_services, 0) as total_services,
        COALESCE(cs.total_revenue, 0) as total_revenue,
        COALESCE(cs.gross_profit, 0) as gross_profit,
        COALESCE(ce.total_expenses, 0) as total_expenses,
        (COALESCE(cs.gross_profit, 0) - COALESCE(ce.total_expenses, 0)) as net_profit,
        COALESCE(cst.active_staff, 0) as active_staff
      FROM centres c
      LEFT JOIN centre_services cs ON c.id = cs.centre_id
      LEFT JOIN centre_expenses ce ON c.id = ce.centre_id
      LEFT JOIN centre_staff cst ON c.id = cst.centre_id
      ORDER BY net_profit DESC
    `, [dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      centre_name: row.centre_name,
      total_services: Number(row.total_services),
      total_revenue: Number(row.total_revenue),
      gross_profit: Number(row.gross_profit),
      total_expenses: Number(row.total_expenses),
      net_profit: Number(row.net_profit),
      active_staff: Number(row.active_staff)
    }));
  } catch (error) {
    console.error("SQL Error in fetchCentreComparisonAnalytics:", error.message);
    throw error;
  }
};

// ✅ Revenue by Centre Fetcher (Report ID 30)
const fetchRevenueByCentreAnalytics = async (client, dates) => {
  try {
    // 1. Overall Summary by Centre
    const summary = await client.query(`
      SELECT 
        c.id, c.name as centre_name, 
        COUNT(se.id) as total_services,
        COALESCE(SUM(se.total_charges), 0) as total_revenue,
        COALESCE(SUM(se.department_charges), 0) as total_dept_charges,
        COALESCE(SUM(se.service_charges), 0) as gross_profit
      FROM centres c
      LEFT JOIN staff st ON c.id = st.centre_id
      LEFT JOIN service_entries se ON st.id = se.staff_id 
        AND se.created_at::date >= $1 AND se.created_at::date <= $2 
        AND se.status = 'completed'
      GROUP BY c.id, c.name
      ORDER BY total_revenue DESC
    `, [dates.fromDate, dates.toDate]);

    // 2. Daily Trend Breakdown (For the Line Chart)
    const trend = await client.query(`
      SELECT 
        c.name as centre_name, 
        se.created_at::date as date, 
        COALESCE(SUM(se.total_charges), 0) as daily_revenue
      FROM centres c
      JOIN staff st ON c.id = st.centre_id
      JOIN service_entries se ON st.id = se.staff_id 
      WHERE se.created_at::date >= $1 AND se.created_at::date <= $2 
        AND se.status = 'completed'
      GROUP BY c.name, se.created_at::date
      ORDER BY se.created_at::date ASC
    `, [dates.fromDate, dates.toDate]);

    return {
      summary: summary.rows.map(r => ({
        centre_name: r.centre_name,
        total_services: Number(r.total_services),
        total_revenue: Number(r.total_revenue),
        total_dept_charges: Number(r.total_dept_charges),
        gross_profit: Number(r.gross_profit)
      })),
      trend: trend.rows.map(r => ({
        centre_name: r.centre_name,
        date: r.date,
        revenue: Number(r.daily_revenue)
      }))
    };
  } catch (error) {
    console.error("SQL Error in fetchRevenueByCentreAnalytics:", error.message);
    throw error;
  }
};

// ✅ Profit by Centre Fetcher (Report ID 31)
const fetchProfitByCentreAnalytics = async (client, dates) => {
  try {
    // 1. Overall Profit Summary by Centre
    const summary = await client.query(`
      WITH rev AS (
        SELECT st.centre_id, COALESCE(SUM(se.service_charges), 0) as gross_profit
        FROM service_entries se
        JOIN staff st ON se.staff_id = st.id
        WHERE se.created_at::date >= $1 AND se.created_at::date <= $2 AND se.status = 'completed'
        GROUP BY st.centre_id
      ),
      exp AS (
        SELECT centre_id, COALESCE(SUM(amount), 0) as total_expenses
        FROM expenses
        WHERE expense_date >= $1 AND expense_date <= $2
          AND status IN ('approved', 'auto_approved') AND (is_reversal IS NULL OR is_reversal = FALSE)
        GROUP BY centre_id
      )
      SELECT 
        c.id, c.name as centre_name,
        COALESCE(r.gross_profit, 0) as gross_profit,
        COALESCE(e.total_expenses, 0) as total_expenses,
        (COALESCE(r.gross_profit, 0) - COALESCE(e.total_expenses, 0)) as net_profit
      FROM centres c
      LEFT JOIN rev r ON c.id = r.centre_id
      LEFT JOIN exp e ON c.id = e.centre_id
      ORDER BY net_profit DESC
    `, [dates.fromDate, dates.toDate]);

    // 2. Daily Profit Trend (Revenue minus Expenses per day, per centre)
    const trend = await client.query(`
      WITH daily_data AS (
        SELECT st.centre_id, se.created_at::date as date, SUM(se.service_charges) as profit, 0 as expense
        FROM service_entries se
        JOIN staff st ON se.staff_id = st.id
        WHERE se.created_at::date >= $1 AND se.created_at::date <= $2 AND se.status = 'completed'
        GROUP BY st.centre_id, se.created_at::date
        UNION ALL
        SELECT centre_id, expense_date as date, 0 as profit, SUM(amount) as expense
        FROM expenses
        WHERE expense_date >= $1 AND expense_date <= $2 AND status IN ('approved', 'auto_approved') AND (is_reversal IS NULL OR is_reversal = FALSE)
        GROUP BY centre_id, expense_date
      )
      SELECT 
        c.name as centre_name,
        d.date,
        SUM(d.profit - d.expense) as daily_net_profit
      FROM daily_data d
      JOIN centres c ON d.centre_id = c.id
      GROUP BY c.name, d.date
      ORDER BY d.date ASC
    `, [dates.fromDate, dates.toDate]);

    return {
      summary: summary.rows.map(r => ({
        centre_name: r.centre_name,
        gross_profit: Number(r.gross_profit),
        total_expenses: Number(r.total_expenses),
        net_profit: Number(r.net_profit)
      })),
      trend: trend.rows.map(r => ({
        centre_name: r.centre_name,
        date: r.date,
        daily_net_profit: Number(r.daily_net_profit)
      }))
    };
  } catch (error) {
    console.error("SQL Error in fetchProfitByCentreAnalytics:", error.message);
    throw error;
  }
};

// ✅ Attendance by Centre Fetcher (Report ID 32)
const fetchAttendanceByCentreAnalytics = async (client, dates) => {
  try {
    const res = await client.query(`
      WITH staff_counts AS (
        SELECT centre_id, COUNT(id) as total_staff 
        FROM staff WHERE status = 'Active' 
        GROUP BY centre_id
      ),
      att_stats AS (
        SELECT 
          s.centre_id,
          COUNT(a.id) FILTER (WHERE a.status IN ('present', 'half_day')) as present_days,
          COUNT(a.id) FILTER (WHERE a.status = 'absent') as absent_days,
          SUM(COALESCE(a.late_minutes, 0)) as total_late_mins
        FROM attendance a
        JOIN staff s ON a.staff_id = s.id
        WHERE a.date >= $1 AND a.date <= $2
        GROUP BY s.centre_id
      )
      SELECT 
        c.name as centre_name,
        COALESCE(sc.total_staff, 0) as total_staff,
        COALESCE(ast.present_days, 0) as present_days,
        COALESCE(ast.absent_days, 0) as absent_days,
        COALESCE(ast.total_late_mins, 0) as late_mins
      FROM centres c
      LEFT JOIN staff_counts sc ON c.id = sc.centre_id
      LEFT JOIN att_stats ast ON c.id = ast.centre_id
      ORDER BY present_days DESC
    `, [dates.fromDate, dates.toDate]);

    return res.rows.map(r => ({
      centre_name: r.centre_name,
      total_staff: Number(r.total_staff),
      present_days: Number(r.present_days),
      absent_days: Number(r.absent_days),
      late_mins: Number(r.late_mins)
    }));
  } catch (error) {
    console.error("SQL Error in fetchAttendanceByCentreAnalytics:", error.message);
    throw error;
  }
};

// ✅ Service Comparison Fetcher (Report ID 33)
const fetchServiceComparisonAnalytics = async (client, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        c.name as centre_name,
        COALESCE(srv.name, 'Uncategorized') as service_category,
        COUNT(se.id) as volume,
        COALESCE(SUM(se.total_charges), 0) as revenue,
        COALESCE(SUM(se.service_charges), 0) as service_charges
      FROM service_entries se
      JOIN staff st ON se.staff_id = st.id
      JOIN centres c ON st.centre_id = c.id
      LEFT JOIN services srv ON se.category_id = srv.id
      WHERE se.created_at::date >= $1 AND se.created_at::date <= $2 AND se.status = 'completed'
      GROUP BY c.name, srv.name
      ORDER BY c.name, volume DESC
    `, [dates.fromDate, dates.toDate]);

    return res.rows.map(r => ({
      centre_name: r.centre_name,
      service_category: r.service_category,
      volume: Number(r.volume),
      revenue: Number(r.revenue),
      service_charges: Number(r.service_charges)
    }));
  } catch (error) {
    console.error("SQL Error in fetchServiceComparisonAnalytics:", error.message);
    throw error;
  }
};

// ✅ Salary Advance Fetcher (Report ID 34)
const fetchSalaryAdvanceAnalytics = async (client, centreId, dates) => {
  try {
    const res = await client.query(`
      SELECT 
        st.name as staff_name,
        e.expense_date as date_given,
        COALESCE(e.amount, 0) as amount_given,
        -- Note: If you add a 'recovered' column or join with salaries later, update these two lines:
        0 as amount_recovered, 
        COALESCE(e.amount, 0) as pending_balance,
        e.status
      FROM expenses e
      JOIN staff st ON e.staff_id = st.id
      WHERE ($1::int IS NULL OR e.centre_id = $1::int) 
        AND (e.category_id = 2 OR e.category = 'Salary Advance')
        AND e.expense_date >= $2 
        AND e.expense_date <= $3
        AND e.status IN ('approved', 'auto_approved')
        AND (e.is_reversal IS NULL OR e.is_reversal = FALSE)
      ORDER BY e.expense_date DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    return res.rows.map(row => ({
      staff_name: row.staff_name,
      date_given: new Date(row.date_given).toISOString(),
      amount_given: Number(row.amount_given),
      amount_recovered: Number(row.amount_recovered),
      pending_balance: Number(row.pending_balance),
      status: row.status ? row.status.toLowerCase() : 'pending'
    }));
  } catch (error) {
    console.error("SQL Error in fetchSalaryAdvanceAnalytics:", error.message);
    throw error;
  }
};

// ✅ Returning Customers Fetcher (Lifetime Value & Loyalty)
const fetchRepeatCustomersAnalytics = async (client, centreId, dates) => {
  try {
    console.log(`[API] Fetching Repeat Customers for Centre ${centreId} from ${dates.fromDate} to ${dates.toDate}`);

    const res = await client.query(`
      -- Step 1: Clean and standardize all phone numbers to exactly 10 digits!
      WITH normalized_entries AS (
        SELECT 
          se.id,
          se.created_at,
          se.total_charges,
          COALESCE(se.customer_name, 'Anonymous') as customer_name,
          -- 👇 Strips all spaces, +91, hyphens, and grabs just the core 10 digits
          RIGHT(REGEXP_REPLACE(se.phone, '[^0-9]', '', 'g'), 10) as norm_phone,
          st.centre_id
        FROM service_entries se
        JOIN staff st ON se.staff_id = st.id
        WHERE se.phone IS NOT NULL AND TRIM(se.phone) != ''
          AND ($1::int IS NULL OR st.centre_id = $1::int)
          AND se.created_at::date <= $3
      ),
      -- Step 2: Find anyone who visited during the selected date range
      period_customers AS (
        SELECT DISTINCT norm_phone
        FROM normalized_entries
        WHERE created_at::date >= $2
      ),
      -- Step 3: Calculate their complete lifetime stats
      lifetime_stats AS (
        SELECT 
          norm_phone as phone,
          MAX(customer_name) as customer_name,
          COUNT(id) as lifetime_visits,
          COALESCE(SUM(total_charges), 0) as lifetime_spent,
          MIN(created_at) as first_visit,
          MAX(created_at) as latest_visit
        FROM normalized_entries
        WHERE norm_phone IN (SELECT norm_phone FROM period_customers)
        GROUP BY norm_phone
      )
      -- Step 4: Keep only those with > 1 service entry
      SELECT 
        ls.*,
        CASE WHEN c.id IS NOT NULL THEN true ELSE false END as is_registered
      FROM lifetime_stats ls
      -- 👇 Make sure we also normalize the Customer table phone numbers for the join!
      LEFT JOIN customers c ON RIGHT(REGEXP_REPLACE(c.primary_phone, '[^0-9]', '', 'g'), 10) = ls.phone
      WHERE ls.lifetime_visits > 1
      ORDER BY ls.lifetime_visits DESC, ls.lifetime_spent DESC
    `, [centreId, dates.fromDate, dates.toDate]);

    console.log(`[API] Found ${res.rows.length} Repeat Customers.`);

    return res.rows.map(row => ({
      phone: row.phone,
      customer_name: row.customer_name,
      lifetime_visits: Number(row.lifetime_visits),
      lifetime_spent: Number(row.lifetime_spent),
      first_visit: new Date(row.first_visit).toISOString(),
      latest_visit: new Date(row.latest_visit).toISOString(),
      is_registered: row.is_registered === true
    }));
  } catch (error) {
    console.error("SQL Error in fetchRepeatCustomersAnalytics:", error.message);
    throw error;
  }
};

// ==========================================
// LAYER 2: CALCULATE LAYER (FINANCIAL MATH)
// ==========================================

const calculateFinancialMetrics = (raw) => {
  const today = {
    revenueCollected: Number(raw.todayRev.revenue_collected), // billed (kept for the profit maths)
    amountReceived: Number(raw.periodReceived?.amount_received || 0), // money in, as on the Accounting page
    departmentCharges: Number(raw.todayRev.department_charges),
    grossProfit: Number(raw.todayRev.gross_profit),
    operatingExpenses: Number(raw.todayOpEx.operating_expenses),
  };
  today.netProfit = today.grossProfit - today.operatingExpenses;

  const monthly = {
    revenueCollected: new Array(12).fill(0),
    departmentCharges: new Array(12).fill(0), 
    grossProfit: new Array(12).fill(0),
    operatingExpenses: new Array(12).fill(0),
    netProfit: new Array(12).fill(0)
  };

  raw.monthlyRev.forEach(row => {
    const m = parseInt(row.month_num) - 1;
    monthly.revenueCollected[m] = Number(row.revenue_collected);
    monthly.departmentCharges[m] = Number(row.department_charges);
    monthly.grossProfit[m] = Number(row.gross_profit);
  });

  raw.monthlyOpEx.forEach(row => {
    const m = parseInt(row.month_num) - 1;
    monthly.operatingExpenses[m] = Number(row.operating_expenses);
  });

  for (let i = 0; i < 12; i++) {
    monthly.netProfit[i] = monthly.grossProfit[i] - monthly.operatingExpenses[i];
  }

  // --- NEW: Calculate Dynamic Period Trend ---
  const periodTrendMap = {};
  
  if (raw.periodRev) {
    raw.periodRev.forEach(r => {
      periodTrendMap[r.date_label] = { label: r.date_label, revenueCollected: Number(r.revenue_collected), grossProfit: Number(r.gross_profit), operatingExpenses: 0 };
    });
  }
  
  if (raw.periodOpEx) {
    raw.periodOpEx.forEach(r => {
      if (!periodTrendMap[r.date_label]) {
        periodTrendMap[r.date_label] = { label: r.date_label, revenueCollected: 0, grossProfit: 0, operatingExpenses: 0 };
      }
      periodTrendMap[r.date_label].operatingExpenses = Number(r.operating_expenses);
    });
  }

  const periodTrend = Object.values(periodTrendMap).map(day => {
    day.netProfit = day.grossProfit - day.operatingExpenses;
    return day;
  }).sort((a, b) => a.label.localeCompare(b.label)); 
  return { today, monthly, periodTrend }; 

};

// ==========================================
// LAYER 3: FORMATTING LAYER (FINANCIAL UI)
// ==========================================

const buildFinancialSummary = (metrics) => {
  return {
    summary: { today: metrics.today }, 
    monthlyTrend: {
      revenueCollected: metrics.monthly.revenueCollected,
      grossProfit: metrics.monthly.grossProfit,
      operatingExpenses: metrics.monthly.operatingExpenses,
      netProfit: metrics.monthly.netProfit
    },
    periodTrend: metrics.periodTrend // <--- Add this!
  };
};

// ==========================================
// LAYER 4: PRESENTATION LAYER (DASHBOARD BUILDERS)
// ==========================================

const buildDashboardStats = (analytics) => {
  const totalStaff = Number(analytics.staff.staff.total_staff);
  const presentToday = Number(analytics.staff.staff.present_today);

  let cashInHand = 0, bankBalance = 0, digitalBalance = 0, totalWalletBalance = 0;
  analytics.wallets.forEach(w => {
    const bal = Number(w.total_balance);
    totalWalletBalance += bal;
    if (w.wallet_type === 'cash') cashInHand += bal;
    else if (w.wallet_type === 'bank') bankBalance += bal;
    else digitalBalance += bal;
  });

  return {
    totalStaff,
    presentToday,
    attendanceRate: totalStaff > 0 ? Math.round((presentToday / totalStaff) * 100) : 0,
    pendingLeaves: Number(analytics.hr.pending_leaves),
    salaryPending: Number(analytics.hr.pending_salaries),
    
    pendingServices: Number(analytics.services.pending_services),
    servicesCompleted: Number(analytics.services.completed_services),
    averageOrderValue: Math.round(Number(analytics.services.avg_order_value)),
    
    todayRevenueCollected: analytics.financials.summary.today.revenueCollected, // billed
    todayAmountReceived: analytics.financials.summary.today.amountReceived,
    todayDepartmentCharges: analytics.financials.summary.today.departmentCharges,
    todayGrossProfit: analytics.financials.summary.today.grossProfit,
    todayOperatingExpenses: analytics.financials.summary.today.operatingExpenses,
    todayNetProfit: analytics.financials.summary.today.netProfit,
    
    pendingPayments: Number(analytics.activity.pendingPayments.count),
    pendingPaymentsTotal: Number(analytics.activity.pendingPayments.total_pending),
    
    cashInHand,
    bankBalance,
    digitalBalance,
    totalWalletBalance
  };
};

const buildDashboardCharts = (analytics) => ({
  attendanceTrend: analytics.staff.attendance,
  serviceStatus: {
    pending: Number(analytics.services.pending_services),
    completed: Number(analytics.services.completed_services),
    in_progress: Number(analytics.services.in_progress_services),
    delayed: Number(analytics.services.delayed_services)
  },
  financialTrend: analytics.financials.monthlyTrend 
});

const buildDashboardLists = (analytics) => ({
  topStaff: analytics.staff.performance,
  wallets: analytics.wallets,
  recentTransactions: analytics.activity.transactions.map(t => ({
    ...t,
    localTime: new Date(t.created_at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })
  }))
});

const buildDashboardAlerts = (analytics) => ({
  yesterdayClosing: analytics.activity.closing
});

const buildDashboardResponse = (analytics) => {
  return {
    stats: buildDashboardStats(analytics),
    customerSatisfaction: {
      count: Number(analytics.customer.review_count),
      rating: Number(analytics.customer.avg_rating).toFixed(1)
    },
    charts: buildDashboardCharts(analytics),
    lists: buildDashboardLists(analytics),
    alerts: buildDashboardAlerts(analytics),
    targets: analytics.targets,
    // Period-aware block used by the dashboard's period dropdown
    period: analytics.period
  };
};

// ==========================================
// MAIN EXPORT
// ==========================================

export const getDashboardAnalytics = async (centreId, filters = {}) => {
  const dates = getDateContext();
  const period = resolvePeriod(filters, dates);
  dates.periodFrom = period.from;
  dates.periodTo = period.to;
  const client = await pool.connect();

  try {
    // 1. FETCH LAYER
    const [staff, hr, services, rawFinancials, wallets, customer, activity, targets] = await Promise.all([
      fetchStaffAnalytics(client, centreId, dates, { activeOnly: true }),
      fetchHRAnalytics(client, centreId, dates),
      fetchServiceAnalytics(client, centreId, dates),
      fetchFinancialAnalytics(client, centreId, dates),
      fetchWalletAnalytics(client, centreId),
      fetchCustomerAnalytics(client, centreId, dates),
      fetchActivityAnalytics(client, centreId, dates),
      fetchStaffTargets(client, centreId)
    ]);

    const [periodTotals, periodSeries, previousTotals] = await Promise.all([
      fetchPeriodTotals(client, centreId, period.from, period.to),
      fetchPeriodSeries(client, centreId, period),
      period.compare ? fetchPeriodTotals(client, centreId, period.compare.from, period.compare.to) : Promise.resolve(null)
    ]);

    // 2. CALCULATE LAYER
    const financialMetrics = calculateFinancialMetrics(rawFinancials);

    // 3. FORMAT LAYER
    const financials = buildFinancialSummary(financialMetrics);

    // 4. MASTER ANALYTICS OBJECT
    const analytics = {
      staff,
      hr,
      services,
      financials,
      wallets,
      customer,
      activity,
      targets,
      period: {
        from: period.from,
        to: period.to,
        days: period.days,
        bucket: period.bucket,
        totals: periodTotals,
        series: periodSeries,
        compare: period.compare ? { from: period.compare.from, to: period.compare.to, totals: previousTotals } : null
      }
    };

    // 5. PRESENTATION BUILDER
    return buildDashboardResponse(analytics);
    
    // Future builders can easily be added here:
    // return buildMobileResponse(analytics);
    // return buildReportsResponse(analytics);

  } catch (error) {
    console.error("Dashboard Data Aggregation Error:", error);
    throw error;
  } finally {
    client.release();
  }
};

// ==========================================
// MORE CENTRE REPORTS (superadmin; every centre side by side)
// ==========================================

// Report 36: Expenses by Centre: total, count and biggest category per centre
const fetchExpensesByCentreAnalytics = async (client, dates) => {
  const res = await client.query(`
    WITH exp AS (
      SELECT e.centre_id, COALESCE(NULLIF(e.category, ''), 'Uncategorised') AS category, SUM(e.amount) AS amount, COUNT(*) AS entries
        FROM expenses e
       WHERE e.expense_date >= $1 AND e.expense_date <= $2
         AND e.status IN ('approved', 'auto_approved')
         AND (e.is_reversal IS NULL OR e.is_reversal = FALSE)
       GROUP BY e.centre_id, 2
    ),
    ranked AS (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY centre_id ORDER BY amount DESC) AS rn FROM exp
    )
    SELECT c.name AS centre_name,
           COALESCE(SUM(x.amount), 0) AS total_expenses,
           COALESCE(SUM(x.entries), 0) AS entries,
           MAX(x.category) FILTER (WHERE x.rn = 1) AS top_category,
           COALESCE(MAX(x.amount) FILTER (WHERE x.rn = 1), 0) AS top_category_amount
      FROM centres c
      LEFT JOIN ranked x ON x.centre_id = c.id
     GROUP BY c.id, c.name
     ORDER BY total_expenses DESC
  `, [dates.fromDate, dates.toDate]);
  return res.rows.map(r => ({
    centre_name: r.centre_name,
    total_expenses: Number(r.total_expenses),
    entries: Number(r.entries),
    top_category: r.top_category || '-',
    top_category_amount: Number(r.top_category_amount),
  }));
};

// Report 37: Pending Collections by Centre: unpaid balances on entries made in the period
const fetchPendingByCentreAnalytics = async (client, dates) => {
  const res = await client.query(`
    WITH due AS (
      SELECT st.centre_id, se.id, se.phone,
             se.total_charges - COALESCE(p.paid_amount, 0) AS balance_due
        FROM service_entries se
        JOIN staff st ON st.id = se.staff_id
        LEFT JOIN (
          SELECT service_entry_id, SUM(amount) AS paid_amount
            FROM payments
           WHERE status = 'received' AND (is_reversal IS NULL OR is_reversal = FALSE)
           GROUP BY service_entry_id
        ) p ON p.service_entry_id = se.id
       WHERE se.created_at::date >= $1 AND se.created_at::date <= $2
    )
    SELECT c.name AS centre_name,
           COUNT(d.id) FILTER (WHERE d.balance_due > 0) AS pending_entries,
           COUNT(DISTINCT d.phone) FILTER (WHERE d.balance_due > 0) AS pending_customers,
           COALESCE(SUM(d.balance_due) FILTER (WHERE d.balance_due > 0), 0) AS total_due,
           COALESCE(MAX(d.balance_due) FILTER (WHERE d.balance_due > 0), 0) AS largest_due
      FROM centres c
      LEFT JOIN due d ON d.centre_id = c.id
     GROUP BY c.id, c.name
     ORDER BY total_due DESC
  `, [dates.fromDate, dates.toDate]);
  return res.rows.map(r => ({
    centre_name: r.centre_name,
    pending_entries: Number(r.pending_entries),
    pending_customers: Number(r.pending_customers),
    total_due: Number(r.total_due),
    largest_due: Math.max(0, Number(r.largest_due)),
  }));
};

// Report 38: Staff Productivity by Centre: what each working staff member brings in
const fetchStaffProductivityByCentreAnalytics = async (client, dates) => {
  const res = await client.query(`
    WITH work AS (
      SELECT st.centre_id, se.staff_id, COUNT(se.id) AS services,
             COALESCE(SUM(se.total_charges), 0) AS revenue,
             COALESCE(SUM(se.service_charges), 0) AS service_charges
        FROM service_entries se
        JOIN staff st ON st.id = se.staff_id
       WHERE se.created_at::date >= $1 AND se.created_at::date <= $2 AND se.status = 'completed'
       GROUP BY st.centre_id, se.staff_id
    ),
    days AS (
      SELECT s.centre_id, COUNT(*) AS staff_days
        FROM attendance a JOIN staff s ON s.id = a.staff_id
       WHERE a.date >= $1 AND a.date <= $2 AND a.status IN ('present', 'half_day')
       GROUP BY s.centre_id
    )
    SELECT c.name AS centre_name,
           COUNT(w.staff_id) AS working_staff,
           COALESCE(SUM(w.services), 0) AS services,
           COALESCE(SUM(w.revenue), 0) AS revenue,
           COALESCE(SUM(w.service_charges), 0) AS service_charges,
           COALESCE(MAX(d.staff_days), 0) AS staff_days
      FROM centres c
      LEFT JOIN work w ON w.centre_id = c.id
      LEFT JOIN days d ON d.centre_id = c.id
     GROUP BY c.id, c.name
     ORDER BY service_charges DESC
  `, [dates.fromDate, dates.toDate]);
  return res.rows.map(r => {
    const staff = Number(r.working_staff);
    const days = Number(r.staff_days);
    const services = Number(r.services);
    const charges = Number(r.service_charges);
    return {
      centre_name: r.centre_name,
      working_staff: staff,
      services,
      revenue: Number(r.revenue),
      service_charges: charges,
      services_per_staff: staff ? Math.round((services / staff) * 10) / 10 : 0,
      service_charges_per_staff: staff ? Math.round(charges / staff) : 0,
      services_per_staff_day: days ? Math.round((services / days) * 10) / 10 : 0,
    };
  });
};

// Report 39: Customers by Centre: people served, new vs returning to that centre
const fetchCustomersByCentreAnalytics = async (client, dates) => {
  const res = await client.query(`
    WITH visits AS (
      SELECT st.centre_id, se.phone, COUNT(se.id) AS services, COALESCE(SUM(se.total_charges), 0) AS spent
        FROM service_entries se
        JOIN staff st ON st.id = se.staff_id
       WHERE se.created_at::date >= $1 AND se.created_at::date <= $2
         AND se.phone IS NOT NULL AND se.phone <> ''
       GROUP BY st.centre_id, se.phone
    ),
    earlier AS (
      SELECT DISTINCT st.centre_id, se.phone
        FROM service_entries se
        JOIN staff st ON st.id = se.staff_id
       WHERE se.created_at::date < $1 AND se.phone IS NOT NULL AND se.phone <> ''
    )
    SELECT c.name AS centre_name,
           COUNT(v.phone) AS customers,
           COUNT(v.phone) FILTER (WHERE e.phone IS NULL) AS new_customers,
           COUNT(v.phone) FILTER (WHERE e.phone IS NOT NULL) AS returning_customers,
           COALESCE(SUM(v.services), 0) AS services,
           COALESCE(SUM(v.spent), 0) AS spent
      FROM centres c
      LEFT JOIN visits v ON v.centre_id = c.id
      LEFT JOIN earlier e ON e.centre_id = v.centre_id AND e.phone = v.phone
     GROUP BY c.id, c.name
     ORDER BY customers DESC
  `, [dates.fromDate, dates.toDate]);
  return res.rows.map(r => {
    const customers = Number(r.customers);
    return {
      centre_name: r.centre_name,
      customers,
      new_customers: Number(r.new_customers),
      returning_customers: Number(r.returning_customers),
      services: Number(r.services),
      avg_spend: customers ? Math.round(Number(r.spent) / customers) : 0,
    };
  });
};

// ==========================================
// STAFF COMPARISON (two people side by side)
// ==========================================

// Same period rules as the reports ("monthly" = this month so far, etc.)
export const resolveReportDates = ({ period, fromDate, toDate }) => {
  let to = toYMD(toDate) || todayIST();
  let from = toYMD(fromDate);
  if (!from) {
    const [y, m] = to.split("-").map(Number);
    if (period === "weekly") from = addDays(to, -6);
    else if (period === "monthly") from = `${to.slice(0, 7)}-01`;
    else if (period === "quarterly") from = `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;
    else if (period === "yearly") from = `${y}-01-01`;
    else from = to;
  }
  if (from > to) [from, to] = [to, from];
  return { fromDate: from, toDate: to };
};

/** Everything the comparison shows for one staff member over the period. */
const fetchStaffCompareProfile = async (client, staffId, dates) => {
  const p = [staffId, dates.fromDate, dates.toDate];
  const [who, totals, top, speed, att, daily, badges, badgeTotals] = await Promise.all([
    client.query(`SELECT s.id, s.name, COALESCE(s.role, 'staff') AS role, s.status, c.name AS centre_name, s.centre_id
                     FROM staff s LEFT JOIN centres c ON c.id = s.centre_id WHERE s.id = $1`, [staffId]),
    client.query(`
      SELECT COUNT(*) FILTER (WHERE se.status = 'completed') AS completed,
             COUNT(*) AS entries,
             COALESCE(SUM(se.total_charges) FILTER (WHERE se.status = 'completed'), 0) AS revenue,
             COALESCE(SUM(se.service_charges) FILTER (WHERE se.status = 'completed'), 0) AS service_charges,
             COALESCE(SUM(se.department_charges) FILTER (WHERE se.status = 'completed'), 0) AS department_charges,
             COUNT(DISTINCT se.phone) FILTER (WHERE se.phone IS NOT NULL AND se.phone <> '') AS customers
        FROM service_entries se
       WHERE se.staff_id = $1 AND se.created_at::date >= $2 AND se.created_at::date <= $3`, p),
    client.query(`
      SELECT CASE WHEN sub.name IS NOT NULL THEN srv.name || ' - ' || sub.name
                  ELSE COALESCE(srv.name, 'Uncategorised') END AS service_name,
             COUNT(se.id) AS count,
             COALESCE(SUM(se.service_charges), 0) AS service_charges
        FROM service_entries se
        LEFT JOIN services srv ON srv.id = se.category_id
        LEFT JOIN subcategories sub ON sub.id = se.subcategory_id
       WHERE se.staff_id = $1 AND se.created_at::date >= $2 AND se.created_at::date <= $3 AND se.status = 'completed'
       GROUP BY 1 ORDER BY count DESC, service_charges DESC LIMIT 5`, p),
    // Time from entry to the tracking record being finished, as the Service Time report measures it
    client.query(`
      SELECT COUNT(*) AS tracked,
             ROUND(AVG(GREATEST(0, EXTRACT(EPOCH FROM (t.updated_at - se.created_at)) / 3600))::numeric, 1) AS avg_hours,
             ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY GREATEST(0, EXTRACT(EPOCH FROM (t.updated_at - se.created_at)) / 3600)))::numeric, 1) AS median_hours
        FROM service_entries se
        JOIN service_tracking t ON t.service_entry_id = se.id
       WHERE se.staff_id = $1 AND se.created_at::date >= $2 AND se.created_at::date <= $3
         AND LOWER(t.status) IN ('completed', 'paid', 'delivered')`, p),
    client.query(`
      SELECT COUNT(DISTINCT a.date) FILTER (WHERE a.status = 'present') AS present,
             COUNT(DISTINCT a.date) FILTER (WHERE a.status = 'half_day') AS half_day,
             COUNT(DISTINCT a.date) FILTER (WHERE a.status = 'absent') AS absent,
             COUNT(DISTINCT a.date) FILTER (WHERE COALESCE(a.late_minutes, 0) > 0) AS late_days,
             COALESCE(SUM(a.hours), 0) AS hours
        FROM attendance a
       WHERE a.staff_id = $1 AND a.date >= $2 AND a.date <= $3`, p),
    client.query(`
      SELECT se.created_at::date::text AS date, COUNT(*) AS services, COALESCE(SUM(se.service_charges), 0) AS service_charges
        FROM service_entries se
       WHERE se.staff_id = $1 AND se.created_at::date >= $2 AND se.created_at::date <= $3 AND se.status = 'completed'
       GROUP BY 1 ORDER BY 1`, p),
    // Badges whose week or month started inside the period
    client.query(`
      SELECT badge_key AS key, kind, period_type, period_start::text AS period_start, detail
        FROM staff_badge_awards
       WHERE staff_id = $1 AND period_start >= $2 AND period_start <= $3
       ORDER BY CASE kind WHEN 'crown' THEN 0 ELSE 1 END, period_start DESC`, p).catch(() => ({ rows: [] })),
    client.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE kind = 'crown')::int AS crowns
                     FROM staff_badge_awards WHERE staff_id = $1`, [staffId]).catch(() => ({ rows: [{ total: 0, crowns: 0 }] })),
  ]);

  const person = who.rows[0];
  if (!person) return null;
  const t = totals.rows[0];
  const a = att.rows[0];
  const completed = Number(t.completed);
  const charges = Number(t.service_charges);
  const workedDays = Number(a.present) + Number(a.half_day) * 0.5;

  return {
    staff_id: person.id,
    name: person.name,
    role: person.role,
    status: person.status,
    centre_id: person.centre_id,
    centre_name: person.centre_name || '-',
    services_completed: completed,
    entries: Number(t.entries),
    revenue: Number(t.revenue),
    service_charges: charges,
    department_charges: Number(t.department_charges),
    customers: Number(t.customers),
    avg_charge_per_service: completed ? Math.round(charges / completed) : 0,
    days_worked: workedDays,
    services_per_day: workedDays ? Math.round((completed / workedDays) * 10) / 10 : 0,
    service_charges_per_day: workedDays ? Math.round(charges / workedDays) : 0,
    attendance: {
      present: Number(a.present), half_day: Number(a.half_day), absent: Number(a.absent),
      late_days: Number(a.late_days), hours: Math.round(Number(a.hours) * 10) / 10,
    },
    completion: {
      tracked: Number(speed.rows[0].tracked),
      avg_hours: speed.rows[0].avg_hours == null ? null : Number(speed.rows[0].avg_hours),
      median_hours: speed.rows[0].median_hours == null ? null : Number(speed.rows[0].median_hours),
    },
    top_services: top.rows.map(r => ({ service_name: r.service_name, count: Number(r.count), service_charges: Number(r.service_charges) })),
    daily: daily.rows.map(r => ({ date: r.date, services: Number(r.services), service_charges: Number(r.service_charges) })),
    badges: badges.rows,
    badge_totals: badgeTotals.rows[0] || { total: 0, crowns: 0 },
  };
};

export const getStaffComparison = async ({ staffIds, period, fromDate, toDate }) => {
  const dates = resolveReportDates({ period, fromDate, toDate });
  const client = await pool.connect();
  try {
    const staff = [];
    for (const id of staffIds) staff.push(await fetchStaffCompareProfile(client, id, dates));
    return { metadata: { generatedAt: new Date().toISOString(), period, ...dates }, staff };
  } finally {
    client.release();
  }
};

// ==========================================
// REPORTS EXPORT ORCHESTRATOR
// ==========================================
export const getReportData = async (params) => {
  const { reportIds, targetCentreId, staffId, period, fromDate, toDate } = params;
  const client = await pool.connect();
  
  let finalToDate = toYMD(toDate) || todayIST();
  let finalFromDate = toYMD(fromDate);
 
  if (!finalFromDate) {
    const [y, m] = finalToDate.split("-").map(Number);
    switch (period) {
      case "weekly":
        finalFromDate = addDays(finalToDate, -6); // last 7 days
        break;
      case "monthly":
        finalFromDate = `${finalToDate.slice(0, 7)}-01`;
        break;
      case "quarterly":
        finalFromDate = `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;
        break;
      case "yearly":
        finalFromDate = `${y}-01-01`;
        break;
      case "daily":
      default:
        finalFromDate = finalToDate;
    }
  }
  if (finalFromDate > finalToDate) [finalFromDate, finalToDate] = [finalToDate, finalFromDate];

  // Create a unified payload object to return
  const compiledReport = {
    metadata: {
      generatedAt: new Date().toISOString(),
      period,
      fromDate: finalFromDate, // Use the calculated dates!
      toDate: finalToDate,
      centreId: targetCentreId
    },
    data: {}
  };

  try {
    // 3. Build the 'dates' context object for the V3 Fetchers
    const reportDates = {
      today: finalToDate,
      fromDate: finalFromDate,
      toDate: finalToDate,
      yesterday: addDays(finalToDate, -1),
      sevenDaysAgo: addDays(finalToDate, -6),
      currentYear: Number(finalToDate.slice(0, 4)),
      currentMonthStr: finalToDate.substring(0, 7),
      firstDayOfMonth: `${finalToDate.substring(0, 7)}-01`,
    };

    // 2. Map over requested reports and reuse V3 Fetchers
    let hasFetchedFinancials = false;

    for (const id of reportIds) {
      // Always fetch base financials so the top cards render
      if ([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28].includes(id) && !hasFetchedFinancials) {
        const rawFinancials = await fetchFinancialAnalytics(client, targetCentreId, reportDates);
        compiledReport.data.financials = calculateFinancialMetrics(rawFinancials);
        hasFetchedFinancials = true;
      }

      switch (id) {
        case 5: {
          compiledReport.data.walletSummary = await fetchWalletSummaryAnalytics(client, targetCentreId, reportDates);
          compiledReport.data.wallets = await fetchWalletAnalytics(client, targetCentreId);
          break;
        }
        case 6: {
          compiledReport.data.cashFlow = await fetchCashFlowAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 1:
        case 2: {
          compiledReport.data.wallets = await fetchWalletAnalytics(client, targetCentreId);
          break;
        }
        // ID 7: General Ledger Report
        case 7: {
          compiledReport.data.ledger = await fetchLedgerAnalytics(client, targetCentreId, reportDates);
          break;
        }
        // ID 8: Pending Collections
        case 8: {
          compiledReport.data.pendingCollections = await fetchPendingCollectionsAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 9: {
          // High-level stats for the Top Cards
          compiledReport.data.staff = await fetchStaffAnalytics(client, targetCentreId, reportDates);
          // Detailed list for the Table & Charts
          compiledReport.data.attendanceReport = await fetchDetailedAttendanceAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 10: {
          compiledReport.data.staff = await fetchStaffAnalytics(client, targetCentreId, reportDates);
          compiledReport.data.performanceReport = await fetchPerformanceAnalytics(client, targetCentreId, reportDates);
          break;
        }
        // ID 11: Salary Report
        case 11: {
          compiledReport.data.salaryReport = await fetchSalaryAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 34: {
          compiledReport.data.salaryAdvanceReport = await fetchSalaryAdvanceAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 12: {
          compiledReport.data.incentiveReport = await fetchIncentiveAnalytics(client, targetCentreId, reportDates);
          break;
        }
        // ID 13: Review Report
        case 13: {
          compiledReport.data.reviewReport = await fetchReviewAnalytics(client, targetCentreId, reportDates);
          break;
        }
        // ID 14: Leave Report
        case 14: {
          compiledReport.data.leaveReport = await fetchLeaveAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 3:
        case 15: {
          compiledReport.data.serviceRevenue = await fetchServiceRevenueAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 16: {
          compiledReport.data.serviceProfit = await fetchServiceProfitAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 4: {
          compiledReport.data.expenseReport = await fetchExpenseAnalytics(client, targetCentreId, reportDates);
          compiledReport.data.expenseByWallet = await fetchExpenseByWalletAnalytics(client, targetCentreId, reportDates);
          compiledReport.data.wallets = await fetchWalletAnalytics(client, targetCentreId);
          break;
        }
        case 17: {
          compiledReport.data.pendingServices = await fetchPendingServicesAnalytics(client, targetCentreId, reportDates);
          break;
        }
        // ID 18: Completed Services Report
        case 18: {
          compiledReport.data.serviceOps = await fetchServiceAnalytics(client, targetCentreId, reportDates);
          compiledReport.data.completedServicesReport = await fetchCompletedServicesAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 19: {
          compiledReport.data.staffWiseServices = await fetchStaffWiseServicesAnalytics(client, targetCentreId, reportDates, staffId);
          break;
        }
        case 20: {
          compiledReport.data.serviceTimeReport = await fetchServiceTimeAnalytics(client, targetCentreId, reportDates);
          break;
        }
        // ID 21: Customer Summary Report
        case 21: {
          compiledReport.data.customerSummary = await fetchCustomerSummaryAnalytics(client, targetCentreId, reportDates);
          break;
        }
        // ID 22: New Customers
        case 22: {
          compiledReport.data.newCustomers = await fetchNewCustomersAnalytics(client, targetCentreId, reportDates);
          break;
        }
        // ID 23: Returning Customers (Shifted from 22)
        case 23: {
          compiledReport.data.repeatCustomers = await fetchRepeatCustomersAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 24: {
          compiledReport.data.customerActivity = await fetchCustomerActivityAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 25: {
          compiledReport.data.customerFeedback = await fetchCustomerFeedbackAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 26: {
          compiledReport.data.teamFinancials = await fetchTeamFinancialAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 27: {
          compiledReport.data.teamPerformance = await fetchTeamPerformanceAnalytics(client, targetCentreId, reportDates);
          break;
        }
        // ID 28: Team Contribution
        case 28: {
          compiledReport.data.teamContribution = await fetchTeamContributionAnalytics(client, targetCentreId, reportDates);
          break;
        }
        case 29: {
          compiledReport.data.centreComparison = await fetchCentreComparisonAnalytics(client, reportDates);
          break;
        }
        case 30: {
          compiledReport.data.revenueByCentre = await fetchRevenueByCentreAnalytics(client, reportDates);
          break;
        }
        case 31: {
          compiledReport.data.profitByCentre = await fetchProfitByCentreAnalytics(client, reportDates);
          break;
        }
        case 32: {
          compiledReport.data.attendanceByCentre = await fetchAttendanceByCentreAnalytics(client, reportDates);
          break;
        }
        case 33: {
          compiledReport.data.serviceComparison = await fetchServiceComparisonAnalytics(client, reportDates);
          break;
        }
        case 36: {
          compiledReport.data.expensesByCentre = await fetchExpensesByCentreAnalytics(client, reportDates);
          break;
        }
        case 37: {
          compiledReport.data.pendingByCentre = await fetchPendingByCentreAnalytics(client, reportDates);
          break;
        }
        case 38: {
          compiledReport.data.staffProductivityByCentre = await fetchStaffProductivityByCentreAnalytics(client, reportDates);
          break;
        }
        case 39: {
          compiledReport.data.customersByCentre = await fetchCustomersByCentreAnalytics(client, reportDates);
          break;
        }
        case 40: {
          compiledReport.data.businessSummary = await fetchBusinessSummaryAnalytics(client, targetCentreId, reportDates);
          break;
        }
        default: {
          break;
        }
      }
    }

    return compiledReport;

  } catch (error) {
    console.error("Analytics Service - Report Fetch Error:", error);
    throw error;
  } finally {
    client.release();
  }
};

// ==========================================
// QUICK DASHBOARD METRICS (Today's Live Data)
// ==========================================
export const getQuickMetrics = async (targetCentreId) => {
  const dates = getDateContext();
  const client = await pool.connect();

  // Smart filters for Superadmin "All Centres" vs "Specific Centre"
  const isAll = !targetCentreId || targetCentreId === 'all';

  const params1 = [dates.today];
  const params2 = [dates.today, targetCentreId];
  const paramsC = [targetCentreId];

  try {
    const [finRes, staffTotRes, staffPresRes, srvRes, pendRes] =
      await Promise.all([
        // 1 & 2. Collection, Service Charges & Expenses
        client.query(
          `
          SELECT 
            (
              SELECT COALESCE(SUM(se.total_charges), 0)
              FROM service_entries se
              JOIN staff s ON se.staff_id = s.id
              WHERE se.created_at::date = $1
              ${!isAll ? 'AND s.centre_id = $2' : ''}
            ) AS collection,
            (
              SELECT COALESCE(SUM(se.service_charges), 0)
              FROM service_entries se
              JOIN staff s ON se.staff_id = s.id
              WHERE se.created_at::date = $1
              ${!isAll ? 'AND s.centre_id = $2' : ''}
            ) AS service_charges,
            (
              SELECT COALESCE(SUM(amount), 0)
              FROM expenses
              WHERE expense_date = $1
                AND status IN ('approved', 'auto_approved')
                AND (is_reversal IS NULL OR is_reversal = FALSE)
                ${!isAll ? 'AND centre_id = $2' : ''}
            ) AS expenses
        `,
          isAll ? params1 : params2
        ),
        // 3. Total Active Staff
        client.query(
          `
          SELECT COUNT(*) AS total
          FROM staff s
          WHERE s.status = 'Active'
          ${!isAll ? 'AND s.centre_id = $1' : ''}
        `,
          isAll ? [] : paramsC
        ),

        // 4. Present Staff Today
        client.query(
          `
          SELECT COUNT(DISTINCT a.staff_id) AS present
          FROM attendance a
          JOIN staff s ON a.staff_id = s.id
          WHERE a.date = $1
            AND a.status IN ('present', 'half_day')
            ${!isAll ? 'AND s.centre_id = $2' : ''}
        `,
          isAll ? params1 : params2
        ),

        // 5. Services Created Today
        client.query(
          `
          SELECT COUNT(*) AS count
          FROM service_entries se
          JOIN staff s ON se.staff_id = s.id
          WHERE se.created_at::date = $1
          ${!isAll ? 'AND s.centre_id = $2' : ''}
        `,
          isAll ? params1 : params2
        ),

        // 6. Overall Pending Collection
        client.query(
          `
          SELECT COALESCE(
            SUM(
              se.total_charges - COALESCE(p.paid_amount, 0)
            ),
            0
          ) AS total_pending
          FROM service_entries se
          JOIN staff s
            ON se.staff_id = s.id
          LEFT JOIN (
            SELECT
              service_entry_id,
              SUM(amount) AS paid_amount
            FROM payments
            WHERE status = 'received'
              AND (is_reversal IS NULL OR is_reversal = FALSE)
            GROUP BY service_entry_id
          ) p
            ON p.service_entry_id = se.id

          WHERE se.status != 'completed'
          ${!isAll ? 'AND s.centre_id = $1' : ''}
        `,
          isAll ? [] : paramsC
        ),
      ]);

    const collection = Number(finRes.rows[0].collection);
    const serviceCharges = Number(finRes.rows[0].service_charges);
    const expenses = Number(finRes.rows[0].expenses);

    return {
      collection,
      serviceCharges,
      expenses,
      // ✅ Profit = service charges earned - expenses (not total collection)
      profit: serviceCharges - expenses,

      attendancePresent: Number(staffPresRes.rows[0].present),
      attendanceTotal: Number(staffTotRes.rows[0].total),
      servicesCount: Number(srvRes.rows[0].count),
      pendingAmount: Number(pendRes.rows[0].total_pending),
    };
  } catch (error) {
    console.error('Quick Metrics DB Error:', error);
    throw error;
  } finally {
    client.release();
  }
};