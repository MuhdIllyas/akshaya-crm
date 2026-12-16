import express from "express";
import bcrypt from "bcryptjs";
import pool from "../db.js";
import jwt from "jsonwebtoken";
import { upload } from "../utils/upload.js";
import { logActivity } from "../utils/activityLogger.js";
import { orgUploadPath } from '../tenancy/uploads.js';
import { checkCountLimit } from '../tenancy/limits.js';
import fs from 'fs';
import { roleAllowed } from "../utils/roles.js";
import {
  backgroundUpload, cleanPhotoSettings, deleteBackgroundFile, isJpeg, saveBackgroundFile,
} from "../utils/photoBackground.js";
import { forgetStaffStatus, isActiveStatus } from "../utils/staffStatus.js";

const router = express.Router();

// Normalise an incoming date ("2026-10-16", "2026-10-16T00:00:00.000Z", "") to "YYYY-MM-DD" or null
const toDateOnly = (v) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (!s || s === "null" || s === "undefined") return null;
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
};

// Today's date in IST as "YYYY-MM-DD" (toISOString() gives the UTC date, which is yesterday before 05:30 IST)
const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

// ==============================================
// Middleware (case‑insensitive role check)
// ==============================================
export const authMiddleware = (allowedRoles) => async (req, res, next) => {
  const token = req.headers.authorization?.split(" ")[1];
  if (!token) {
    console.log("Auth middleware: No token provided");
    return res.status(401).json({ error: "No token provided" });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const result = await pool.query("SELECT role, centre_id FROM staff WHERE id = $1", [decoded.id]);
    if (result.rows.length === 0) {
      console.log(`Auth middleware: User not found for ID ${decoded.id}`);
      return res.status(401).json({ error: "User not found" });
    }

    // Normalize role to lowercase for comparison
    const userRole = result.rows[0].role.toLowerCase();
    if (!roleAllowed(userRole, allowedRoles)) {
      console.log(`Auth middleware: Role ${userRole} not allowed. Required: ${allowedRoles}`);
      return res.status(403).json({ error: "Unauthorized access" });
    }

    req.user = decoded;
    req.user.centre_id = result.rows[0].centre_id;
    next();
  } catch (err) {
    console.error("Auth middleware error:", err.message);
    res.status(401).json({ error: "Invalid or expired token" });
  }
};

// ==============================================
// 1. SELF‑PROFILE ROUTES (must come before /:id)
// ==============================================

// Shared: own profile + manager name + centre name
const getOwnProfile = async (id) => {
  const result = await pool.query(
    `SELECT s.id, s.username, s.name, s.role, s.department, s.email, s.phone, s.status,
      to_char(s.join_date, 'YYYY-MM-DD') AS "joinDate", s.photo, s.employee_id AS "employeeId",
      s.employment_type AS "employmentType",
      s.reports_to AS "reportsTo", m.name AS "reportsToName",
      to_char(s.dob, 'YYYY-MM-DD') AS dob, to_char(s.dob, 'YYYY-MM-DD') AS "dateOfBirth",
      s.gender, s.emergency_contact AS "emergencyContact",
      s.emergency_relationship AS "emergencyRelationship",
      s.centre_id AS "centreId", c.name AS "centreName",
      s.created_at
    FROM staff s
    LEFT JOIN staff m   ON m.id = s.reports_to
    LEFT JOIN centres c ON c.id = s.centre_id
    WHERE s.id = $1`,
    [id]
  );
  return result.rows[0] || null;
};

// Get logged‑in staff profile
router.get("/me", authMiddleware(["staff", "supervisor", "admin", "superadmin"]), async (req, res) => {
  try {
    const profile = await getOwnProfile(req.user.id);
    if (!profile) return res.status(404).json({ error: "Staff not found" });
    res.json(profile);
  } catch (err) {
    console.error("Error fetching own profile:", err);
    res.status(500).json({ error: "Server error" });
  }
});

// Update own profile
router.put("/me", authMiddleware(["staff", "supervisor", "admin", "superadmin"]), upload.single("photo"), async (req, res) => {
  const { name, phone, emergencyContact, emergencyRelationship } = req.body;

  // Only change the photo when a new file is uploaded; otherwise keep the existing one
  const newPhotoUrl = req.file ? `${orgUploadPath('staff').url}/${req.file.filename}` : null;

  try {
    const result = await pool.query(
      `UPDATE staff
       SET name = $1, phone = $2, emergency_contact = $3, emergency_relationship = $4,
           photo = COALESCE($5, photo)
       WHERE id = $6
       RETURNING id`,
      [name, phone, emergencyContact, emergencyRelationship, newPhotoUrl, req.user.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: "Staff not found" });

    const profile = await getOwnProfile(req.user.id);
    res.json(profile);
  } catch (err) {
    console.error("Error updating own profile:", err);
    res.status(500).json({ error: "Failed to update profile" });
  }
});

