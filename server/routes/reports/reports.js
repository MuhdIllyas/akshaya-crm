import express from "express";
import jwt from "jsonwebtoken";
import pool from "../../db.js";
import { getReportData , getQuickMetrics, getStaffComparison } from "./analyticsService.js";
import { buildPDF, buildExcel, buildCSV } from '../../utils/exportBuilder.js';
import { buildPDF as buildReportPDF } from '../../utils/pdfReportBuilder.js';
import { buildStaffCompareWorkbook } from '../../utils/excelReports.js';
import { BADGE_BY_KEY } from '../../utils/staffBadges.js';

const router = express.Router();

// Middleware: Authenticate and Attach User
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1];
  
  if (!token) return res.status(401).json({ error: "Unauthorized" });

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: "Invalid token" });
    req.user = user;
    next();
  });
};

router.use(authenticateToken);

/**
 * GET /api/reports/quick-metrics - favourites - /toggle
 * Handles requests from ReportsSection.jsx
 */
router.get('/quick-metrics', authenticateToken, async (req, res) => {
    const userRole = req.user.role;           // e.g., 'admin' or 'superadmin'
    const userCentreId = req.user.centre_id;  // The centre the logged-in user belongs to
    
    let requestedCentreId = req.query.centre_id;

    // 🛡️ SECURITY OVERRIDE: 
    if (userRole !== 'superadmin') {
        requestedCentreId = userCentreId;
    }

    try {
        const data = await getQuickMetrics(requestedCentreId);
        res.json(data);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch quick metrics' });
    }
});

// GET /api/reports/favourites
router.get('/favourites', authenticateToken, async (req, res) => {
    // Only allow Admin or Superadmin
    if (req.user.role !== 'admin' && req.user.role !== 'superadmin') {
        return res.status(403).json({ error: "Access denied" });
    }
    
    try {
        const result = await pool.query('SELECT favourite_report_ids FROM staff WHERE id = $1', [req.user.id]);
        res.json(result.rows[0]?.favourite_report_ids || []);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch favourites' });
    }
});

// POST /api/reports/favourites/toggle
router.post('/favourites/toggle', authenticateToken, async (req, res) => {
    // Only allow Admin or Superadmin
    if (req.user.role !== 'admin' && req.user.role !== 'superadmin') {
        return res.status(403).json({ error: "Access denied" });
    }

    const { reportId } = req.body;
    try {
        const result = await pool.query('SELECT favourite_report_ids FROM staff WHERE id = $1', [req.user.id]);
        let favs = result.rows[0]?.favourite_report_ids || [];

        if (favs.includes(reportId)) {
            favs = favs.filter(id => id !== reportId);
        } else {
            favs.push(reportId);
        }

        await pool.query('UPDATE staff SET favourite_report_ids = $1 WHERE id = $2', [favs, req.user.id]);
        res.json(favs);
    } catch (error) {
        res.status(500).json({ error: 'Failed to update' });
    }
});

const CENTRE_REPORT_IDS = [29, 30, 31, 32, 33, 36, 37, 38, 39];

/**
 * GET  /api/reports/staff-compare/options   who this user may compare
 * POST /api/reports/staff-compare           { staffIds: [a, b], period, fromDate, toDate }
 * An admin compares staff of their own centre; a superadmin anyone in any centre.
 */
router.get('/staff-compare/options', async (req, res) => {
  const role = String(req.user.role || '').toLowerCase();
  if (!['admin', 'superadmin'].includes(role)) return res.status(403).json({ error: 'Admins only' });
  try {
    const isSuper = role === 'superadmin';
    const { rows } = await pool.query(`
      SELECT s.id, s.name, COALESCE(s.role, 'staff') AS role, s.status, s.centre_id, c.name AS centre_name
        FROM staff s LEFT JOIN centres c ON c.id = s.centre_id
       WHERE LOWER(COALESCE(s.role, 'staff')) <> 'superadmin'
         ${isSuper ? '' : 'AND s.centre_id = $1'}
       ORDER BY c.name NULLS LAST, LOWER(s.name)`, isSuper ? [] : [req.user.centre_id]);
    res.json(rows);
  } catch (err) {
    console.error('[reports] staff-compare options failed:', err);
    res.status(500).json({ error: 'Failed to load staff' });
  }
});

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const sendFile = (res, buf, type, filename) => {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  res.send(Buffer.from(buf));
};

router.post('/staff-compare', async (req, res) => {
  const role = String(req.user.role || '').toLowerCase();
  if (!['admin', 'superadmin'].includes(role)) return res.status(403).json({ error: 'Admins only' });
  const { staffIds, period, fromDate, toDate } = req.body || {};
  const ids = [...new Set((Array.isArray(staffIds) ? staffIds : []).map(Number))].filter((n) => Number.isInteger(n) && n > 0);
  if (ids.length !== 2) return res.status(400).json({ error: 'Pick two different staff members' });
  try {
    if (role !== 'superadmin') {
      const { rows } = await pool.query('SELECT id FROM staff WHERE id = ANY($1::int[]) AND centre_id = $2', [ids, req.user.centre_id]);
      if (rows.length !== 2) return res.status(403).json({ error: 'You can only compare staff of your own centre' });
    }
    const result = await getStaffComparison({ staffIds: ids, period, fromDate, toDate });
    if (result.staff.some((x) => !x)) return res.status(404).json({ error: 'Staff member not found' });
    if (req.body?.format === 'xlsx') {
      const names = Object.fromEntries([...BADGE_BY_KEY.entries()].map(([k, b]) => [k, b.name]));
      const buf = await buildStaffCompareWorkbook(result, names).xlsx.writeBuffer();
      const [a, b] = result.staff.map((x) => x.name.replace(/[^A-Za-z0-9]+/g, '_'));
      return sendFile(res, buf, XLSX_TYPE, `Staff_Comparison_${a}_vs_${b}_${result.metadata.fromDate}_to_${result.metadata.toDate}.xlsx`);
    }
    res.json(result);
  } catch (err) {
    console.error('[reports] staff-compare failed:', err);
    res.status(500).json({ error: 'Failed to compare staff' });
  }
});

