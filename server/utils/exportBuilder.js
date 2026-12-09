import { buildReportsWorkbook } from './excelReports.js';
import PDFDocument from 'pdfkit';
const IST = { timeZone: 'Asia/Kolkata'};

// ==========================================
// EXCEL GENERATOR (see excelReports.js)
// ==========================================
const buildWorkbook = buildReportsWorkbook;

export const buildExcel = async (reportData, reportIds) =>
  buildWorkbook(reportData, reportIds).xlsx.writeBuffer();

// ==========================================
// PDF GENERATOR
// ==========================================
export const buildPDF = (reportData, reportIds) => {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50 });
      const buffers = [];

      doc.on('data', buffers.push.bind(buffers));
      doc.on('end', () => {
        const pdfData = Buffer.concat(buffers);
        resolve(pdfData);
      });

      const { metadata, data } = reportData;

      // Header
      doc.fontSize(20).text('Akshaya CRM Business Report', { align: 'center' });
      doc.moveDown();
      doc.fontSize(10).text(`Generated: ${new Date(metadata.generatedAt).toLocaleString('en-IN', IST)}`);
      doc.text(`Period: ${metadata.fromDate} to ${metadata.toDate}`);
      doc.moveDown(2);

      // --- REPORT 1 & 2: Financial Summary & P&L ---
      if ((reportIds.includes(1) || reportIds.includes(2)) && data.financials) {
        doc.fontSize(14).text('Financial Summary', { underline: true });
        doc.moveDown(0.5);
        
        doc.fontSize(12);
        doc.text(`Revenue (received): Rs. ${data.financials.today.amountReceived ?? 0}`);
        doc.text(`Billed (paid or not): Rs. ${data.financials.today.revenueCollected}`);
        doc.text(`Operating Expenses: Rs. ${data.financials.today.operatingExpenses}`);
        doc.text(`Net Profit: Rs. ${data.financials.today.netProfit}`);
        doc.moveDown(2);
      }

      // --- REPORT 3 & 15: Service Revenue ---
      if ((reportIds.includes(3) || reportIds.includes(15)) && data.serviceRevenue) {
        doc.fontSize(14).text('Service Revenue Breakdown', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(10);
        data.serviceRevenue.slice(0, 15).forEach(row => { 
          doc.text(`${row.service_name}: ${row.total_requests} requests | Rev: Rs. ${row.revenue_collected} | Profit: Rs. ${row.gross_profit}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 4: Expense Report ---
      if (reportIds.includes(4) && data.expenseReport) {
        doc.fontSize(14).text('Expense Breakdown by Category', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(10);
        data.expenseReport.forEach(row => { 
          doc.text(`${row.category}: ${row.transactions} transactions | Total: Rs. ${row.amount}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 6: Cash Flow ---
      if (reportIds.includes(6) && data.cashFlow) {
        doc.fontSize(14).text('Daily Cash Flow Report', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(10);
        data.cashFlow.forEach(row => { 
          doc.text(`${row.date} | Inflow: Rs. ${row.inflow} | Outflow: Rs. ${row.outflow} | Net: Rs. ${row.net_flow}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 7: Ledger Report ---
      if (reportIds.includes(7) && data.ledger) {
        doc.fontSize(14).text('General Ledger Transactions', { underline: true });
        doc.moveDown(0.5);
        
        if (data.ledger.length > 100) {
            doc.fontSize(8).fillColor('gray').text(`(Showing first 100 of ${data.ledger.length} transactions. Export to Excel for full ledger.)`);
        }
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.ledger.slice(0, 100).forEach(row => { 
          const dateStr = new Date(row.date).toLocaleString('en-IN', IST);
          doc.text(`${dateStr} | ${row.wallet} | ${row.type.toUpperCase()} | ${row.category} | Rs. ${row.amount}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 8: Pending Collections ---
      if (reportIds.includes(8) && data.pendingCollections) {
        doc.fontSize(14).text('Pending Customer Payments', { underline: true });
        doc.moveDown(0.5);
        
        if (data.pendingCollections.length > 100) {
            doc.fontSize(8).fillColor('gray').text(`(Showing top 100 highest balances. Export to Excel for full list.)`);
        }
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.pendingCollections.slice(0, 100).forEach(row => { 
          doc.text(`${row.customer_name} (${row.phone}) | ${row.service_name} | Due: Rs. ${row.balance_due}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 9: Staff Attendance ---
      if (reportIds.includes(9) && data.attendanceReport) {
        doc.fontSize(14).text('Staff Attendance Log', { underline: true });
        doc.moveDown(0.5);
        
        if (data.attendanceReport.length > 100) {
            doc.fontSize(8).fillColor('gray').text(`(Showing top 100 records. Export to Excel for full attendance log.)`);
        }
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.attendanceReport.slice(0, 100).forEach(row => { 
          const dateStr = new Date(row.date).toLocaleDateString('en-IN', IST);
          doc.text(`${dateStr} | ${row.staff_name} | ${row.status.toUpperCase()} | In: ${row.check_in} | Late: ${row.late_minutes}m`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 10: Staff Performance ---
      if (reportIds.includes(10) && data.performanceReport) {
        doc.fontSize(14).text('Staff Productivity & Revenue', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.performanceReport.forEach(row => { 
          doc.text(`${row.staff_name} (${row.role}) | Services: ${row.total_services} | Revenue: Rs. ${row.total_revenue} | Profit: Rs. ${row.gross_profit}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 11: Salary Report ---
      if (reportIds.includes(11) && data.salaryReport) {
        doc.fontSize(14).text('Staff Payroll Summary', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.salaryReport.forEach(row => { 
          doc.text(`[${row.month}] ${row.staff_name} | Net: Rs. ${row.net_salary} | Status: ${row.status.toUpperCase()}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 12: Incentive Report ---
      if (reportIds.includes(12) && data.incentiveReport) {
        doc.fontSize(14).text('Staff KPI & Incentive Planner', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.incentiveReport.forEach(row => { 
          doc.text(`${row.staff_name} | Score: ${row.incentive_score}/100 | Profit: Rs. ${row.service_charge_earned} | Suggested Bonus: Rs. ${row.suggested_bonus}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 13: Review Report ---
      if (reportIds.includes(13) && data.reviewReport) {
        doc.fontSize(14).text('Customer Reviews & Feedback', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.reviewReport.forEach(row => { 
          doc.text(`[${new Date(row.date).toLocaleDateString('en-IN', IST)}] ${row.customer_name}: ${row.service_rating} Stars - "${row.review_text}" (Staff: ${row.staff_name})`);
          doc.moveDown(0.5);
        });
        doc.moveDown(2);
      }

      // --- REPORT 14: Leave Report ---
      if (reportIds.includes(14) && data.leaveReport) {
        doc.fontSize(14).text('Staff Leave Applications', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.leaveReport.forEach(row => { 
          const from = new Date(row.from_date).toLocaleDateString('en-IN', IST);
          const to = new Date(row.to_date).toLocaleDateString('en-IN', IST);
          doc.text(`${row.staff_name} | ${row.leave_type} (${row.days_taken} Days: ${from} to ${to}) | Status: ${row.status.toUpperCase()}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 16: Service Profit ---
      if (reportIds.includes(16) && data.serviceProfit) {
        doc.fontSize(14).text('Service Profitability Analysis', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.serviceProfit.forEach(row => { 
          doc.text(`${row.service_name} | Qty: ${row.total_requests} | Revenue: Rs. ${row.revenue_collected} | Profit: Rs. ${row.gross_profit}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 17: Pending Services ---
      if (reportIds.includes(17) && data.pendingServices) {
        doc.fontSize(14).text('Pending Service Applications', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.pendingServices.forEach(row => { 
          doc.text(`[${new Date(row.date).toLocaleDateString('en-IN', IST)}] ${row.customer_name} | ${row.service_name} | Pending: ${row.days_pending} Days | Staff: ${row.assigned_staff}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 18: Completed Services ---
      if (reportIds.includes(18) && data.completedServicesReport) {
        doc.fontSize(14).text('Completed Service Applications', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.completedServicesReport.forEach(row => { 
          doc.text(`[${new Date(row.completion_date).toLocaleDateString('en-IN', IST)}] ${row.customer_name} | ${row.service_name} | TAT: ${row.days_taken} Days | Staff: ${row.assigned_staff}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 19: Staff-wise Services ---
      if (reportIds.includes(19) && data.staffWiseServices) {
        doc.fontSize(14).text('Staff Service Breakdown', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        let currentStaff = '';
        data.staffWiseServices.forEach(row => { 
          if (currentStaff !== row.staff_name) {
             doc.moveDown(0.5);
             doc.font('Helvetica-Bold').text(`-- ${row.staff_name} --`);
             doc.font('Helvetica');
             currentStaff = row.staff_name;
          }
          doc.text(`   ${row.service_name} | Qty: ${row.total_requests} | Profit: Rs. ${row.gross_profit}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 20: Service Time Analysis ---
      if (reportIds.includes(20) && data.serviceTimeReport) {
        doc.fontSize(14).text('Service Turnaround Time Analysis', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.serviceTimeReport.forEach(row => { 
          const avgDays = (row.avg_hours / 24).toFixed(1);
          doc.text(`${row.service_name} | Qty: ${row.total_requests} | Avg Time: ${avgDays} Days (${row.avg_hours} Hrs)`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 21: Customer Summary ---
      if (reportIds.includes(21) && data.customerSummary) {
        doc.fontSize(14).text('Customer Activity Summary', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.customerSummary.forEach(row => { 
          const type = row.is_registered ? '(Registered)' : '(Walk-in)';
          const visit = row.is_returning ? '[Returning]' : '[New]';
          doc.text(`${row.customer_name} ${type} ${visit} | Phone: ${row.phone} | Services: ${row.total_services} | Spent: Rs. ${row.total_spent}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 22: ✅ NEW CUSTOMERS ---
      if (reportIds.includes(22) && data.newCustomers) {
        doc.fontSize(14).text('New Customers Acquired', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.newCustomers.forEach(row => { 
          const first = new Date(row.first_visit).toLocaleDateString('en-IN', IST);
          const type = row.is_registered ? '(Registered)' : '(Walk-in)';
          doc.text(`${row.customer_name} ${type} | Phone: ${row.phone} | First Visit: ${first} | Spent: Rs. ${row.total_spent}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 23: ✅ RETURNING CUSTOMERS (Shifted from 22) ---
      if (reportIds.includes(23) && data.repeatCustomers) {
        doc.fontSize(14).text('Returning Customers (Loyalty & LTV)', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.repeatCustomers.forEach(row => { 
          const first = new Date(row.first_visit).toLocaleDateString('en-IN', IST);
          const latest = new Date(row.latest_visit).toLocaleDateString('en-IN', IST);
          doc.text(`${row.customer_name} (${row.phone}) | Visits: ${row.lifetime_visits} | Spent: Rs. ${row.lifetime_spent} | Active: ${first} to ${latest}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 24: Customer Activity ---
      if (reportIds.includes(24) && data.customerActivity) {
        doc.fontSize(14).text('Customer Activity & Service History', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.customerActivity.forEach(row => { 
          const dateStr = new Date(row.date).toLocaleString('en-IN', IST);
          doc.text(`[${dateStr}] ${row.customer_name} (${row.phone}) | ${row.service_name} | Status: ${row.status.toUpperCase()} | Rs. ${row.amount}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 25: Customer Reviews ---
      if (reportIds.includes(25) && data.customerFeedback) {
        doc.fontSize(14).text('Customer Reviews & Ratings', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.customerFeedback.forEach(row => { 
          const dateStr = new Date(row.date).toLocaleDateString('en-IN', IST);
          doc.text(`[${dateStr}] ${row.customer_name}: ${row.service_rating} Stars - "${row.review_text}"`);
          doc.moveDown(0.5);
        });
        doc.moveDown(2);
      }

      // --- REPORT 26: Team Financials ---
      if (reportIds.includes(26) && data.teamFinancials) {
        doc.fontSize(14).text('Team Revenue & Profitability', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.teamFinancials.forEach(row => { 
          doc.text(`${row.team_name} | Services: ${row.total_services} | Rev: Rs. ${row.total_revenue} | Exp: Rs. ${row.total_expenses} | Net: Rs. ${row.net_profit}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 27: Team Performance / Productivity ---
      if (reportIds.includes(27) && data.teamPerformance) {
        doc.fontSize(14).text('Team Performance & Productivity', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        data.teamPerformance.forEach(row => { 
          const ratingStr = row.avg_rating > 0 ? `${row.avg_rating} Stars` : 'No Ratings';
          doc.text(`${row.team_name} (${row.active_members} Members) | Services: ${row.total_services} | Avg Time: ${row.avg_tat_hours} Hrs | Rating: ${ratingStr}`);
        });
        doc.moveDown(2);
      }

      // --- REPORT 28: Team Contribution ---
      if (reportIds.includes(28) && data.teamContribution) {
        doc.fontSize(14).text('Team Contribution Breakdown', { underline: true });
        doc.moveDown(1);
        
        doc.fontSize(9).fillColor('black');
        let currentTeam = '';
        data.teamContribution.forEach(row => { 
          if (currentTeam !== row.team_name) {
             doc.moveDown(0.5);
             doc.font('Helvetica-Bold').text(`-- ${row.team_name.toUpperCase()} --`);
             doc.font('Helvetica');
             currentTeam = row.team_name;
          }
          doc.text(`   ${row.staff_name} (${row.role}) | Services: ${row.services_completed} | Rev: Rs. ${row.revenue_generated} | Profit: Rs. ${row.gross_profit}`);
        });
        doc.moveDown(2);
      }

      // Finalize the PDF
      doc.end();

    } catch (error) {
      reject(error);
    }
  });
};

// ==========================================
// CSV GENERATOR
// ==========================================
// CSV: the same sheets as the Excel export, one after another, each headed
// by its name and separated by a blank line. Numbers stay raw (no ₹ format)
// so spreadsheets can add them up.
const csvCell = (cell) => {
  let v = cell.value;
  if (v == null) return '';
  if (v instanceof Date) v = v.toISOString().slice(0, 10);
  else if (typeof v === 'object') {
    if (Array.isArray(v.richText)) v = v.richText.map((t) => t.text).join('');
    else if ('result' in v) v = v.result ?? '';
    else if ('text' in v) v = v.text;
    else if ('error' in v) v = '';
    else v = String(v);
  }
  const text = String(v);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const buildCSV = async (reportData, reportIds) => {
  const workbook = buildWorkbook(reportData, reportIds);
  const blocks = [];
  workbook.eachSheet((sheet) => {
    const lines = [csvCell({ value: sheet.name })];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const cells = [];
      for (let c = 1; c <= row.cellCount; c++) {
        const cell = row.getCell(c);
        // a merged range keeps its value in the first cell only
        cells.push(cell.isMerged && cell.master !== cell ? '' : csvCell(cell));
      }
      while (cells.length && cells[cells.length - 1] === '') cells.pop();
      if (cells.length) lines.push(cells.join(','));
    });
    blocks.push(lines.join('\r\n'));
  });
  const body = blocks.length ? blocks.join('\r\n\r\n') : 'No data for the selected reports';
  // BOM so Excel opens ₹ and Malayalam text correctly
  return Buffer.from('﻿' + body + '\r\n', 'utf-8');
};