// Save the logged-in user's colour theme. Keep the list in sync with client/src/theme/themes.js.
const UI_THEMES = ["ocean", "indigo", "emerald", "teal", "plum", "terracotta", "slate"];
router.put("/me/theme", authMiddleware(["staff", "supervisor", "admin", "superadmin"]), async (req, res) => {
  const { theme } = req.body || {};
  // "photo" (their own background picture) only once a photo has been uploaded.
  if (theme !== "photo" && !UI_THEMES.includes(theme)) return res.status(400).json({ error: "Unknown theme" });
  try {
    if (theme === "photo") {
      const { rowCount } = await pool.query(
        "UPDATE staff SET ui_theme = 'photo' WHERE id = $1 AND ui_photo IS NOT NULL", [req.user.id]
      );
      if (rowCount === 0) return res.status(400).json({ error: "Upload a photo first" });
      return res.json({ ui_theme: theme });
    }
    await pool.query("UPDATE staff SET ui_theme = $1 WHERE id = $2", [theme, req.user.id]);
    res.json({ ui_theme: theme });
  } catch (err) {
    console.error("Error saving theme:", err);
    res.status(500).json({ error: "Failed to save theme" });
  }
});

// Background photo: upload a new one and use it. `settings` is the JSON described in utils/photoBackground.js.
router.post("/me/background", authMiddleware(["staff", "supervisor", "admin", "superadmin"]), backgroundUpload, async (req, res) => {
  if (!isJpeg(req.file?.buffer)) return res.status(400).json({ error: "Please choose a photo" });
  let settings = null;
  try {
    settings = cleanPhotoSettings(JSON.parse(req.body.settings));
  } catch {
    // Not JSON: handled below
  }
  if (!settings) return res.status(400).json({ error: "Could not read the photo's colours" });

  let url = null;
  try {
    const before = await pool.query("SELECT ui_photo FROM staff WHERE id = $1", [req.user.id]);
    if (before.rows.length === 0) return res.status(404).json({ error: "Staff not found" });
    url = await saveBackgroundFile(req.file.buffer);
    await pool.query(
      "UPDATE staff SET ui_photo = $1, ui_photo_settings = $2, ui_theme = 'photo' WHERE id = $3",
      [url, JSON.stringify(settings), req.user.id]
    );
    await deleteBackgroundFile(before.rows[0].ui_photo);
    res.json({ ui_theme: "photo", ui_photo: url, ui_photo_settings: settings });
  } catch (err) {
    console.error("Error saving background photo:", err);
    await deleteBackgroundFile(url);
    res.status(500).json({ error: "Failed to save the photo" });
  }
});

// Background photo: colour picked, blur and card strength.
router.put("/me/background", authMiddleware(["staff", "supervisor", "admin", "superadmin"]), async (req, res) => {
  const settings = cleanPhotoSettings(req.body);
  if (!settings) return res.status(400).json({ error: "Invalid background settings" });
  try {
    const { rowCount } = await pool.query(
      "UPDATE staff SET ui_photo_settings = $1 WHERE id = $2 AND ui_photo IS NOT NULL",
      [JSON.stringify(settings), req.user.id]
    );
    if (rowCount === 0) return res.status(400).json({ error: "Upload a photo first" });
    res.json({ ui_photo_settings: settings });
  } catch (err) {
    console.error("Error saving background settings:", err);
    res.status(500).json({ error: "Failed to save the background settings" });
  }
});

// Background photo: delete it and go back to the default theme.
router.delete("/me/background", authMiddleware(["staff", "supervisor", "admin", "superadmin"]), async (req, res) => {
  try {
    const before = await pool.query("SELECT ui_photo FROM staff WHERE id = $1", [req.user.id]);
    await pool.query(
      `UPDATE staff SET ui_photo = NULL, ui_photo_settings = NULL,
              ui_theme = CASE WHEN ui_theme = 'photo' THEN NULL ELSE ui_theme END
        WHERE id = $1`,
      [req.user.id]
    );
    await deleteBackgroundFile(before.rows[0]?.ui_photo);
    res.json({ ui_photo: null });
  } catch (err) {
    console.error("Error removing background photo:", err);
    res.status(500).json({ error: "Failed to remove the photo" });
  }
});

