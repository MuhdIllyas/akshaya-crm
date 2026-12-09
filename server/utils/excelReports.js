import ExcelJS from 'exceljs';
import { hourLabel } from './businessSummaryMessage.js';

// Every report's Excel file has the same shape:
//  - a "Summary" sheet: report name, centre, period, when it was made, then the headline figures
//  - one sheet per report holding a real Excel table: headings that stay put, filter buttons,
//    ₹ formatting and a totals row. Nothing is merged inside the table so sorting and
//    pivot tables keep working.

const TZ = 'Asia/Kolkata';
const NAVY = 'FF1E3A5F';
const FMT = {
  money: '"₹"#,##0.00;[Red]-"₹"#,##0.00',
  int: '#,##0',
  num: '#,##0.0#',
  date: 'dd-mmm-yyyy',
  datetime: 'dd-mmm-yyyy hh:mm',
};

// Column: [heading, key or (row) => value, type, add to totals?]
// type: money | int | num | date | datetime | upper | text (default)
// money and int columns are totalled unless the fourth item is false.
const REPORTS = [
  {
    ids: [1, 2], name: 'Financial Summary & P&L', sheet: 'Monthly Figures',
    rows: (d, m) => {
      const mo = d.financials?.monthly;
      if (!mo) return null;
      const year = Number(String(m.toDate).slice(0, 4));
      return mo.revenueCollected.map((_, i) => ({
        month: new Date(Date.UTC(year, i, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
        billed: mo.revenueCollected[i], dept: mo.departmentCharges[i], gross: mo.grossProfit[i],
        expenses: mo.operatingExpenses[i], net: mo.netProfit[i],
      }));
    },
    columns: [['Month', 'month'], ['Billed', 'billed', 'money'], ['Department Charges', 'dept', 'money'], ['Service Charges', 'gross', 'money'], ['Operating Expenses', 'expenses', 'money'], ['Net Profit', 'net', 'money']],
    summary: (d) => {
      const f = d.financials?.today;
      if (!f) return [];
      return [
        ['Revenue (money received)', f.amountReceived, 'money'],
        ['Billed (paid or not)', f.revenueCollected, 'money'],
        ['Department charges', f.departmentCharges, 'money'],
        ['Service charges', f.grossProfit, 'money'],
        ['Operating expenses', f.operatingExpenses, 'money'],
        ['Net profit', f.netProfit, 'money'],
      ];
    },
    replaceSummary: true,
  },
  { ids: [3, 15], name: 'Revenue by Services', sheet: 'Service Revenue', rows: (d) => d.serviceRevenue,
    columns: [['Service', 'service_name'], ['Requests', 'total_requests', 'int'], ['Billed', 'revenue_collected', 'money'], ['Department Charges', 'department_charges', 'money'], ['Service Charges', 'gross_profit', 'money']] },
  { ids: [4], name: 'Expense Report', sheet: 'Expenses', rows: (d) => d.expenseReport,
    columns: [['Category', 'category'], ['Entries', 'transactions', 'int'], ['Amount', 'amount', 'money']] },
  { ids: [5], name: 'Wallet Summary', sheet: 'Wallets', rows: (d) => d.walletSummary,
    columns: [['Wallet', 'wallet_name'], ['Opening Balance', 'opening_balance', 'money'], ['Money In', 'credit', 'money'], ['Money Out', 'debit', 'money'], ['Closing Balance', 'closing_balance', 'money']] },
  { ids: [6], name: 'Cash Flow', sheet: 'Cash Flow', rows: (d) => d.cashFlow,
    columns: [['Date', 'date', 'date'], ['Money In', 'inflow', 'money'], ['Money Out', 'outflow', 'money'], ['Net Flow', 'net_flow', 'money']] },
  { ids: [7], name: 'General Ledger', sheet: 'Ledger', rows: (d) => d.ledger,
    columns: [['Date & Time', 'date', 'datetime'], ['Wallet', 'wallet'], ['Type', 'type', 'upper'], ['Category', 'category'], ['Amount', 'amount', 'money', false]],
    summary: (d, rows) => [
      ['Money in (credits)', rows.filter((r) => String(r.type).toLowerCase() === 'credit').reduce((t, r) => t + (Number(r.amount) || 0), 0), 'money'],
      ['Money out (debits)', rows.filter((r) => String(r.type).toLowerCase() === 'debit').reduce((t, r) => t + (Number(r.amount) || 0), 0), 'money'],
    ] },
  { ids: [8], name: 'Pending Collections', sheet: 'Pending Collections', rows: (d) => d.pendingCollections,
    columns: [['Date', 'date', 'date'], ['Customer', 'customer_name'], ['Phone', 'phone'], ['Service', 'service_name'], ['Total Charges', 'total_charges', 'money'], ['Balance Due', 'balance_due', 'money']] },
  { ids: [9], name: 'Attendance Report', sheet: 'Attendance', rows: (d) => d.attendanceReport,
    columns: [['Date', 'date', 'date'], ['Staff', 'staff_name'], ['Status', 'status', 'upper'], ['Check-in', 'check_in'], ['Check-out', 'check_out'], ['Late (minutes)', 'late_minutes', 'int']],
    summary: (d, rows) => countBy(rows, 'status', 'days').concat([['Days with late arrival', rows.filter((r) => Number(r.late_minutes) > 0).length, 'int']]) },
  { ids: [10], name: 'Staff Performance', sheet: 'Staff Performance', rows: (d) => d.performanceReport,
    columns: [['Staff', 'staff_name'], ['Role', 'role', 'upper'], ['Services Completed', 'total_services', 'int'], ['Billed', 'total_revenue', 'money'], ['Service Charges', 'gross_profit', 'money']] },
  { ids: [11], name: 'Salary Report', sheet: 'Payroll', rows: (d) => d.salaryReport,
    columns: [['Month', 'month'], ['Staff', 'staff_name'], ['Days Present', 'present_days', 'num'], ['Working Days', 'working_days', 'int', false], ['Basic Pay', 'basic', 'money'], ['Allowances', 'total_allowances', 'money'], ['Deductions', 'deductions', 'money'], ['Net Salary', 'net_salary', 'money'], ['Status', 'status', 'upper']] },
  { ids: [12], name: 'Incentive Report', sheet: 'Incentives', rows: (d) => d.incentiveReport,
    columns: [['Staff', 'staff_name'], ['Services', 'services_completed', 'int'], ['Service Charges', 'service_charge_earned', 'money'], ['Average Rating', 'avg_staff_rating', 'num'], ['KPI Score (of 100)', 'incentive_score', 'num'], ['Suggested Bonus', 'suggested_bonus', 'money']] },
  { ids: [13], name: 'Review Report', sheet: 'Reviews', rows: (d) => d.reviewReport,
    columns: [['Date', 'date', 'date'], ['Customer', 'customer_name'], ['Phone', 'phone'], ['Service', 'service_name'], ['Staff', 'staff_name'], ['Service Rating', 'service_rating', 'num'], ['Staff Rating', 'staff_rating', 'num'], ['Comments', 'review_text']],
    summary: (d, rows) => [['Average service rating', avg(rows, 'service_rating'), 'num'], ['Average staff rating', avg(rows, 'staff_rating'), 'num']] },
  { ids: [14], name: 'Leave Report', sheet: 'Leave', rows: (d) => d.leaveReport,
    columns: [['Applied On', 'applied_date', 'date'], ['Staff', 'staff_name'], ['Role', 'role', 'upper'], ['Leave Type', 'leave_type'], ['From', 'from_date', 'date'], ['To', 'to_date', 'date'], ['Days', 'days_taken', 'num'], ['Status', 'status', 'upper'], ['Reason', 'reason']],
    summary: (d, rows) => countBy(rows, 'status', 'applications') },
  { ids: [16], name: 'Service Profit', sheet: 'Service Profit', rows: (d) => d.serviceProfit,
    columns: [['Service', 'service_name'], ['Requests', 'total_requests', 'int'], ['Billed', 'revenue_collected', 'money'], ['Department Charges', 'department_charges', 'money'], ['Service Charges', 'gross_profit', 'money']] },
  { ids: [17], name: 'Pending Services', sheet: 'Pending Services', rows: (d) => d.pendingServices,
    columns: [['Applied', 'date', 'date'], ['Token', 'token_id'], ['Customer', 'customer_name'], ['Phone', 'phone'], ['Service', 'service_name'], ['Staff', 'assigned_staff'], ['Status', 'status', 'upper'], ['Days Pending', 'days_pending', 'int', false]],
    summary: (d, rows) => [['Average days pending', avg(rows, 'days_pending'), 'num']] },
  { ids: [18], name: 'Completed Services', sheet: 'Completed Services', rows: (d) => d.completedServicesReport,
    columns: [['Applied', 'application_date', 'date'], ['Completed', 'completion_date', 'date'], ['Customer', 'customer_name'], ['Service', 'service_name'], ['Staff', 'assigned_staff'], ['Status', 'status', 'upper'], ['Days Taken', 'days_taken', 'num']],
    summary: (d, rows) => [['Average days taken', avg(rows, 'days_taken'), 'num']] },
  { ids: [19], name: 'Staff-wise Services', sheet: 'Staff-wise Services', rows: (d) => d.staffWiseServices,
    columns: [['Staff', 'staff_name'], ['Service', 'service_name'], ['Requests', 'total_requests', 'int'], ['Billed', 'revenue_collected', 'money'], ['Service Charges', 'gross_profit', 'money']] },
  { ids: [20], name: 'Service Time Analysis', sheet: 'Service Time', rows: (d) => d.serviceTimeReport,
    columns: [['Service', 'service_name'], ['Completed', 'total_requests', 'int'], ['Fastest (hours)', 'min_hours', 'num'], ['Slowest (hours)', 'max_hours', 'num'], ['Average (hours)', 'avg_hours', 'num'], ['Average (days)', (r) => (r.avg_hours == null ? null : Number(r.avg_hours) / 24), 'num']],
    summary: (d, rows) => {
      const n = sum(rows, 'total_requests');
      const weighted = n ? rows.reduce((t, r) => t + (Number(r.avg_hours) || 0) * (Number(r.total_requests) || 0), 0) / n : null;
      return [['Average time to complete (hours)', weighted, 'num']];
    } },
  { ids: [21], name: 'Customer Summary', sheet: 'Customers', rows: (d) => d.customerSummary,
    columns: [['Customer', 'customer_name'], ['Phone', 'phone'], ['Profile', (r) => (r.is_registered ? 'Portal registered' : 'Walk-in')], ['Visit', (r) => (r.is_returning ? 'Returning' : 'New')], ['Services', 'total_services', 'int'], ['Total Spent', 'total_spent', 'money']] },
  { ids: [22], name: 'New Customers', sheet: 'New Customers', rows: (d) => d.newCustomers,
    columns: [['Customer', 'customer_name'], ['Phone', 'phone'], ['Profile', (r) => (r.is_registered ? 'Portal registered' : 'Walk-in')], ['First Visit', 'first_visit', 'date'], ['Spent', 'total_spent', 'money']] },
  { ids: [23], name: 'Returning Customers', sheet: 'Returning Customers', rows: (d) => d.repeatCustomers,
    columns: [['Customer', 'customer_name'], ['Phone', 'phone'], ['Profile', (r) => (r.is_registered ? 'Portal registered' : 'Walk-in')], ['Visits (all time)', 'lifetime_visits', 'int'], ['Spent (all time)', 'lifetime_spent', 'money'], ['First Visit', 'first_visit', 'date'], ['Latest Visit', 'latest_visit', 'date']] },
  { ids: [24], name: 'Customer Activity', sheet: 'Customer Activity', rows: (d) => d.customerActivity,
    columns: [['Date & Time', 'date', 'datetime'], ['Token', 'token_id'], ['Customer', 'customer_name'], ['Phone', 'phone'], ['Service', 'service_name'], ['Staff', 'staff_name'], ['Status', 'status', 'upper'], ['Amount', 'amount', 'money']] },
  { ids: [25], name: 'Customer Feedback', sheet: 'Feedback', rows: (d) => d.customerFeedback,
    columns: [['Date', 'date', 'date'], ['Customer', 'customer_name'], ['Phone', 'phone'], ['Service', 'service_name'], ['Rating', 'service_rating', 'num'], ['Feedback', 'review_text']],
    summary: (d, rows) => [['Average rating', avg(rows, 'service_rating'), 'num']] },
  { ids: [26], name: 'Team Financials', sheet: 'Team Financials', rows: (d) => d.teamFinancials,
    columns: [['Team', 'team_name'], ['Services', 'total_services', 'int'], ['Billed', 'total_revenue', 'money'], ['Service Charges', 'gross_profit', 'money'], ['Expenses', 'total_expenses', 'money'], ['Net Profit', 'net_profit', 'money']] },
  { ids: [27], name: 'Team Performance', sheet: 'Team Performance', rows: (d) => d.teamPerformance,
    columns: [['Team', 'team_name'], ['Active Members', 'active_members', 'int'], ['Services Completed', 'total_services', 'int'], ['Average Turnaround (hours)', 'avg_tat_hours', 'num'], ['Average Rating', 'avg_rating', 'num']] },
  { ids: [28], name: 'Team Contribution', sheet: 'Team Contribution', rows: (d) => d.teamContribution,
    columns: [['Team', 'team_name'], ['Staff', 'staff_name'], ['Role', 'role', 'upper'], ['Services Completed', 'services_completed', 'int'], ['Billed', 'revenue_generated', 'money'], ['Service Charges', 'gross_profit', 'money']] },
  { ids: [29], name: 'Centre Comparison', sheet: 'Centre Comparison', rows: (d) => d.centreComparison,
    columns: [['Centre', 'centre_name'], ['Services', 'total_services', 'int'], ['Billed', 'total_revenue', 'money'], ['Service Charges', 'gross_profit', 'money'], ['Expenses', 'total_expenses', 'money'], ['Net Profit', 'net_profit', 'money'], ['Active Staff', 'active_staff', 'int']] },
  { ids: [30], name: 'Revenue by Centre', sheet: 'Revenue by Centre', rows: (d) => d.revenueByCentre?.summary,
    columns: [['Centre', 'centre_name'], ['Services', 'total_services', 'int'], ['Billed', 'total_revenue', 'money'], ['Department Charges', 'total_dept_charges', 'money'], ['Service Charges', 'gross_profit', 'money']] },
  { ids: [31], name: 'Profit by Centre', sheet: 'Profit by Centre', rows: (d) => d.profitByCentre?.summary,
    columns: [['Centre', 'centre_name'], ['Service Charges', 'gross_profit', 'money'], ['Expenses', 'total_expenses', 'money'], ['Net Profit', 'net_profit', 'money']] },
  { ids: [32], name: 'Attendance by Centre', sheet: 'Attendance by Centre', rows: (d) => d.attendanceByCentre,
    columns: [['Centre', 'centre_name'], ['Active Staff', 'total_staff', 'int'], ['Present Days', 'present_days', 'int'], ['Absent Days', 'absent_days', 'int'], ['Late Minutes', 'late_mins', 'int']] },
  // One row per service, a column per centre: first the number done, then the service charges
  { ids: [33], name: 'Service Comparison: number done', sheet: 'Services by Centre',
    rows: (d) => pivotByService(d.serviceComparison, 'volume').rows,
    columns: (d) => pivotColumns(d.serviceComparison, 'volume', 'int') },
  { ids: [33], name: 'Service Comparison: service charges', sheet: 'Service Charges by Centre',
    rows: (d) => pivotByService(d.serviceComparison, 'service_charges').rows,
    columns: (d) => pivotColumns(d.serviceComparison, 'service_charges', 'money') },
  { ids: [34], name: 'Salary Advance Report', sheet: 'Salary Advances', rows: (d) => d.salaryAdvanceReport,
    columns: [['Staff', 'staff_name'], ['Date Given', 'date_given', 'date'], ['Amount', 'amount_given', 'money'], ['Recovered', 'amount_recovered', 'money'], ['Pending', 'pending_balance', 'money'], ['Status', 'status', 'upper']] },
  { ids: [36], name: 'Expenses by Centre', sheet: 'Expenses by Centre', rows: (d) => d.expensesByCentre,
    columns: [['Centre', 'centre_name'], ['Expenses', 'total_expenses', 'money'], ['Entries', 'entries', 'int'], ['Biggest Category', 'top_category'], ['Biggest Category Amount', 'top_category_amount', 'money', false]] },
  { ids: [37], name: 'Pending Collections by Centre', sheet: 'Pending by Centre', rows: (d) => d.pendingByCentre,
    columns: [['Centre', 'centre_name'], ['Amount Due', 'total_due', 'money'], ['Unpaid Entries', 'pending_entries', 'int'], ['Customers', 'pending_customers', 'int'], ['Largest Due', 'largest_due', 'money', false]] },
  { ids: [38], name: 'Staff Productivity by Centre', sheet: 'Productivity by Centre', rows: (d) => d.staffProductivityByCentre,
    columns: [['Centre', 'centre_name'], ['Working Staff', 'working_staff', 'int'], ['Services', 'services', 'int'], ['Billed', 'revenue', 'money'], ['Service Charges', 'service_charges', 'money'], ['Services per Staff', 'services_per_staff', 'num'], ['Service Charges per Staff', 'service_charges_per_staff', 'money', false], ['Services per Staff-Day', 'services_per_staff_day', 'num']] },
  { ids: [39], name: 'Customers by Centre', sheet: 'Customers by Centre', rows: (d) => d.customersByCentre,
    columns: [['Centre', 'centre_name'], ['Customers', 'customers', 'int'], ['New', 'new_customers', 'int'], ['Returning', 'returning_customers', 'int'], ['Services', 'services', 'int'], ['Average Spend', 'avg_spend', 'money', false]] },
  // Business Summary: headline figures on the Summary sheet, then staff, centres and hours
  { ids: [40], name: 'Business Summary: staff', sheet: 'Staff Productivity', rows: (d) => d.businessSummary?.staff,
    columns: [['Staff', 'staff_name'], ['Centre', 'centre_name'], ['Services', 'services', 'int'], ['Service Charges', 'service_charges', 'money'], ['Hours Worked', 'hours', 'num'], ['Earned per Hour', 'charges_per_hour', 'money', false], ['Services per Hour', 'services_per_hour', 'num', false]],
    summary: (d) => {
      const t = d.businessSummary?.totals;
      if (!t) return [];
      return [
        ['Service charges', t.serviceCharges, 'money'],
        ['Expenses', t.expenses, 'money'],
        ['Profit (service charges - expenses)', t.profit, 'money'],
        ['Staff worked', t.staffWorked, 'int'],
        ['Hours worked', t.hoursWorked, 'num'],
        ['Earned per hour worked', t.chargesPerHour, 'money'],
        ['Services done', t.services, 'int'],
        ['Services per hour worked', t.servicesPerHour, 'num'],
        ['Customers', t.customers, 'int'],
      ];
    },
    replaceSummary: true },
  { ids: [40], name: 'Business Summary: centres', sheet: 'Centres', skip: (d) => !(d.businessSummary?.centres?.length > 1), rows: (d) => d.businessSummary.centres,
    columns: [['Centre', 'centre_name'], ['Services', 'services', 'int'], ['Service Charges', 'service_charges', 'money'], ['Expenses', 'expenses', 'money'], ['Profit', 'profit', 'money'], ['Staff', 'staff', 'int'], ['Hours Worked', 'hours', 'num'], ['Earned per Hour', 'charges_per_hour', 'money', false]] },
  { ids: [40], name: 'Business Summary: by hour', sheet: 'Service Charges by Hour', replaceSummary: true,
    summary: (d) => {
      const b = d.businessSummary?.heatmap?.busiest;
      return b ? [['Busiest hour', `${hourLabel(b.hour)} to ${hourLabel(b.hour + 1)}`, 'text'], ['Service charges in that hour', b.charges, 'money']] : [['Busiest hour', 'No services', 'text']];
    },
    rows: (d) => {
      const hm = d.businessSummary?.heatmap;
      if (!hm) return [];
      return hm.rows.map((r) => ({ name: r.name, total: r.values.reduce((a, v) => a + v, 0), ...Object.fromEntries(hm.hours.map((h, i) => [`h${h}`, r.values[i]])) }));
    },
    columns: (d) => {
      const hm = d.businessSummary?.heatmap;
      const label = hm?.rowKind === 'weekday' ? 'Day' : hm?.rowKind === 'staff' ? 'Staff' : 'Centre';
      return [[label, 'name'], ...(hm?.hours || []).map((h) => [hourLabel(h), `h${h}`, 'money']), ['Total', 'total', 'money']];
    } },
];

// ── Service Comparison pivot ──
const shortCentre = (name) => String(name || 'No centre').replace(/^akshaya\s+e[-\s]*centre\s+/i, '');
const pivotByService = (list, key) => {
  const rows = Array.isArray(list) ? list : [];
  const totals = new Map();
  const byService = new Map();
  rows.forEach((r) => {
    const v = Number(r[key]) || 0;
    totals.set(r.centre_name, (totals.get(r.centre_name) || 0) + v);
    if (!byService.has(r.service_category)) byService.set(r.service_category, {});
    const o = byService.get(r.service_category);
    o[r.centre_name] = (o[r.centre_name] || 0) + v;
  });
  const centres = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const out = [...byService.entries()].map(([service, o]) => {
    const total = centres.reduce((t, c) => t + (o[c] || 0), 0);
    const best = centres.reduce((b, c) => ((o[c] || 0) > (o[b] || 0) ? c : b), centres[0]);
    const row = { service, total, busiest: total > 0 ? `${shortCentre(best)} (${Math.round(((o[best] || 0) / total) * 100)}%)` : '' };
    centres.forEach((c, i) => { row[`c${i}`] = o[c] || 0; });
    return row;
  }).filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
  return { centres, rows: out };
};
const pivotColumns = (list, key, type) => [
  ['Service', 'service'],
  ...pivotByService(list, key).centres.map((c, i) => [shortCentre(c), `c${i}`, type]),
  ['All Centres', 'total', type],
  ['Busiest At', 'busiest'],
];

// ── small helpers ──
const sum = (rows, key) => rows.reduce((t, r) => t + (Number(r?.[key]) || 0), 0);
const avg = (rows, key) => {
  const vals = rows.map((r) => r?.[key]).filter((v) => v != null && v !== '' && Number(v) > 0).map(Number);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
};
const titleCase = (s) => String(s).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const countBy = (rows, key, noun) => {
  const counts = new Map();
  rows.forEach((r) => { const k = r?.[key] ? titleCase(r[key]) : 'Unknown'; counts.set(k, (counts.get(k) || 0) + 1); });
  return [...counts.entries()].map(([k, n]) => [`${k} (${noun})`, n, 'int']);
};
const isTotalled = ([, , type, add]) => add !== false && (type === 'money' || type === 'int');

// Wall-clock IST parts of a moment, as a Date Excel reads without shifting
const istDate = (v, withTime) => {
  if (v == null || v === '') return null;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  }
  const dt = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(dt.getTime())) return String(v);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(dt).map((x) => [x.type, x.value]));
  return withTime
    ? new Date(Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute))
    : new Date(Date.UTC(+p.year, +p.month - 1, +p.day));
};