/**
 * POST /api/reports/generate
 * Handles requests from ReportsSection.jsx
 */
router.post("/generate", async (req, res) => {
  try {
    const { 
      period, 
      fromDate, 
      toDate, 
      centreId, 
      staffId, 
      format, 
      reportIds: requestedIds 
    } = req.body;

    const role = String(req.user.role || '').toLowerCase();
    if (!['admin', 'superadmin', 'supervisor'].includes(role)) {
      return res.status(403).json({ error: 'Reports are for admins' });
    }
    // Centre reports show every centre's figures, so only a superadmin gets them
    const reportIds = (Array.isArray(requestedIds) ? requestedIds : [])
      .map(Number)
      .filter((id) => Number.isInteger(id) && (role === 'superadmin' || !CENTRE_REPORT_IDS.includes(id)));

    // 1. Security Check: Admin/Staff can only request their own centre
    const targetCentreId = req.user.role === 'superadmin'
        ? (centreId === 'all' ? null : centreId)
        : req.user.centre_id;

    // 2. Fetch Data from the Master Orchestrator (analyticsService.js)
    // We pass the raw parameters. The service will figure out the SQL.
    const reportData = await getReportData({
      reportIds,
      targetCentreId,
      staffId,
      period,
      fromDate,
      toDate
    });
    if (format !== 'preview') {
      if (targetCentreId) {
        const { rows: c } = await pool.query('SELECT name FROM centres WHERE id = $1', [targetCentreId]);
        reportData.metadata.centreName = c[0]?.name || null;
      } else reportData.metadata.centreName = 'All centres';
      if (req.body.reportName) reportData.metadata.reportName = String(req.body.reportName).slice(0, 80);
    }

    // 3. Handle 'Preview' format (Returns raw JSON to frontend)
    if (format === 'preview') {
      return res.json(reportData);
    }

    // 4. Handle File Exports (Passes JSON to builder utilities)
    let fileBuffer;
    let contentType;
    let fileExtension;

    switch (format) {
      case 'pdf':
        // Business Summary uses the same PDF the scheduled report sends (charts, heatmap)
        fileBuffer = reportIds.map(Number).includes(40)
          ? await buildReportPDF(reportData, reportIds.map(Number), {
              title: req.body.reportName || 'Business Summary',
              centreLabel: String(reportData.metadata.centreName || 'All centres').replace(/^akshaya\s+e[-\s]*centre\s+/i, ''),
            })
          : await buildPDF(reportData, reportIds);
        contentType = 'application/pdf';
        fileExtension = 'pdf';
        break;
      case 'excel':
      case 'xlsx': // the page sends xlsx
        fileBuffer = await buildExcel(reportData, reportIds);
        contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        fileExtension = 'xlsx';
        break;
      case 'csv':
        fileBuffer = await buildCSV(reportData, reportIds);
        contentType = 'text/csv';
        fileExtension = 'csv';
        break;
      default:
        return res.status(400).json({ error: "Unsupported export format" });
    }

    // 5. Send File to Frontend: named after the report when there is one
    const { fromDate: f, toDate: t } = reportData.metadata;
    const label = String(req.body.reportName || (reportIds.length === 1 ? `Report_${reportIds[0]}` : 'Akshaya_Reports')).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
    sendFile(res, fileBuffer, contentType, `${label}_${f}_to_${t}.${fileExtension}`);

  } catch (error) {
    console.error("Report Generation Error:", error);
    res.status(500).json({ error: "Failed to generate report" });
  }
});

// ==========================================
// EXPORT AUDIT LOGS
// ==========================================

// GET /api/reports/exports -> Fetch the last 10 global exports
router.get('/exports', authenticateToken, async (req, res) => {
    try {
        // We removed the WHERE staff_id = $1 so it shows ALL recent exports!
        const result = await pool.query(
            `SELECT file_name as name, file_size as size, TO_CHAR(created_at, 'YYYY-MM-DD') as date 
             FROM report_exports 
             ORDER BY created_at DESC LIMIT 10`
        );
        res.json(result.rows);
    } catch (error) {
        console.error('Error fetching export logs:', error);
        res.status(500).json({ error: 'Failed to fetch exports' });
    }
});

// POST /api/reports/exports -> Save a new export record
router.post('/exports', authenticateToken, async (req, res) => {
    const { fileName, fileSize } = req.body;
    try {
        // Make sure to use req.staff.id if req.user is undefined in your auth setup!
        const userId = req.user?.id || req.staff?.id || null; 
        
        await pool.query(
            'INSERT INTO report_exports (staff_id, file_name, file_size) VALUES ($1, $2, $3)',
            [userId, fileName, fileSize]
        );
        res.json({ success: true });
    } catch (error) {
        console.error('Error logging export:', error);
        res.status(500).json({ error: 'Failed to log export' });
    }
});

export default router;