// Today's birthdays in the logged-in user's centre (IST date)
router.get("/birthdays/today", authMiddleware(["staff", "supervisor", "admin", "superadmin"]), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, photo, role
       FROM staff
       WHERE dob IS NOT NULL
         AND status = 'Active'
         AND centre_id = $1
         AND EXTRACT(MONTH FROM dob) = EXTRACT(MONTH FROM (NOW() AT TIME ZONE 'Asia/Kolkata'))
         AND EXTRACT(DAY   FROM dob) = EXTRACT(DAY   FROM (NOW() AT TIME ZONE 'Asia/Kolkata'))
       ORDER BY name`,
      [req.user.centre_id]
    );
    res.json(result.rows.map(r => ({ ...r, isMe: Number(r.id) === Number(req.user.id) })));
  } catch (err) {
    console.error("Error fetching birthdays:", err);
    res.status(500).json({ error: "Failed to fetch birthdays" });
  }
});

// Change own password
router.post("/me/change-password", authMiddleware(["staff", "supervisor", "admin", "superadmin"]), async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  try {
    const userResult = await pool.query("SELECT password FROM staff WHERE id = $1", [req.user.id]);
    if (userResult.rows.length === 0) return res.status(404).json({ error: "User not found" });
    const match = await bcrypt.compare(currentPassword, userResult.rows[0].password);
    if (!match) return res.status(401).json({ error: "Current password is incorrect" });
    const hashedNew = await bcrypt.hash(newPassword, 10);
    await pool.query("UPDATE staff SET password = $1 WHERE id = $2", [hashedNew, req.user.id]);
    res.json({ message: "Password updated successfully" });
  } catch (err) {
    console.error("Password change error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

// ==============================================
// 2. ADMIN/SUPERADMIN ROUTES (operate on other staff)
// ==============================================

// Add new staff member
router.post("/add", authMiddleware(["admin", "superadmin"]), upload.single('photo'), async (req, res) => {
  // Plan limit on active staff (superadmins don't count)
  if (String(req.body?.role || '').toLowerCase() !== 'superadmin') {
    const over = await checkCountLimit('staff');
    if (over) {
      if (req.file?.path) fs.unlink(req.file.path, () => {}); // don't keep the uploaded file
      return res.status(over.status).json(over.body);
    }
  }
  const client = await pool.connect();
  try {
    const {
      username,
      name,
      role,
      department,
      email,
      phone,
      status,
      joinDate,
      employeeId,
      employmentType,
      reportsTo,
      salary,
      dateOfBirth,
      gender,
      emergencyContact,
      emergencyRelationship,
      centre_id,
      password,
      permissions,
      start_time,
      end_time,
      effective_from,
    } = req.body;

    // ==========================================
    // NEW: Handle the photo URL from Multer
    // ==========================================
    let photoUrl = req.body.photo || null; 
    if (req.file) {
      // If a file was uploaded, save the public URL to the database
      photoUrl = `${orgUploadPath('staff').url}/${req.file.filename}`;
    }

    if (!username || !name || !role || !email || !password) {
      return res.status(400).json({ error: "Username, name, role, email, and password are required" });
    }
    if (role !== "superadmin" && role !== "admin" && (!start_time || !end_time || !effective_from)) {
      return res.status(400).json({ error: "Start time, end time, and effective from date are required for non-superadmin roles" });
    }

    const centreId = req.user.role === "admin" ? req.user.centre_id : centre_id;
    if (!centreId && role !== "superadmin") {
      return res.status(400).json({ error: "Centre ID is required for non-superadmin roles" });
    }

    if (centreId) {
      const centreCheck = await client.query("SELECT id FROM centres WHERE id = $1", [centreId]);
      if (centreCheck.rows.length === 0) {
        return res.status(400).json({ error: "Invalid centre ID" });
      }
    }

    const existingUser = await client.query(
      "SELECT id FROM staff WHERE username = $1 OR email = $2",
      [username, email]
    );
    if (existingUser.rows.length > 0) {
      return res.status(400).json({ error: "Username or email already exists" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    await client.query("BEGIN");

    const staffResult = await client.query(
      `INSERT INTO staff (
        username, name, role, department, email, phone, status, join_date, photo,
        employee_id, employment_type, reports_to, salary, dob, gender,
        emergency_contact, emergency_relationship, centre_id, created_at, password,
        permissions
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
        $16, $17, $18, NOW(), $19, $20)
      RETURNING id, username, name, role, department, email, phone, status,
        to_char(join_date, 'YYYY-MM-DD') AS "joinDate", photo, employee_id AS "employeeId",
        employment_type AS "employmentType", reports_to AS "reportsTo",
        salary, to_char(dob, 'YYYY-MM-DD') AS dob, to_char(dob, 'YYYY-MM-DD') AS "dateOfBirth",
        gender, emergency_contact AS "emergencyContact",
        emergency_relationship AS "emergencyRelationship", centre_id AS "centreId",
        created_at`,
      [
        username, name, role, department || null, email, phone || null, status || "Active",
        toDateOnly(joinDate) || todayIST(), 
        photoUrl, // <-- CHANGED: Using our new photoUrl variable here
        employeeId || null,
        employmentType || null, reportsTo || null, salary || null, toDateOnly(dateOfBirth ?? req.body.dob),
        gender || null, emergencyContact || null, emergencyRelationship || null,
        centreId || null, hashedPassword, permissions || null,
      ]
    );

    const newStaff = staffResult.rows[0];

    // ==========================================
    // 🔥 NEW: Automatically generate their first effective-dated salary structure
    // ==========================================
    await client.query(`
      INSERT INTO salary_structures (
          staff_id, basic_salary, hourly_service_revenue_target, 
          ta, fa, effective_from, created_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
    `, [
      newStaff.id, 
      salary || 0, // Pulled from the request body
      0,           // Default revenue target (Admin can adjust later)
      0,           // Default TA
      0,           // Default FA
      toDateOnly(joinDate) || todayIST(), // Starts on their join date
      req.user.id  // The admin creating the user
    ]);
    // ==========================================

    if (start_time && end_time && effective_from && role !== "superadmin") {
      const [startHour, startMinute] = start_time.split(':').map(Number);
      const [endHour, endMinute] = end_time.split(':').map(Number);
      let standardHours = endHour - startHour + (endMinute - startMinute) / 60;
      if (standardHours < 0) standardHours += 24;
      await client.query(
        `INSERT INTO staff_schedules (staff_id, centre_id, start_time, end_time, standard_hours, effective_from, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
        [newStaff.id, centreId, start_time, end_time, standardHours, effective_from]
      );
    }

    await client.query(
      `INSERT INTO activity_log (staff_id, action, timestamp, details) VALUES ($1, $2, $3, $4)`,
      [req.user.id, "staff_created", new Date(), `Created staff: ${newStaff.username} (ID: ${newStaff.id})`]
    );

    if (role === "admin") {
      await client.query("UPDATE centres SET admin_id = $1 WHERE id = $2", [newStaff.id, centreId]);
    }

    await client.query("COMMIT");

    await logActivity({
      centre_id: centreId,
      related_type: 'staff',
      related_id: newStaff.id,
      action: 'Staff Added',
      description: `New staff member ${name} (${role}) added`,
      performed_by: req.user.id,
      performed_by_role: req.user.role
    });

    res.status(201).json({ message: "Staff created successfully", staff: newStaff, password });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error adding staff:", err.message);
    if (err.code === "23505") return res.status(400).json({ error: "Username or email already exists" });
    if (err.code === "23502") return res.status(400).json({ error: `Missing required field: ${err.column}` });
    res.status(500).json({ error: "Server error" });
  } finally {
    client.release();
  }
});