const cellValue = (row, [, key, type]) => {
  const v = typeof key === 'function' ? key(row) : row?.[key];
  if (v == null || v === '') return null;
  switch (type) {
    case 'money': case 'int': case 'num': {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    }
    case 'date': return istDate(v, false);
    case 'datetime': return istDate(v, true);
    case 'upper': return titleCase(v);
    default: return typeof v === 'object' ? String(v) : v;
  }
};

const prettyDate = (ymd) => {
  const d = istDate(ymd, false);
  return d instanceof Date ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : String(ymd ?? '');
};

const safeSheetName = (wb, name) => {
  const base = String(name).replace(/[[\]:*?/\\]/g, ' ').slice(0, 31).trim() || 'Sheet';
  let n = base; let i = 2;
  while (wb.getWorksheet(n)) n = `${base.slice(0, 28)} ${i++}`;
  return n;
};

const styleTitle = (cell, size = 16) => { cell.font = { size, bold: true, color: { argb: NAVY } }; };

// The header block every summary starts with
const writeHeader = (sheet, title, metadata, extraLines = []) => {
  sheet.getColumn(1).width = 36;
  sheet.getColumn(2).width = 22;
  sheet.getColumn(3).width = 22;
  styleTitle(sheet.getCell('A1'), 18);
  sheet.getCell('A1').value = title;
  const lines = [
    ['Centre', metadata.centreName || 'All centres'],
    ['Period', `${prettyDate(metadata.fromDate)} to ${prettyDate(metadata.toDate)}`],
    ['Generated', new Date(metadata.generatedAt || Date.now()).toLocaleString('en-IN', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' })],
    ...extraLines,
  ];
  lines.forEach(([label, value], i) => {
    const r = sheet.getRow(3 + i);
    r.getCell(1).value = label;
    r.getCell(1).font = { color: { argb: 'FF64748B' } };
    r.getCell(2).value = value;
  });
  return 3 + lines.length + 1; // next free row, after a blank one
};

const writeSectionHeading = (sheet, rowNo, text) => {
  const r = sheet.getRow(rowNo);
  r.getCell(1).value = text;
  [1, 2].forEach((c) => {
    r.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
    r.getCell(c).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  });
  return rowNo + 1;
};

const writeFigures = (sheet, rowNo, figures) => {
  figures.forEach(([label, value, type]) => {
    const r = sheet.getRow(rowNo++);
    r.getCell(1).value = label;
    const c = r.getCell(2);
    c.value = value == null ? '—' : value;
    c.font = { bold: true };
    c.alignment = { horizontal: 'right' };
    if (value != null && FMT[type]) c.numFmt = FMT[type];
  });
  return rowNo;
};

// A real Excel table, from A1, with a totals row where it means something
let tableSeq = 0;
const addDataTable = (sheet, columns, rows) => {
  if (!rows.length) {
    sheet.getCell('A1').value = 'No records for this period.';
    sheet.getCell('A1').font = { italic: true, color: { argb: 'FF64748B' } };
    sheet.getColumn(1).width = 30;
    return;
  }
  const values = rows.map((r) => columns.map((c) => cellValue(r, c)));
  const anyTotals = columns.some(isTotalled);
  sheet.addTable({
    name: `Report${++tableSeq}`,
    ref: 'A1',
    headerRow: true,
    totalsRow: anyTotals,
    style: { theme: 'TableStyleMedium2', showRowStripes: true },
    columns: columns.map((c, i) => {
      const col = { name: c[0], filterButton: true };
      if (anyTotals && i === 0) col.totalsRowLabel = 'Total';
      else if (anyTotals && isTotalled(c)) {
        col.totalsRowFunction = 'sum';
        col.totalsRowResult = values.reduce((t, v) => t + (Number(v[i]) || 0), 0);
      }
      return col;
    }),
    rows: values,
  });
  columns.forEach(([heading, , type], i) => {
    const col = sheet.getColumn(i + 1);
    if (FMT[type]) col.numFmt = FMT[type];
    const longest = values.reduce((m, v) => {
      const x = v[i];
      const len = x instanceof Date ? 12 : typeof x === 'number' ? String(Math.round(x)).length + 6 : String(x ?? '').length;
      return Math.max(m, len);
    }, heading.length + 3);
    col.width = Math.min(Math.max(longest + 2, 10), 50);
  });
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  if (anyTotals) sheet.getRow(values.length + 2).font = { bold: true };
};

// ── reports workbook ──
export const buildReportsWorkbook = (reportData, reportIds) => {
  const { metadata = {}, data = {} } = reportData;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Akshaya CRM';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true; // totals are formulas; work them out on open

  const chosen = REPORTS.filter((spec) => spec.ids.some((id) => reportIds.includes(id)));
  const single = chosen.length === 1;
  const summary = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
  // One report that makes several sheets is still titled after the report
  const oneReport = reportIds.length === 1 && metadata.reportName;
  let rowNo = writeHeader(summary, single ? chosen[0].name : oneReport || 'Akshaya CRM Reports', metadata);

  if (!chosen.length) summary.getRow(rowNo).getCell(1).value = 'No reports selected.';

  for (const spec of chosen) {
    if (spec.skip?.(data)) continue;
    const raw = spec.rows(data, metadata);
    const rows = Array.isArray(raw) ? raw : [];
    const columns = typeof spec.columns === 'function' ? spec.columns(data, metadata) : spec.columns;
    const sheet = wb.addWorksheet(safeSheetName(wb, spec.sheet));
    addDataTable(sheet, columns, rows);

    const figures = [];
    if (!spec.replaceSummary) {
      figures.push(['Records', rows.length, 'int']);
      columns.filter(isTotalled).forEach((c) => {
        figures.push([`Total ${c[0].toLowerCase()}`, rows.reduce((t, r) => t + (Number(cellValue(r, c)) || 0), 0), c[2]]);
      });
    }
    if (spec.summary) figures.push(...spec.summary(data, rows));

    if (!single) rowNo = writeSectionHeading(summary, rowNo, spec.name);
    rowNo = writeFigures(summary, rowNo, figures);
    const link = summary.getRow(rowNo++).getCell(1);
    link.value = { text: `See the "${sheet.name}" sheet for every record →`, hyperlink: `#'${sheet.name}'!A1` };
    link.font = { color: { argb: 'FF2F6FB8' }, underline: true };
    rowNo++;
  }
  return wb;
};

// ── staff comparison workbook ──
const hoursText = (h) => {
  if (h == null) return null;
  if (h < 1) return 'under 1 hour';
  if (h < 24) return `${Math.round(h * 10) / 10} hours`;
  return `${Math.round((h / 24) * 10) / 10} days`;
};

export const buildStaffCompareWorkbook = (result, badgeNames = {}) => {
  const { metadata = {}, staff: [A, B] } = result;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Akshaya CRM';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true; // totals are formulas; work them out on open

  const summary = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
  let rowNo = writeHeader(summary, `Staff Comparison: ${A.name} and ${B.name}`, { ...metadata, centreName: A.centre_name === B.centre_name ? A.centre_name : `${A.centre_name} and ${B.centre_name}` });

  const measures = [
    ['Services completed', (s) => s.services_completed, 'int'],
    ['Service charges earned', (s) => s.service_charges, 'money'],
    ['Billed to customers', (s) => s.revenue, 'money'],
    ['Department charges', (s) => s.department_charges, 'money'],
    ['Customers served', (s) => s.customers, 'int'],
    ['Service charge per service', (s) => s.avg_charge_per_service, 'money'],
    ['Days worked', (s) => s.days_worked, 'num'],
    ['Services per day worked', (s) => s.services_per_day, 'num'],
    ['Service charges per day worked', (s) => s.service_charges_per_day, 'money'],
    ['Typical time to complete', (s) => hoursText(s.completion.median_hours), 'text'],
    ['Average time to complete', (s) => hoursText(s.completion.avg_hours), 'text'],
    ['Late days', (s) => s.attendance.late_days, 'int'],
    ['Absent days', (s) => s.attendance.absent, 'int'],
    ['Badges this period', (s) => s.badges.length, 'int'],
    ['Badges all time', (s) => s.badge_totals.total, 'int'],
    ['Crowns all time', (s) => s.badge_totals.crowns, 'int'],
    ['Most-done service', (s) => s.top_services[0] ? `${s.top_services[0].service_name} (${s.top_services[0].count})` : null, 'text'],
  ];
  // Side-by-side block on the summary sheet
  const head = summary.getRow(rowNo++);
  ['Measure', A.name, B.name].forEach((t, i) => {
    const c = head.getCell(i + 1);
    c.value = t;
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  });
  summary.getColumn(2).width = 28;
  summary.getColumn(3).width = 28;
  measures.forEach(([label, read, type]) => {
    const r = summary.getRow(rowNo++);
    r.getCell(1).value = label;
    [A, B].forEach((s, i) => {
      const c = r.getCell(i + 2);
      const v = read(s);
      c.value = v == null ? '—' : v;
      c.alignment = { horizontal: 'right' };
      if (v != null && FMT[type]) c.numFmt = FMT[type];
    });
  });

  // Data sheets
  const topRows = [A, B].flatMap((s) => s.top_services.map((t, i) => ({ staff: s.name, rank: i + 1, ...t })));
  addDataTable(wb.addWorksheet('Top Services'), [['Staff', 'staff'], ['Rank', 'rank', 'int', false], ['Service', 'service_name'], ['Times Done', 'count', 'int'], ['Service Charges', 'service_charges', 'money']], topRows);

  const dates = [...new Set([...A.daily, ...B.daily].map((d) => d.date))].sort();
  const byDate = (s) => Object.fromEntries(s.daily.map((d) => [d.date, d]));
  const da = byDate(A); const db = byDate(B);
  addDataTable(wb.addWorksheet('Daily'), [
    ['Date', 'date', 'date'],
    [`${A.name}: services`, 'as', 'int'], [`${A.name}: service charges`, 'ac', 'money'],
    [`${B.name}: services`, 'bs', 'int'], [`${B.name}: service charges`, 'bc', 'money'],
  ], dates.map((d) => ({ date: d, as: da[d]?.services || 0, ac: da[d]?.service_charges || 0, bs: db[d]?.services || 0, bc: db[d]?.service_charges || 0 })));

  const badgeRows = [A, B].flatMap((s) => s.badges.map((b) => ({
    staff: s.name, badge: badgeNames[b.key] || titleCase(b.key),
    kind: b.kind === 'crown' ? `${b.period_type === 'month' ? 'Monthly' : 'Weekly'} crown` : 'Milestone',
    period: b.period_start, detail: b.detail,
  })));
  addDataTable(wb.addWorksheet('Badges'), [['Staff', 'staff'], ['Badge', 'badge'], ['Kind', 'kind'], [ 'Week or Month Starting', 'period', 'date'], ['Detail', 'detail']], badgeRows);
  return wb;
};