// Get all staff (for reportsTo dropdown and other uses)
router.get("/all", authMiddleware(["admin", "superadmin"]), async (req, res) => {
  try {
    const centreParam = req.query.centre_id ?? req.query.centreId;
    const centreId = req.user.role === "admin"
      ? req.user.centre_id
      : (centreParam && centreParam !== "all" ? centreParam : null);  
    const roleFilter = req.query.role ? req.query.role.split(",") : null;
    let query = `
      SELECT 
        s.id, s.username, s.name, s.role, s.department, s.email, s.phone, s.status,
        to_char(s.join_date, 'YYYY-MM-DD') AS "joinDate", s.photo, s.employee_id AS "employeeId",
        s.employment_type AS "employmentType", s.reports_to AS "reportsTo",
        s.salary, to_char(s.dob, 'YYYY-MM-DD') AS dob, to_char(s.dob, 'YYYY-MM-DD') AS "dateOfBirth",
        s.gender, s.emergency_contact AS "emergencyContact",
        s.emergency_relationship AS "emergencyRelationship", s.centre_id AS "centreId",
        s.created_at,
        ss.start_time, ss.end_time, to_char(ss.effective_from, 'YYYY-MM-DD') AS effective_from,
        COALESCE(
          (SELECT json_agg(activity)
           FROM (SELECT json_build_object('action', al.action, 'timestamp', al.timestamp, 'details', al.details) AS activity
                 FROM activity_log al WHERE al.staff_id = s.id ORDER BY al.timestamp DESC LIMIT 5) sub),
          '[]'::json
        ) AS recent_activity
      FROM staff s
      LEFT JOIN staff_schedules ss ON s.id = ss.staff_id 
        AND ss.effective_from = (SELECT effective_from FROM staff_schedules WHERE staff_id = s.id ORDER BY effective_from DESC LIMIT 1)
    `;
    const params = [];
    let conditions = [];

    if (centreId) {
      conditions.push(`s.centre_id = $${params.length + 1}`);
      params.push(Number(centreId));
    }
    if (roleFilter) {
      conditions.push(`s.role = ANY($${params.length + 1})`);
      params.push(roleFilter);
    }
    if (conditions.length) query += ` WHERE ${conditions.join(" AND ")}`;
    query += " ORDER BY s.join_date DESC";

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error("Error fetching staff:", err.message);
    res.status(500).json({ error: "Failed to fetch staff data" });
  }
});

// Change password for another user (admin / superadmin only)
router.post("/users/change-password", authMiddleware(["admin", "superadmin"]), async (req, res) => {
  const { username, currentPassword, newPassword } = req.body;
  if (!username || !currentPassword || !newPassword) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  const client = await pool.connect();
  try {
    const userResult = await client.query("SELECT password FROM staff WHERE username = $1", [username]);
    if (userResult.rows.length === 0) return res.status(404).json({ error: "User not found" });
    const match = await bcrypt.compare(currentPassword, userResult.rows[0].password);
    if (!match) return res.status(401).json({ error: "Current password is incorrect" });
    const hashedNew = await bcrypt.hash(newPassword, 10);
    await client.query("UPDATE staff SET password = $1 WHERE username = $2", [hashedNew, username]);
    res.json({ message: "Password updated successfully" });
  } catch (err) {
    console.error("Change password error:", err.message);
    res.status(500).json({ error: "Server error" });
  } finally {
    client.release();
  }
});

// ==============================================
// STAFF DASHBOARD (Real data)
// ==============================================
router.get('/dashboard', authMiddleware(['staff']), async (req, res) => {
  const staffId = req.user.id;

  try {
    // 1️⃣ Token statistics (only tokens assigned to this staff)
    const tokenStats = await pool.query(`
      SELECT 
        COUNT(*) FILTER (WHERE staff_id = $1) AS total_assigned,
        COUNT(*) FILTER (WHERE staff_id = $1 AND status = 'pending') AS pending,
        COUNT(*) FILTER (WHERE staff_id = $1 AND status IN ('in-progress','processing')) AS in_progress,
        COUNT(*) FILTER (WHERE staff_id = $1 AND status = 'completed') AS completed,
        COUNT(*) FILTER (WHERE staff_id = $1 AND type = 'campaign') AS campaign
      FROM tokens
      WHERE staff_id = $1
    `, [staffId]);

    const totalAssigned = parseInt(tokenStats.rows[0].total_assigned || 0);
    const pending = parseInt(tokenStats.rows[0].pending || 0);
    const inProgress = parseInt(tokenStats.rows[0].in_progress || 0);
    const completed = parseInt(tokenStats.rows[0].completed || 0);
    const campaign = parseInt(tokenStats.rows[0].campaign || 0);
    const completionRate = totalAssigned > 0 ? Math.round((completed / totalAssigned) * 100) : 0;

    // 2️⃣ Average service time (minutes) from completed service entries
    const avgServiceTimeRes = await pool.query(`
      SELECT AVG(EXTRACT(EPOCH FROM (updated_at - created_at)) / 60) AS avg_minutes
      FROM service_entries
      WHERE staff_id = $1 AND status = 'completed' AND updated_at IS NOT NULL
    `, [staffId]);

    const avgMinutes = avgServiceTimeRes.rows[0].avg_minutes
      ? Math.round(avgServiceTimeRes.rows[0].avg_minutes)
      : 0;
    const avgServiceTime = avgMinutes > 0 ? `${avgMinutes}min` : 'N/A';

    // 3️⃣ Customer satisfaction (average service rating from submitted reviews)
    const satisfactionRes = await pool.query(`
      SELECT AVG(service_rating) AS avg_rating
      FROM service_reviews
      WHERE staff_id = $1 AND is_submitted = true
    `, [staffId]);

    const avgRating = satisfactionRes.rows[0].avg_rating
      ? parseFloat(satisfactionRes.rows[0].avg_rating).toFixed(1)
      : 0;
    const customerSatisfaction = avgRating > 0 ? `${avgRating}/5` : 'N/A';

    // 4️⃣ Recent activity (last 5 service entries)
    const recentActivity = await pool.query(`
      SELECT 
        se.id, 
        se.customer_name, 
        se.created_at, 
        se.status, 
        s.name AS service_name
      FROM service_entries se
      LEFT JOIN services s ON se.category_id = s.id
      WHERE se.staff_id = $1
      ORDER BY se.created_at DESC
      LIMIT 5
    `, [staffId]);

    const formattedRecent = recentActivity.rows.map(entry => ({
      id: entry.id,
      customerName: entry.customer_name,
      serviceName: entry.service_name,
      status: entry.status,
      createdAt: entry.created_at,
    }));

    res.json({
      success: true,
      data: {
        metrics: {
          totalTokens: totalAssigned,
          pending,
          inProgress,
          completed,
          campaign,
          completionRate,
          avgServiceTime,
          customerSatisfaction,
        },
        recentActivity: formattedRecent,
      },
    });
  } catch (err) {
    console.error('Error fetching staff dashboard:', err);
    res.status(500).json({ error: 'Failed to fetch dashboard data' });
  }
});

// ==============================================
// 3. GENERIC /:id ROUTES (must come after /me)
// ==============================================

// Get staff by ID
router.get("/:id", authMiddleware(["admin", "superadmin"]), async (req, res) => {
  const client = await pool.connect();
  const { id } = req.params;
  const limit = parseInt(req.query.limit) || 10;
  const offset = parseInt(req.query.offset) || 0;

  try {
    const staffResult = await client.query(
      `SELECT s.id, s.username, s.name, s.role, s.department, s.email, s.phone, s.status,
        to_char(s.join_date, 'YYYY-MM-DD') AS "joinDate", s.photo, s.employee_id AS "employeeId",
        s.employment_type AS "employmentType",
        s.reports_to AS "reportsTo", m.name AS "reportsToName",
        s.salary, to_char(s.dob, 'YYYY-MM-DD') AS dob, to_char(s.dob, 'YYYY-MM-DD') AS "dateOfBirth",
        s.gender, s.emergency_contact AS "emergencyContact",
        s.emergency_relationship AS "emergencyRelationship",
        s.centre_id AS "centreId", c.name AS "centreName",
        s.created_at
      FROM staff s
      LEFT JOIN staff m   ON m.id = s.reports_to
      LEFT JOIN centres c ON c.id = s.centre_id
      WHERE s.id = $1`,
      [id]
    );
    if (staffResult.rows.length === 0) return res.status(404).json({ error: "Staff not found" });
    const staffData = staffResult.rows[0];

    if (req.user.role === "admin") {
      const isDifferentCentre = Number(req.user.centre_id) !== Number(staffData.centreId);
      const isSuperadminTarget = staffData.role === "superadmin";
      if (isDifferentCentre || isSuperadminTarget) {
        return res.status(403).json({ error: "Unauthorized access to this staff profile" });
      }
    }

    const activityResult = await client.query(
      `SELECT action, timestamp, details FROM activity_log WHERE staff_id = $1 ORDER BY timestamp DESC LIMIT $2 OFFSET $3`,
      [id, limit, offset]
    );
    staffData.recentActivity = activityResult.rows;
    res.json(staffData);
  } catch (err) {
    console.error("Error fetching staff by ID:", err.message);
    res.status(500).json({ error: "Server error" });
  } finally {
    client.release();
  }
});

// Delete staff by ID
router.delete("/:id", authMiddleware(["admin", "superadmin"]), async (req, res) => {
  const client = await pool.connect();
  const { id } = req.params;
  try {
    await client.query("BEGIN");
    const staffResult = await client.query("SELECT centre_id, username, name FROM staff WHERE id = $1", [id]);
    if (staffResult.rows.length === 0) return res.status(404).json({ error: "Staff not found" });
    const staff = staffResult.rows[0];
    if (req.user.role === "admin" && req.user.centre_id !== staff.centre_id) {
      return res.status(403).json({ error: "Unauthorized to delete this staff member" });
    }
    await client.query(
      `INSERT INTO activity_log (staff_id, action, timestamp, details) VALUES ($1, $2, $3, $4)`,
      [req.user.id, "staff_deleted", new Date(), `Deleted staff: ${staff.username} (ID: ${id})`]
    );
    await client.query("DELETE FROM staff WHERE id = $1", [id]);
    await client.query("UPDATE centres SET admin_id = NULL WHERE admin_id = $1", [id]);
    await client.query("COMMIT");
    await logActivity({
      centre_id: staff.centre_id,
      related_type: 'staff',
      related_id: id,
      action: 'Staff Deleted',
      description: `Staff member ${staff.name} (${staff.username}) removed`,
      performed_by: req.user.id,
      performed_by_role: req.user.role
    });
    res.json({ message: "Staff deleted successfully" });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error deleting staff:", err.message);
    res.status(500).json({ error: "Failed to delete staff" });
  } finally {
    client.release();
  }
});

// Get staff schedule by ID
router.get("/schedule/:id", authMiddleware(["admin", "superadmin"]), async (req, res) => {
  const { id } = req.params;
  const { date } = req.query;
  const client = await pool.connect();
  try {
    const staffCheck = await client.query("SELECT role, centre_id FROM staff WHERE id = $1", [id]);
    if (staffCheck.rows.length === 0) return res.status(404).json({ error: "Staff not found" });
    const { role, centre_id } = staffCheck.rows[0];
    if (req.user.role === "admin" && req.user.centre_id !== centre_id) {
      return res.status(403).json({ error: "Unauthorized to access this staff member's schedule" });
    }
    if (role === "superadmin") return res.json({});
    const result = await client.query(
      `SELECT start_time, end_time, standard_hours, effective_from::text
       FROM staff_schedules
       WHERE staff_id = $1 AND effective_from <= $2 AND (effective_to IS NULL OR effective_to >= $2)
       ORDER BY effective_from DESC LIMIT 1`,
      [id, toDateOnly(date) || todayIST()]
    );
    res.json(result.rows[0] || {});
  } catch (err) {
    console.error("Error fetching staff schedule:", err.message);
    res.status(500).json({ error: "Failed to fetch staff schedule" });
  } finally {
    client.release();
  }
});

// Update staff by ID
router.put("/:id", authMiddleware(["admin", "superadmin"]), upload.single('photo'), async (req, res) => {
  const { id } = req.params;
  const {
    username, name, role, department, email, phone, status, joinDate,
    employeeId, employmentType, reportsTo, salary, dateOfBirth, gender,
    emergencyContact, emergencyRelationship, centre_id, permissions,
    start_time, end_time, effective_from,
  } = req.body; // 'photo' removed from destructuring

  // Photo: a new upload wins; otherwise keep the stored photo (COALESCE in the UPDATE).
  // Only accept a stored relative path from the body, never a full URL or base64 preview.
  let photoUrl = null;
  if (req.file) {
    photoUrl = `${orgUploadPath('staff').url}/${req.file.filename}`;
  } else if (typeof req.body.photo === "string" && req.body.photo.startsWith("/uploads/")) {
    photoUrl = req.body.photo;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // MODIFIED: include salary in the SELECT
    const staffCheck = await client.query("SELECT id, centre_id, role, salary, status, to_char(dob, 'YYYY-MM-DD') AS dob FROM staff WHERE id = $1", [id]);
    if (staffCheck.rows.length === 0) return res.status(404).json({ error: "Staff not found" });
    const existingStaff = staffCheck.rows[0];

    if (req.user.role === "admin") {
      const isDifferentCentre = Number(req.user.centre_id) !== Number(existingStaff.centre_id);
      const isSuperadminTarget = existingStaff.role === "superadmin";
      if (isDifferentCentre || isSuperadminTarget) {
        await client.query("ROLLBACK");
        return res.status(403).json({ error: "Unauthorized access: You cannot edit this staff member" });
      }
    }

    // Setting yourself On Leave / Terminated would lock you out on the spot.
    if (Number(id) === Number(req.user.id) && isActiveStatus(existingStaff.status) && !isActiveStatus(status || "Active")) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "You can't change your own status. Ask another admin to do it." });
    }

    // DOB: accept either "dateOfBirth" or "dob" from the form.
    // If the form didn't send a DOB field at all, keep what's already stored.
    const dobSent = "dateOfBirth" in req.body || "dob" in req.body;
    const finalDob = dobSent
      ? toDateOnly(req.body.dob ?? req.body.dateOfBirth)
      : existingStaff.dob;

    const targetCentreId = req.user.role === "admin" ? req.user.centre_id : centre_id;
    if (!targetCentreId && role !== "superadmin") {
      return res.status(400).json({ error: "Centre ID is required" });
    }
    if (!username || !name || !role || !email) {
      return res.status(400).json({ error: "Username, name, role, and email are required" });
    }
    if (role !== "superadmin" && (!start_time || !end_time || !effective_from)) {
      return res.status(400).json({ error: "Schedule details are required" });
    }

    const result = await client.query(
      `UPDATE staff SET username=$1, name=$2, role=$3, department=$4, email=$5, phone=$6, status=$7,
        join_date=$8, photo=COALESCE($9, photo), employee_id=$10, employment_type=$11, reports_to=$12,
        salary=$13, dob=$14, gender=$15, emergency_contact=$16, emergency_relationship=$17,
        centre_id=$18, permissions=COALESCE($19, permissions) WHERE id=$20
      RETURNING id, username, name, role, department, email, phone, status,
        to_char(join_date, 'YYYY-MM-DD') AS "joinDate", photo, employee_id AS "employeeId",
        employment_type AS "employmentType", reports_to AS "reportsTo",
        salary, to_char(dob, 'YYYY-MM-DD') AS dob, to_char(dob, 'YYYY-MM-DD') AS "dateOfBirth",
        gender, emergency_contact AS "emergencyContact",
        emergency_relationship AS "emergencyRelationship", centre_id AS "centreId",
        created_at`,
      [
        username, name, role, department || null, email, phone || null, status || "Active",
        toDateOnly(joinDate) || todayIST(),
        photoUrl, // <-- CHANGED: Using our new photoUrl variable here
        employeeId || null,
        employmentType || null, reportsTo || null, salary || null, finalDob,
        gender || null, emergencyContact || null, emergencyRelationship || null,
        targetCentreId || null, permissions || null, id
      ]
    );

    const updatedStaff = result.rows[0];

    // ==========================================
    // 🔥 NEW: Version the Salary Structure if Basic Salary changed
    // ==========================================
    const oldSalary = Number(existingStaff.salary) || 0;
    const newSalary = Number(salary) || 0;

    if (oldSalary !== newSalary) {
      // 1. Close the old structure (Set effective_to to yesterday)
      await client.query(`
          UPDATE salary_structures 
          SET effective_to = CURRENT_DATE - INTERVAL '1 day', status = 'archived'
          WHERE staff_id = $1 AND effective_to IS NULL
      `, [id]);

      // 2. Fetch their existing targets/TA/FA so they don't get lost
      const previousStructure = await client.query(`
          SELECT hourly_service_revenue_target, ta, fa 
          FROM salary_structures 
          WHERE staff_id = $1 
          ORDER BY id DESC LIMIT 1
      `, [id]);

      const hourlyTarget = previousStructure.rows.length > 0 ? previousStructure.rows[0].hourly_service_revenue_target : 0;
      const ta = previousStructure.rows.length > 0 ? previousStructure.rows[0].ta : 0;
      const fa = previousStructure.rows.length > 0 ? previousStructure.rows[0].fa : 0;

      // 3. Create the new structure (Effective from today)
      await client.query(`
          INSERT INTO salary_structures (
              staff_id, basic_salary, hourly_service_revenue_target,
              ta, fa, effective_from, created_by
          ) VALUES ($1, $2, $3, $4, $5, CURRENT_DATE, $6)
      `, [id, newSalary, hourlyTarget, ta, fa, req.user.id]);
    }
    // ==========================================

    if (start_time && end_time && effective_from && role !== "superadmin") {
      const [startHour, startMinute] = start_time.split(':').map(Number);
      const [endHour, endMinute] = end_time.split(':').map(Number);
      let standardHours = endHour - startHour + (endMinute - startMinute) / 60;
      if (standardHours < 0) standardHours += 24;
      const existingSchedule = await client.query(
        `SELECT id FROM staff_schedules WHERE staff_id = $1 AND effective_from = $2`,
        [id, effective_from]
      );
      if (existingSchedule.rows.length > 0) {
        await client.query(
          `UPDATE staff_schedules SET start_time=$1, end_time=$2, standard_hours=$3, updated_at=NOW()
           WHERE staff_id=$4 AND effective_from=$5`,
          [start_time, end_time, standardHours, id, effective_from]
        );
      } else {
        await client.query(
          `INSERT INTO staff_schedules (staff_id, centre_id, start_time, end_time, standard_hours, effective_from, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
          [id, targetCentreId, start_time, end_time, standardHours, effective_from]
        );
      }
    }

    await client.query(
      `INSERT INTO activity_log (staff_id, action, timestamp, details) VALUES ($1, $2, $3, $4)`,
      [req.user.id, "staff_updated", new Date(), `Updated staff: ${username} (ID: ${id})`]
    );

    if (role === "admin") {
      await client.query("UPDATE centres SET admin_id = $1 WHERE id = $2", [id, targetCentreId]);
    } else {
      await client.query("UPDATE centres SET admin_id = NULL WHERE admin_id = $1", [id]);
    }

    await client.query("COMMIT");
    forgetStaffStatus(id); // a status change takes effect on their very next request

    await logActivity({
      centre_id: targetCentreId || existingStaff.centre_id,
      related_type: 'staff',
      related_id: id,
      action: 'Staff Updated',
      description: `Staff member ${name} (${role}) information updated`,
      performed_by: req.user.id,
      performed_by_role: req.user.role
    });

    res.status(200).json({ message: "Staff updated successfully", staff: updatedStaff });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Update failed:", err.message);
    if (err.code === "23505") return res.status(400).json({ error: "Username or email already exists" });
    res.status(500).json({ error: "Failed to update staff" });
  } finally {
    client.release();
  }
});

export default router;