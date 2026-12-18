import { dateLabelSql } from "../utils/bills.js";
import express from 'express';
import pool from '../db.js';
import jwt from 'jsonwebtoken';
import { io } from '../server.js';
import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { logActivity } from "../utils/activityLogger.js"; 

import { createReviewRequest } from './reviews.js';
import { aadhaarColumns, hashAadhaar, digitsOnly, linkEntryToCustomerByAadhaar } from '../utils/aadhaar.js';
import { staffCustomerCentre, isCustomerAtCentre, bookingInCentreSql } from '../utils/customerCentres.js';
import { triggerNotification } from '../utils/communication/notificationEngine.js';
import { isStaffLike } from "../utils/roles.js";
import { parseYear, yearBounds, currentYearIST } from "../utils/dates.js";
import { describeStatus, resolveStatusList, currentStatus, findStatus, statusForStage, progressFor, normalizeStage, setInitialStatus } from "../utils/statusLists.js";
import { closeFollowUps } from "../utils/statusFollowUps.js";
import { describeFields, resolveFields, applyValues, missingFields, missingMessage, APPLICATION_NUMBER } from "../utils/trackingFields.js";

const router = express.Router();

// Helper to format DB Dates reliably to YYYY-MM-DD
const formatYMD = (date) => {
  if (!date) return null;
  const d = new Date(date);
  if (isNaN(d.getTime())) return null;
  // India date, whatever zone the server clock is in
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
};

// Format service tracking status for activity history
const formatStatusLabel = (status) => {
  if (!status) return 'Unknown';

  const labels = {
    pending: 'Pending',
    in_progress: 'In Progress',
    completed: 'Completed',
    rejected: 'Rejected',
    resubmit: 'Resubmit',
    paid: 'Paid'
  };

  return labels[status] || status;
};

// Simple per-IP limit for the public lookup below, so application numbers
// can't be guessed by trying many phone numbers.
const findAttempts = new Map(); // ip -> { count, resetAt }
const FIND_LIMIT = 10;
const FIND_WINDOW_MS = 15 * 60 * 1000;

function tooManyFindAttempts(ip) {
  const now = Date.now();
  const entry = findAttempts.get(ip);
  if (!entry || entry.resetAt < now) {
    findAttempts.set(ip, { count: 1, resetAt: now + FIND_WINDOW_MS });
    if (findAttempts.size > 5000) {
      for (const [key, val] of findAttempts) if (val.resetAt < now) findAttempts.delete(key);
    }
    return false;
  }
  entry.count += 1;
  return entry.count > FIND_LIMIT;
}

/**
 * POST /api/servicetracking/public/find
 * PUBLIC ROUTE: { applicationNumber, phone } -> { token }
 * Turns an application number into the private tracking link token, but only
 * when the mobile number given matches the one on the application. The token
 * then opens the normal public tracking page (/track/:token).
 */
router.post('/public/find', async (req, res) => {
  res.set('Cache-Control', 'no-store');

  const applicationNumber = String(req.body?.applicationNumber || '').trim();
  const phone10 = String(req.body?.phone || '').replace(/\D/g, '').slice(-10);

  if (!applicationNumber || applicationNumber.length > 50 || phone10.length !== 10) {
    return res.status(400).json({ error: 'Enter the application number and the 10-digit mobile number.' });
  }

  if (tooManyFindAttempts(req.ip)) {
    return res.status(429).json({ error: 'Too many tries. Please wait a few minutes and try again.' });
  }

  try {
    const result = await pool.query(
      `SELECT st.public_token
         FROM service_tracking st
         JOIN service_entries se ON st.service_entry_id = se.id
        WHERE LOWER(TRIM(st.application_number)) = LOWER($1)
          AND RIGHT(regexp_replace(COALESCE(se.phone, ''), '\\D', '', 'g'), 10) = $2
          AND st.public_token IS NOT NULL
        ORDER BY se.created_at DESC
        LIMIT 1`,
      [applicationNumber, phone10]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: 'No application found with this number and mobile number. Check both, or contact your centre.'
      });
    }

    res.json({ token: result.rows[0].public_token });
  } catch (err) {
    console.error('Public tracking lookup error:', err);
    res.status(500).json({ error: 'Could not look up the application. Please try again.' });
  }
});

/**
 * GET /api/servicetracking/public/status/:identifier
 * PUBLIC ROUTE: tracking data by the private link token (public_token)
 */
router.get('/public/status/:identifier', async (req, res) => {
  const identifier = (req.params.identifier || '').trim();

  if (!identifier || identifier === 'undefined' || identifier.length > 50) {
    return res.status(400).json({ error: 'Invalid tracking link.' });
  }

  res.set('Cache-Control', 'no-store');

  try {

    const result = await pool.query(
      `SELECT 
        st.id AS tracking_id,
        st.application_number,
        st.status,
        st.current_step,
        st.progress,
        st.estimated_delivery,
        st.notes,
        st.status_key,
        (st.status_changed_at AT TIME ZONE current_setting('TimeZone')) AS status_changed_at,
        s.status_list AS service_status_list,
        sub.status_list AS sub_status_list,
        se.customer_name,
        se.created_at,
        s.name AS service_name,
        sub.name AS subcategory_name,
        COALESCE(asg.name, se_staff.name) AS handled_by,
        COALESCE(c.name, 'Akshaya Sahayi') AS centre_name,
        COALESCE(c.phone, se_staff.phone, '') AS centre_phone
      FROM service_tracking st
      LEFT JOIN service_entries se ON st.service_entry_id = se.id
      LEFT JOIN services s ON se.category_id = s.id
      LEFT JOIN subcategories sub ON se.subcategory_id = sub.id
      LEFT JOIN staff asg ON st.assigned_to = asg.id
      LEFT JOIN staff se_staff ON se.staff_id = se_staff.id
      LEFT JOIN centres c ON se_staff.centre_id = c.id
      WHERE st.public_token = $1
       LIMIT 1`,
      [identifier]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Application not found. Please check your link.' });
    }

    const tracking = result.rows[0];

    // Steps for the customer = the service's status list (main path), with the dates
    // each status was reached. A side status (e.g. "Documents to resubmit") shows as the
    // current step after the last one reached.
    const statusList = resolveStatusList(tracking.service_status_list, tracking.sub_status_list);
    const cur = currentStatus(statusList, tracking.status_key, tracking.status);
    const historyRows = (await pool.query(
      `SELECT to_key, (changed_at AT TIME ZONE current_setting('TimeZone')) AS changed_at FROM service_tracking_status_history
        WHERE service_tracking_id = $1 ORDER BY changed_at, id`,
      [tracking.tracking_id]
    )).rows;
    const reached = new Map(historyRows.map((h) => [h.to_key, h.changed_at]));
    const path = statusList.filter((x) => x.stage === 'pending' || x.stage === 'in_progress' || x.stage === 'completed');
    const curIdx = path.findIndex((x) => x.key === cur.key);
    const lastReached = curIdx >= 0 ? curIdx : Math.max(-1, ...path.map((x, i) => (reached.has(x.key) ? i : -1)));
    const pathSteps = path.map((x, i) => ({
      name: x.label,
      completed: i < lastReached || (cur.stage === 'completed' && i <= lastReached) || (curIdx < 0 && i <= lastReached),
      date: reached.get(x.key) || null,
      step_order: i + 1,
    }));
    if (curIdx < 0) {
      pathSteps.splice(lastReached + 1, 0, {
        name: cur.label, completed: false, date: tracking.status_changed_at || null, step_order: lastReached + 2,
      });
      pathSteps.forEach((x, i) => { x.step_order = i + 1; });
    }
    const stepsResult = { rows: pathSteps };

    const updatesResult = await pool.query(
      `SELECT action, description, created_at
      FROM activities
      WHERE related_type = 'service_tracking'
        AND related_id = $1
        AND action IN ('Task Created', 'Status changed', 'Step changed')
      ORDER BY created_at DESC, id DESC
      LIMIT 20`,
      [tracking.tracking_id]
    );

    const updates = updatesResult.rows.map((a) => ({
      title:
        a.action === 'Task Created' ? 'Application received'
        : a.action === 'Status changed' ? 'Status updated'
        : 'Stage updated',
      // Don't expose the "Task Created" text: it contains the customer name and internal wording
      detail: a.action === 'Task Created' ? null : a.description,
      date: a.created_at
    }));

    const docsResult = await pool.query(
      `SELECT id, label, remark
       FROM service_tracking_documents
       WHERE service_tracking_id = $1 AND visible_to_customer = true
       ORDER BY created_at DESC`,
      [tracking.tracking_id]
    );

    res.json({
      trackingId: tracking.tracking_id,
      applicationNumber: tracking.application_number || 'N/A',
      customerName: tracking.customer_name || 'Customer',
      serviceName: tracking.service_name || 'Service Request',
      status: tracking.status || 'pending',
      currentStep: tracking.current_step || 'Submitted',
      progress: tracking.progress || 25,
      estimatedDelivery: formatYMD(tracking.estimated_delivery),
      createdAt: tracking.created_at,
      centreName: tracking.centre_name,
      centrePhone: tracking.centre_phone,
      steps: stepsResult.rows,
      subcategoryName: tracking.subcategory_name || null,
      handledBy: tracking.handled_by || null,
      notes: tracking.notes?.trim() || null,
      updates,
      documents: docsResult.rows
    });
  } catch (err) {
    console.error('Public tracking error:', err);
    res.status(500).json({ error: 'Failed to retrieve application status' });
  }
});

router.get('/public/status/:identifier/documents/:docId/download', async (req, res) => {
  const { identifier, docId } = req.params;
  try {
    const result = await pool.query(
      `SELECT d.file_path, d.mime_type, d.label
       FROM service_tracking_documents d
       JOIN service_tracking st ON d.service_tracking_id = st.id
       WHERE st.public_token = $1 AND d.id = $2 AND d.visible_to_customer = true`,
      [identifier, docId]
    );
    if (result.rows.length === 0 || !fs.existsSync(result.rows[0].file_path)) {
      return res.status(404).json({ error: 'Document not found' });
    }
    const doc = result.rows[0];
    const ext = path.extname(doc.file_path); // e.g. ".pdf"
    const hasExt = path.extname(doc.label).toLowerCase() === ext.toLowerCase();
    const downloadName = hasExt ? doc.label : `${doc.label}${ext}`;

    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.sendFile(path.resolve(doc.file_path));
  } catch (err) {
    res.status(500).json({ error: 'Failed to download document' });
  }
});

// ==========================================
// CENTRAL COMMUNICATION ENGINE INTEGRATION
// ==========================================
// applicationNumberFromCaller: callers that run inside an open transaction pass the number they just
// saved, because this function reads on a separate connection and can't see uncommitted changes.
const sendStatusNotification = async (serviceEntryId, status, currentStep, notes, publicTokenFromCaller = null, applicationNumberFromCaller = null, statusLabel = null) => {
  const client = await pool.connect();
  try {
    // 1. Fetch service entry details AND the centre_id (crucial for routing)
    const serviceEntryResult = await client.query(
      `SELECT se.customer_name, se.phone, se.created_at, se.token_id, se.category_id, se.subcategory_id, se.staff_id, se.customer_service_id,
              s.name AS service_name, sub.name AS subcategory_name, st.name AS staff_name,
              st.centre_id 
       FROM service_entries se
       LEFT JOIN services s ON se.category_id = s.id
       LEFT JOIN subcategories sub ON se.subcategory_id = sub.id
       LEFT JOIN staff st ON se.staff_id = st.id
       WHERE se.id = $1`,
      [serviceEntryId]
    );

    if (serviceEntryResult.rows.length === 0) {
      console.warn(`servicetracking.js: Service entry ${serviceEntryId} not found for notification.`);
      return { success: false, error: 'Service entry not found' };
    }

    const entry = serviceEntryResult.rows[0];

    // Fetch application_number + public link token from service_tracking
    const trackingResult = await client.query(
      `SELECT application_number, public_token,
              TO_CHAR(estimated_delivery, 'DD/MM/YYYY') AS estimated_delivery_text
       FROM service_tracking WHERE service_entry_id = $1 LIMIT 1`,
      [serviceEntryId]
    );
    const publicToken = publicTokenFromCaller || trackingResult.rows[0]?.public_token || null;

    const formattedPhone = entry.phone.startsWith('+91') ? entry.phone : `+91${entry.phone.replace(/^\+91/, '')}`;
    const IST = { timeZone: 'Asia/Kolkata' };
    const submissionDate = new Date(entry.created_at || Date.now()).toLocaleDateString('en-IN', IST);

    // Determine application number
    let appNum;
    if (applicationNumberFromCaller) {
      appNum = applicationNumberFromCaller;
    } else if (trackingResult.rows.length > 0 && trackingResult.rows[0].application_number) {
      appNum = trackingResult.rows[0].application_number;
    } else if (entry.token_id) {
      appNum = `T${entry.token_id}`;
    } else {
      appNum = `APP${serviceEntryId}`;
    }

    // Calculate estimated delivery date
    const stepsResult = await client.query(
      `SELECT SUM(estimated_days) AS total_estimated_days
       FROM service_tracking_steps sts
       JOIN service_tracking st ON sts.service_tracking_id = st.id
       WHERE st.service_entry_id = $1 AND sts.completed = false`,
      [serviceEntryId]
    );
    const totalEstimatedDays = parseInt(stepsResult.rows[0]?.total_estimated_days) || 0;
    const estimatedDeliveryDate = new Date(entry.created_at || new Date());
    estimatedDeliveryDate.setDate(estimatedDeliveryDate.getDate() + totalEstimatedDays);
    // Use the Estimated delivery date staff set; fall back to the step-based estimate only when it's empty.
    // (Formatted in SQL as DD/MM/YYYY, so no timezone shift.)
    const deliDate = trackingResult.rows[0]?.estimated_delivery_text
      || estimatedDeliveryDate.toLocaleDateString('en-IN', IST);

    // Format status for display
    let displayStatus = 'Submitted';
    if (statusLabel) {
      displayStatus = statusLabel; // the service's own wording, e.g. "Police verification"
    } else if (status) {
      if (status === 'pending') displayStatus = 'Pending';
      else if (status === 'in_progress') displayStatus = 'In Progress';
      else if (status === 'completed') displayStatus = 'Completed';
      else if (status === 'rejected') displayStatus = 'Delayed';
      else if (status === 'resubmit') displayStatus = 'Resubmit';
      else if (status === 'paid') displayStatus = 'Paid';
      else displayStatus = status;
    }

    const templateParams = [
      entry.customer_name || 'Customer',
      appNum,
      submissionDate,
      entry.service_name || 'Service',
      entry.subcategory_name || 'N/A',
      displayStatus, 
      deliDate,
      entry.staff_name || 'Staff',
      notes || 'No additional notes'
    ];

    // 🔥 HAND OFF TO THE CENTRAL NOTIFICATION ENGINE
    if (!publicToken) {
      throw new Error(`No public_token found for service entry ${serviceEntryId}`);
    }

    // 🔥 HAND OFF TO THE CENTRAL NOTIFICATION ENGINE
    const response = await triggerNotification({
      eventKey: 'service_tracking', // Must match the key mapped by the Superadmin
      centreId: entry.centre_id,    // Routes to the correct WhatsApp Number
      customerPhone: formattedPhone,
      customComponents: [
        {
          type: "body",
          parameters: templateParams.map(p => ({ type: "text", text: String(p || "-") }))
        },
        {
          type: "button",
          sub_type: "url",
          index: "1",
          parameters: [{ type: "text", text: String(publicToken) }]
        }
      ]
    });

    if (response.success) {
      await client.query(
        `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at)
         VALUES ($1, $2, $3, $4, NOW())`,
        [
          'WhatsApp Notification Sent',
          'system',
          `Sent status notification to ${formattedPhone} for service entry ${serviceEntryId}: ${displayStatus} with application number ${appNum}`,
          entry.centre_id || null
        ]
      );
      return { success: true, data: response };
    } else {
      // Triggered if WhatsApp is disabled for the centre, or Libromi failed
      // The provider answers with an object: keep its words, not "[object Object]"
      const why = response.error || response.reason || 'unknown';
      throw new Error(typeof why === 'string' ? why : JSON.stringify(why).slice(0, 500));
    }

  } catch (err) {
    await client.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      [
        'WhatsApp Notification Skipped/Failed',
        'system',
        `Notification for service entry ${serviceEntryId} skipped/failed: ${err.message}`,
        null
      ]
    );

    console.warn(`servicetracking.js: WhatsApp notification skipped/failed:`, err.message);
    return { success: false, error: err.message };
  } finally {
    client.release();
  }
};

// Used by routes AFTER their COMMIT: the data is already saved, so a notification problem must
// never turn into a 500 / ROLLBACK for the staff member. Failures are logged (and audit-logged inside).
const notifyAfterCommit = async (...args) => {
  try {
    return await sendStatusNotification(...args);
  } catch (err) {
    console.warn('servicetracking.js: Notification after commit failed:', err.message);
    return { success: false, error: err.message };
  }
};

// Middleware to verify token and role
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    console.log('servicetracking.js: No token provided');
    return res.status(401).json({ error: 'Access token required' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    console.error('servicetracking.js: Token verification error:', err.message);
    return res.status(403).json({ error: 'Invalid or expired token' });
  }
};

// Helper function to initialize default steps
const initializeDefaultSteps = async (client, serviceTrackingId, createdAt) => {
  const defaultSteps = [
    { name: 'Submitted', completed: true, step_order: 1, estimated_days: 1, date: createdAt || new Date() },
    { name: 'Initial Review', completed: false, step_order: 2, estimated_days: 3, date: null },
    { name: 'Document Verification', completed: false, step_order: 3, estimated_days: 5, date: null },
    { name: 'Final Approval', completed: false, step_order: 4, estimated_days: 2, date: null }
  ];

  const stepsData = [];
  for (const step of defaultSteps) {
    const stepResult = await client.query(
      `INSERT INTO service_tracking_steps (
        service_tracking_id, name, completed, date, created_at, step_order, estimated_days
      ) VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP, $5, $6)
      ON CONFLICT (service_tracking_id, name) DO NOTHING
      RETURNING id, name, completed, date, created_at, step_order, estimated_days`,
      [serviceTrackingId, step.name, step.completed, step.date, step.step_order, step.estimated_days]
    );
    if (stepResult.rows.length > 0) {
      stepsData.push({
        id: stepResult.rows[0].id,
        name: stepResult.rows[0].name,
        completed: stepResult.rows[0].completed,
        date: stepResult.rows[0].date ? stepResult.rows[0].date.toISOString() : null,
        created_at: stepResult.rows[0].created_at ? stepResult.rows[0].created_at.toISOString() : null,
        step_order: stepResult.rows[0].step_order,
        estimated_days: stepResult.rows[0].estimated_days
      });
    }
  }
  return stepsData;
};

// Helper function to fetch tracking entries
const fetchTrackingEntries = async (client, req, query, values) => {
  const result = await client.query(query, values);
  const entries = [];

  for (const entry of result.rows) {
    let stepsResult = await client.query(
      `SELECT id, name, completed, date, created_at, step_order, estimated_days
       FROM service_tracking_steps
       WHERE service_tracking_id = $1
       ORDER BY step_order, created_at`,
      [entry.id]
    );
    let steps = stepsResult.rows.map(step => ({
      id: step.id,
      name: step.name,
      completed: step.completed,
      date: step.date ? step.date.toISOString() : null,
      created_at: step.created_at ? step.created_at.toISOString() : null,
      step_order: step.step_order,
      estimated_days: step.estimated_days
    }));

    if (steps.length === 0) {
      steps = await initializeDefaultSteps(client, entry.id, entry.created_at);
    }

    const serviceEntryResult = await client.query(
      `SELECT expiry_date, customer_service_id FROM service_entries WHERE id = $1`,
      [entry.service_entry_id]
    );
    const expiryDate = serviceEntryResult.rows[0]?.expiry_date
      ? serviceEntryResult.rows[0].expiry_date.toISOString()
      : null;
    const customerServiceId = serviceEntryResult.rows[0]?.customer_service_id;

    entries.push({
      id: entry.id,
      service_entry_id: entry.service_entry_id,
      customer_service_id: customerServiceId,
      application_number: entry.application_number,
      customer_name: entry.customer_name,
      phone: entry.phone,
      service_name: entry.service_name,
      subcategory_name: entry.subcategory_name,
      category_id: entry.category_id,
      subcategory_id: entry.subcategory_id,
      service_charges: parseFloat(entry.service_charges),
      department_charges: parseFloat(entry.department_charges),
      total_charges: parseFloat(entry.total_charges),
      assigned_to: entry.assigned_to,
      assigned_to_name: entry.assigned_to_name,
      status: entry.status,
      current_step: entry.current_step,
      estimated_delivery: formatYMD(entry.estimated_delivery),
      average_time: entry.average_time,
      notes: entry.notes,
      progress: entry.progress,
      aadhaar: entry.aadhaar,
      email: entry.email,
      priority: entry.priority || 'medium',
      expiry_date: expiryDate,
      steps,
      updated_at: entry.updated_at ? entry.updated_at.toISOString() : null
    });
  }

  return entries;
};

// ============================================
// ROUTES - Ordered from most specific to least specific
// ============================================

/**
 * GET /api/servicetracking/customer/history
 * Get all service tracking entries for a customer by aadhaar/email/phone
 */
router.get('/customer/history', authenticateToken, async (req, res) => {
  const { aadhaar, email, phone } = req.query;

  // One customer's applications, by who they belong to (not by phone: family
  // members often share a phone):
  //   walk-ins linked to them by Aadhaar (service_entries.customer_id)
  //   + their online bookings (taken → processed, not yet taken → pending).
  // Per-centre portal: staff see only their centre's.
  if (req.query.customer_id) {
    const customerId = Number(req.query.customer_id);
    if (!Number.isInteger(customerId) || customerId <= 0) {
      return res.status(400).json({ error: 'Invalid customer' });
    }
    try {
      const onlyCentre = await staffCustomerCentre(req.user);
      if (onlyCentre && !(await isCustomerAtCentre(customerId, onlyCentre))) {
        return res.status(404).json({ error: 'Customer not found' });
      }
      const centreParam = onlyCentre ? [onlyCentre] : [];
      const processed = await pool.query(
        `SELECT DISTINCT ON (st.id)
                st.id, st.application_number, st.status, st.current_step, st.progress,
                st.estimated_delivery, st.updated_at, st.aadhaar, st.email, st.priority, st.assigned_to,
                se.phone, se.customer_name, se.created_at AS submission_date,
                s.name AS service_name, sc.name AS subcategory_name,
                se.total_charges, se.customer_service_id,
                CASE WHEN se.customer_service_id IS NOT NULL THEN 'online' ELSE 'offline' END AS source
           FROM service_tracking st
           JOIN service_entries se ON st.service_entry_id = se.id
           LEFT JOIN services s ON se.category_id = s.id
           LEFT JOIN subcategories sc ON se.subcategory_id = sc.id
           LEFT JOIN customer_services cs ON cs.id = se.customer_service_id
           LEFT JOIN staff sf ON sf.id = se.staff_id
          WHERE (se.customer_id = $1 OR cs.customer_id = $1)
            ${onlyCentre ? `AND (CASE WHEN cs.id IS NULL THEN sf.centre_id = $2 ELSE ${bookingInCentreSql('cs', 2)} END)` : ''}
          ORDER BY st.id DESC`,
        [customerId, ...centreParam]
      );
      const pending = await pool.query(
        `SELECT cs.id, cs.application_number, cs.status, cs.service_data, cs.applied_at, cs.estimated_completion
           FROM customer_services cs
          WHERE cs.customer_id = $1
            AND NOT EXISTS (SELECT 1 FROM service_entries se WHERE se.customer_service_id = cs.id)
            ${onlyCentre ? `AND ${bookingInCentreSql('cs', 2)}` : ''}
          ORDER BY cs.applied_at DESC`,
        [customerId, ...centreParam]
      );
      // Entries with this customer's phone but no Aadhaar: maybe theirs, not linked.
      const { rows: [unlinked] } = await pool.query(
        `SELECT count(*)::int AS n
           FROM service_entries se
           JOIN customers c ON c.id = $1
           LEFT JOIN service_tracking st ON st.service_entry_id = se.id
           LEFT JOIN staff sf ON sf.id = se.staff_id
          WHERE se.customer_id IS NULL AND se.customer_service_id IS NULL
            AND st.aadhaar_hash IS NULL
            AND right(regexp_replace(coalesce(se.phone, ''), '\\D', '', 'g'), 10)
                = right(regexp_replace(coalesce(c.primary_phone, ''), '\\D', '', 'g'), 10)
            AND length(regexp_replace(coalesce(c.primary_phone, ''), '\\D', '', 'g')) >= 10
            ${onlyCentre ? 'AND sf.centre_id = $2' : ''}`,
        [customerId, ...centreParam]
      );
      return res.json({
        processed: processed.rows.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)),
        pending: pending.rows.map((cs) => ({
          id: cs.id,
          application_number: cs.application_number,
          status: cs.status,
          service_name: cs.service_data?.service_name,
          submission_date: cs.applied_at,
          estimated_completion: cs.estimated_completion,
          source: 'online',
          is_processed: false,
        })),
        unlinked_same_phone: unlinked?.n || 0,
      });
    } catch (err) {
      console.error('Error fetching customer history (by customer):', err);
      return res.status(500).json({ error: 'Failed to fetch customer history' });
    }
  }

  const client = await pool.connect();

  try {
    if (!aadhaar && !email && !phone) {
      return res.status(400).json({ 
        error: 'At least one identifier (aadhaar, email, or phone) is required' 
      });
    }
    
    // First, find customers matching the criteria
    let customerIds = [];
    
    if (aadhaar) {
      // Find customers with this aadhaar number in their documents
      const aadhaarResult = await client.query(
        `SELECT DISTINCT customer_id 
         FROM customer_documents 
         WHERE document_name ILIKE '%aadhaar%' AND document_number = $1
         UNION
         SELECT id FROM customers WHERE aadhaar_hash = $2`,
        [aadhaar, hashAadhaar(aadhaar)]
      );
      customerIds.push(...aadhaarResult.rows.map(r => r.customer_id));
    }
    
    if (email) {
      const emailResult = await client.query(
        `SELECT id FROM customers WHERE email = $1`,
        [email]
      );
      customerIds.push(...emailResult.rows.map(r => r.id));
    }
    
    if (phone) {
      const phoneResult = await client.query(
        `SELECT id FROM customers WHERE primary_phone = $1`,
        [phone]
      );
      customerIds.push(...phoneResult.rows.map(r => r.id));
    }
    
    // Remove duplicates
    customerIds = [...new Set(customerIds)];
    
    let query = `
      SELECT 
        st.id,
        st.application_number,
        st.status,
        st.current_step,
        st.progress,
        st.estimated_delivery,
        st.updated_at,
        st.aadhaar,
        st.email,
        se.phone,
        se.customer_name,
        se.created_at AS submission_date,
        s.name AS service_name,
        sc.name AS subcategory_name,
        se.total_charges,
        se.customer_service_id,
        CASE 
          WHEN se.customer_service_id IS NOT NULL THEN 'online'
          ELSE 'offline'
        END AS source
      FROM service_tracking st
      JOIN service_entries se ON st.service_entry_id = se.id
      JOIN services s ON se.category_id = s.id
      JOIN subcategories sc ON se.subcategory_id = sc.id
      WHERE 1=1
    `;
    
    const values = [];
    let paramIndex = 1;
    
    if (aadhaar) {
      query += ` AND st.aadhaar_hash = $${paramIndex++}`;
      values.push(hashAadhaar(aadhaar));
    }
    
    if (email) {
      query += ` AND st.email = $${paramIndex++}`;
      values.push(email);
    }
    
    if (phone) {
      query += ` AND se.phone = $${paramIndex++}`;
      values.push(phone);
    }
    
    query += ` ORDER BY st.updated_at DESC`;
    
    const result = await client.query(query, values);
    
    // Also fetch from customer_services for online bookings
    if (customerIds.length > 0) {
      let customerQuery = `
        SELECT cs.*, c.name AS customer_name,
               (SELECT document_number FROM customer_documents 
                WHERE customer_id = c.id AND document_name ILIKE '%aadhaar%' 
                LIMIT 1) AS aadhaar_number
        FROM customer_services cs
        JOIN customers c ON cs.customer_id = c.id
        WHERE cs.customer_id = ANY($1::int[])
      `;
      const customerValues = [customerIds];
      
      if (email) {
        customerQuery += ` AND c.email = $2`;
        customerValues.push(email);
      }
      
      if (phone) {
        customerQuery += ` AND c.primary_phone = $${customerValues.length + 1}`;
        customerValues.push(phone);
      }
      
      const customerResult = await client.query(customerQuery, customerValues);
      
      // Filter out online bookings that are already in processed results
      const onlineBookings = customerResult.rows.filter(cs => 
        !result.rows.some(st => st.customer_service_id === cs.id)
      );
      
      res.json({
        processed: result.rows,
        pending: onlineBookings.map(cs => ({
          id: cs.id,
          application_number: cs.application_number,
          status: cs.status,
          service_name: cs.service_data?.service_name,
          submission_date: cs.applied_at,
          estimated_completion: cs.estimated_completion,
          source: 'online',
          is_processed: false,
          aadhaar: cs.aadhaar_number
        }))
      });
    } else {
      res.json({
        processed: result.rows,
        pending: []
      });
    }
    
  } catch (err) {
    console.error('Error fetching customer history:', err);
    res.status(500).json({ error: 'Failed to fetch customer history' });
  } finally {
    client.release();
  }
});

/**
 * POST /api/servicetracking/sync-customer-services
 * Sync existing service_tracking records with customer_services
 */
router.post('/sync-customer-services', authenticateToken, async (req, res) => {
  // Only superadmin can run this
  if (req.user.role !== 'superadmin') {
    return res.status(403).json({ error: 'Only superadmin can run sync' });
  }
  
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');
    
    // Get all service_tracking entries that have aadhaar/email but no customer_service_id
    const result = await client.query(`
      SELECT st.id, st.service_entry_id, st.aadhaar, st.aadhaar_hash, st.email, se.phone,
             se.customer_service_id
      FROM service_tracking st
      JOIN service_entries se ON st.service_entry_id = se.id
      WHERE se.customer_service_id IS NULL
        AND (st.aadhaar IS NOT NULL OR st.email IS NOT NULL OR se.phone IS NOT NULL)
    `);
    
    let synced = 0;
    let errors = [];
    
    for (const tracking of result.rows) {
      try {
        // Try to find matching customer by aadhaar/email/phone
        let customerIds = [];
        
        if (tracking.aadhaar_hash) {
          const aadhaarResult = await client.query(
            `SELECT id AS customer_id FROM customers WHERE aadhaar_hash = $1`,
            [tracking.aadhaar_hash]
          );
          customerIds.push(...aadhaarResult.rows.map(r => r.customer_id));
        }
        
        if (tracking.email) {
          const emailResult = await client.query(
            `SELECT id FROM customers WHERE email = $1`,
            [tracking.email]
          );
          customerIds.push(...emailResult.rows.map(r => r.id));
        }
        
        if (tracking.phone) {
          const phoneResult = await client.query(
            `SELECT id FROM customers WHERE primary_phone = $1`,
            [tracking.phone]
          );
          customerIds.push(...phoneResult.rows.map(r => r.id));
        }
        
        // Remove duplicates
        customerIds = [...new Set(customerIds)];
        
        if (customerIds.length > 0) {
          // Use the first matching customer
          const customerId = customerIds[0];
          
          // Get the most recent customer_service for this customer
          const csResult = await client.query(
            `SELECT id FROM customer_services 
             WHERE customer_id = $1 
             ORDER BY applied_at DESC LIMIT 1`,
            [customerId]
          );
          
          if (csResult.rows.length > 0) {
            const foundCustomerServiceId = csResult.rows[0].id;
            
            // Update service_entries
            await client.query(
              `UPDATE service_entries
               SET customer_service_id = $1
               WHERE id = $2`,
              [foundCustomerServiceId, tracking.service_entry_id]
            );
            
            // Also sync the tracking data
            const trackingData = await client.query(
              'SELECT * FROM service_tracking WHERE id = $1',
              [tracking.id]
            );
            
            if (trackingData.rows.length > 0) {
              await syncWithCustomerServices(client, trackingData.rows[0], foundCustomerServiceId);
            }
            
            synced++;
          }
        }
      } catch (err) {
        errors.push({ tracking_id: tracking.id, error: err.message });
      }
    }
    
    await client.query('COMMIT');
    
    res.json({
      message: 'Sync completed',
      synced_count: synced,
      errors: errors
    });
    
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error syncing customer services:', err);
    res.status(500).json({ error: 'Failed to sync customer services' });
  } finally {
    client.release();
  }
});

/**
 * GET /api/servicetracking/entries - Get service tracking entries with filters
 */

/* =====================================================================
   SHARED FILTERS for GET /entries and GET /stats
   One place, so the list and the counts can never disagree.
===================================================================== */
const TIME_RANGE_SQL = {
  week: `st.updated_at >= NOW() - INTERVAL '7 days'`,
  month: `st.updated_at >= NOW() - INTERVAL '30 days'`,
  quarter: `st.updated_at >= NOW() - INTERVAL '90 days'`,
  year: `st.updated_at >= NOW() - INTERVAL '365 days'`,
};

function buildTrackingFilters(query, user) {
  const {
    centre_id, status, priority, start_date, end_date, timeRange,
    staff, search, aadhaar, expiry, date, service, subcategory, reviewed, year,
  } = query;

  const conditions = [];
  const values = [];
  const add = (sql, value) => {
    values.push(value);
    conditions.push(sql.replace(/\?/g, `$${values.length}`));
  };

  // Access control
  if (user.role !== 'superadmin') {
    add(`se_staff.centre_id = ?`, user.centre_id);
  } else if (centre_id && centre_id !== 'all') {
    add(`se_staff.centre_id = ?`, parseInt(centre_id, 10));
  }

  // 'completed' includes old 'paid' rows (paid is now a completed status in the list)
  if (status === 'completed' || status === 'paid') conditions.push(`st.status IN ('completed', 'paid')`);
  else if (status && status !== 'all') add(`st.status = ?`, status);
  if (priority && priority !== 'all') add(`st.priority = ?`, priority);
  // Date range = the day the service was ENTERED, so changing a status later
  // does not move an old service into "Today" on Service Logs.
  if (start_date) add(`se.created_at >= ?`, start_date);
  if (end_date) add(`se.created_at <= ?`, end_date);
  if (TIME_RANGE_SQL[timeRange]) conditions.push(TIME_RANGE_SQL[timeRange]);

  // Year archive (utils/dates.js): the current year also keeps unfinished services from
  // earlier years, so nothing open disappears on 1 January; a past year is just that year.
  const scopeYear = parseYear(year);
  if (scopeYear) {
    const { start, end } = yearBounds(scopeYear);
    values.push(start, end);
    const s0 = `$${values.length - 1}::timestamp`, s1 = `$${values.length}::timestamp`;
    conditions.push(
      scopeYear === currentYearIST()
        ? `(se.created_at < ${s1} AND (se.created_at >= ${s0} OR st.status NOT IN ('completed', 'paid')))`
        : `(se.created_at >= ${s0} AND se.created_at < ${s1})`
    );
  }

  if (service && service !== 'all') {
    if (!isNaN(service)) add(`s.id = ?`, parseInt(service, 10));
    else add(`s.name = ?`, service);
  }
  if (subcategory && subcategory !== 'all') {
    if (!isNaN(subcategory)) add(`sub.id = ?`, parseInt(subcategory, 10));
    else add(`sub.name = ?`, subcategory);
  }

  // "Created on" a specific day
  if (date) add(`se.created_at::date = ?::date`, date);

  if (staff && staff !== 'all') {
    if (!isNaN(staff)) add(`st2.id = ?`, parseInt(staff, 10));
    else add(`st2.name = ?`, staff);
  }

  if (search && String(search).trim()) {
    add(`(se.customer_name ILIKE ? OR se.phone ILIKE ? OR st.application_number ILIKE ?)`, `%${String(search).trim()}%`);
  }
  if (aadhaar && String(aadhaar).trim()) {
    // full number → fingerprint; otherwise match the last digits shown (XXXX-XXXX-1234)
    if (/^\d{12}$/.test(digitsOnly(aadhaar))) add(`st.aadhaar_hash = ?`, hashAadhaar(aadhaar));
    else add(`st.aadhaar ILIKE ?`, `%${digitsOnly(aadhaar) || String(aadhaar).trim()}%`);
  }

  if (expiry === 'upcoming') {
    conditions.push(`se.expiry_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '30 days' AND st.status NOT IN ('completed', 'paid') AND NOT EXISTS (SELECT 1 FROM services b WHERE b.id = se.category_id AND b.service_kind = 'bill')`);
  } else if (expiry === 'overdue') {
    conditions.push(`se.expiry_date < CURRENT_DATE AND st.status NOT IN ('completed', 'paid') AND NOT EXISTS (SELECT 1 FROM services b WHERE b.id = se.category_id AND b.service_kind = 'bill')`);
  }

  if (reviewed === 'true') conditions.push(`sr.id IS NOT NULL`);

  return {
    whereClause: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '',
    values,
  };
}

// At most ONE submitted review per application, so joins never duplicate rows
const TRACKING_FROM = `
  FROM service_tracking st
  LEFT JOIN service_entries se ON st.service_entry_id = se.id
  LEFT JOIN staff se_staff ON se.staff_id = se_staff.id
  LEFT JOIN services s ON se.category_id = s.id
  LEFT JOIN subcategories sub ON se.subcategory_id = sub.id
  LEFT JOIN staff st2 ON st.assigned_to = st2.id
  LEFT JOIN LATERAL (
    SELECT r.id, r.service_rating, r.staff_rating, r.review_text, r.submitted_at
    FROM service_reviews r
    WHERE r.is_submitted = true
      AND (r.tracking_id = st.id
           OR (se.customer_service_id IS NOT NULL AND r.booking_id = se.customer_service_id))
    ORDER BY r.submitted_at DESC NULLS LAST, r.id DESC
    LIMIT 1
  ) sr ON true
`;

router.get('/entries', authenticateToken, async (req, res) => {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 10000);

  const client = await pool.connect();

  try {
    const { whereClause, values } = buildTrackingFilters(req.query, req.user);

    // 1. Total (same FROM and WHERE as the data query, so the numbers always match)
    const countResult = await client.query(
      `SELECT COUNT(*)::int AS count ${TRACKING_FROM} ${whereClause}`,
      values
    );
    const totalRecords = countResult.rows[0].count;
    const totalPages = Math.max(Math.ceil(totalRecords / limit), 1);
    const offset = (page - 1) * limit;

    // 2. Page of data
    const dataQuery = `
      SELECT
        st.*,
        (st.status_changed_at AT TIME ZONE current_setting('TimeZone')) AS status_changed_at,
        se.created_at,
        se.customer_name, se.phone, se.service_charges, se.department_charges, se.total_charges,
        se.expiry_date, ${dateLabelSql("s")} AS date_label, se.category_id, se.subcategory_id, se.customer_service_id, se.work_source,
        s.name AS service_name, sub.name AS subcategory_name,
        st2.name AS assigned_to_name, se_staff.centre_id,
        sr.service_rating, sr.staff_rating, sr.review_text, sr.submitted_at,
        s.status_list AS service_status_list, sub.status_list AS sub_status_list,
        s.tracking_fields AS service_tracking_fields, sub.tracking_fields AS sub_tracking_fields,

        -- live payments only: a corrected payment leaves a reversed row behind, which must not count twice
        COALESCE((
          SELECT SUM(p.amount::numeric)
          FROM payments p
          WHERE p.service_entry_id = se.id
            AND p.status = 'received'
            AND COALESCE(p.is_reversal, FALSE) = FALSE
            AND NOT EXISTS (
              SELECT 1 FROM wallet_transactions wt
              WHERE wt.reference_payment_id = p.id AND COALESCE(wt.is_reversal, FALSE) = TRUE
            )
        ), 0) AS total_received,
        COALESCE((
          SELECT json_agg(json_build_object('method', p.method, 'amount', p.amount, 'status', p.status))
          FROM payments p
          WHERE p.service_entry_id = se.id
            AND p.status = 'received'
            AND COALESCE(p.is_reversal, FALSE) = FALSE
            AND NOT EXISTS (
              SELECT 1 FROM wallet_transactions wt
              WHERE wt.reference_payment_id = p.id AND COALESCE(wt.is_reversal, FALSE) = TRUE
            )
        ), '[]'::json) AS payment_details_array,

        COALESCE((
          SELECT json_agg(json_build_object('id', sts.id, 'name', sts.name, 'completed', sts.completed, 'date', sts.date, 'created_at', sts.created_at, 'step_order', sts.step_order, 'estimated_days', sts.estimated_days) ORDER BY sts.step_order)
          FROM service_tracking_steps sts WHERE sts.service_tracking_id = st.id
        ), '[]'::json) AS steps
      ${TRACKING_FROM}
      ${whereClause}
      ORDER BY se.created_at DESC NULLS LAST, st.updated_at DESC, st.id DESC
      LIMIT $${values.length + 1} OFFSET $${values.length + 2}
    `;

    const result = await client.query(dataQuery, [...values, limit, offset]);

    const formattedData = result.rows.map(({ service_status_list, sub_status_list, service_tracking_fields, sub_tracking_fields, ...row }) => ({
      ...row,
      ...describeStatus({ ...row, service_status_list, sub_status_list }),
      ...describeFields({ ...row, service_tracking_fields, sub_tracking_fields }),
      estimated_delivery: formatYMD(row.estimated_delivery),
      expiry_date: formatYMD(row.expiry_date)
    }));

    res.json({
      data: formattedData,
      pagination: { totalRecords, totalPages, currentPage: page, limit }
    });

  } catch (err) {
    console.error('servicetracking.js: Error fetching service tracking entries:', err);
    res.status(500).json({ error: 'Failed to fetch entries: ' + err.message });
  } finally {
    client.release();
  }
});

/**
 * GET /api/servicetracking/years - The years the year switcher offers: from the first
 * service entry's year to the current year (newest first).
 */
router.get('/years', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT EXTRACT(YEAR FROM MIN(created_at))::int AS first FROM service_entries`);
    const current = currentYearIST();
    const first = Math.min(rows[0]?.first || current, current);
    const years = [];
    for (let y = current; y >= first; y--) years.push(y);
    res.json({ current, years });
  } catch (err) {
    console.error('servicetracking.js: Error fetching years:', err);
    res.status(500).json({ error: 'Failed to fetch years' });
  }
});

/**
 * GET /api/servicetracking/stats - Get global counts for KPI cards
 */
router.get('/stats', authenticateToken, async (req, res) => {
  const client = await pool.connect();

  try {
    const { whereClause, values } = buildTrackingFilters(req.query, req.user);

    // "On time" = finished (completed or paid) on or before the promised delivery date.
    // Applications without a delivery date are left out of the percentage.
    const statsQuery = `
      SELECT
        COUNT(*)::int                                                AS total,
        COUNT(*) FILTER (WHERE st.status = 'pending')::int           AS pending,
        COUNT(*) FILTER (WHERE st.status = 'in_progress')::int       AS in_progress,
        COUNT(*) FILTER (WHERE st.status = 'resubmit')::int          AS resubmit,
        COUNT(*) FILTER (WHERE st.status = 'rejected')::int          AS delayed,
        COUNT(*) FILTER (WHERE st.status = 'completed')::int         AS completed,
        COUNT(*) FILTER (WHERE st.status = 'paid')::int              AS paid,
        COUNT(*) FILTER (WHERE st.status NOT IN ('completed', 'paid')
                           AND st.estimated_delivery < CURRENT_DATE)::int AS overdue,
        ROUND((
          COUNT(*) FILTER (WHERE st.status IN ('completed', 'paid')
                             AND st.estimated_delivery IS NOT NULL
                             AND st.updated_at::date <= st.estimated_delivery)::numeric
          / NULLIF(COUNT(*) FILTER (WHERE st.status IN ('completed', 'paid')
                                      AND st.estimated_delivery IS NOT NULL), 0)
        ) * 100, 1)::float                                           AS sla_compliance
      ${TRACKING_FROM}
      ${whereClause}
    `;

    const result = await client.query(statsQuery, values);
    res.json(result.rows[0]);
  } catch (err) {
    console.error('servicetracking.js: Error fetching stats:', err);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

/**
 * GET /api/servicetracking/chart-data - Lightweight global data for dashboard charts
 */
router.get('/chart-data', authenticateToken, async (req, res) => {
  // Uses the same filters and joins as /entries and /stats, so the charts always
  // show the same records as the list (before: the date filter, the expiry filter
  // and the review join were different, and a service with 2 reviews counted twice).
  const client = await pool.connect();
  try {
    const { whereClause, values } = buildTrackingFilters(req.query, req.user);
    const result = await client.query(
      `SELECT
         st.id,
         st.status,
         st.priority,
         st.updated_at,
         s.name AS service_name,
         st2.name AS assigned_to_name
       ${TRACKING_FROM}
       ${whereClause}`,
      values
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching chart data:', err);
    res.status(500).json({ error: 'Failed to fetch chart data' });
  } finally {
    client.release();
  }
});

/**
 * GET /api/servicetracking/entries/:id/update-status - Update only status
 * Note: This is a PUT route, but we're listing it here for order reference
 */
// This is handled below in the PUT section

/**
 * POST /api/servicetracking/entries/:id/notify - Send notification
 */
router.post('/entries/:id/notify', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { message } = req.body;

  if (isNaN(parseInt(id, 10))) {
    return res.status(400).json({ error: 'Invalid tracking ID provided.' });
  }

  console.log('servicetracking.js: Received notify payload:', JSON.stringify({ id, message }, null, 2));

  const client = await pool.connect();
  try {
    if (!message || typeof message !== 'string' || message.trim() === '') {
      return res.status(400).json({ error: 'message is required and must be a non-empty string' });
    }

    await client.query('BEGIN');

    const entryResult = await client.query(
      'SELECT application_number, service_entry_id, status, current_step, notes, aadhaar, email, priority FROM service_tracking WHERE id = $1',
      [parseInt(id)]
    );
    if (entryResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: `Service tracking entry ID ${id} not found` });
    }
    const entry = entryResult.rows[0];

    const serviceEntry = await client.query(
      'SELECT staff_id, customer_name, phone, expiry_date, customer_service_id FROM service_entries WHERE id = $1',
      [entry.service_entry_id]
    );
    if (serviceEntry.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Service Entry ID ${entry.service_entry_id} not found` });
    }
    const entryStaffResult = await client.query('SELECT centre_id FROM staff WHERE id = $1', [serviceEntry.rows[0].staff_id]);
    if (entryStaffResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Staff ID ${serviceEntry.rows[0].staff_id} not found for service entry` });
    }
    const centreId = entryStaffResult.rows[0].centre_id;

    // staff: only applications assigned to them. Admin and supervisor: any in their centre.
    if (req.user.role === 'staff') {
      const assignedCheck = await client.query(
        'SELECT id FROM service_tracking WHERE id = $1 AND assigned_to = $2',
        [parseInt(id), parseInt(req.user.id)]
      );
      if (assignedCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'Unauthorized: You can only notify for entries assigned to you' });
      }
    } else if (['admin', 'supervisor'].includes(req.user.role) && centreId !== parseInt(req.user.centre_id)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Unauthorized: You can only notify for entries in your centre' });
    }

    // Send notification with the status (not current_step)
    await sendStatusNotification(entry.service_entry_id, entry.status, entry.current_step, message);

    await client.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      [
        'Service Tracking Notification',
        req.user.username,
        `Sent notification for service tracking entry ${entry.application_number || 'N/A'}: ${message}`,
        centreId
      ]
    );

    io.to(`centre_${centreId}`).emit('serviceTrackingNotification', {
      application_number: entry.application_number,
      aadhaar: entry.aadhaar,
      email: entry.email,
      priority: entry.priority,
      message: `Notification sent to ${serviceEntry.rows[0].customer_name} for ${entry.application_number || 'N/A'}`
    });

    await client.query('COMMIT');

    res.json({ message: `Notification sent to ${serviceEntry.rows[0].customer_name} successfully` });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('servicetracking.js: Error sending notification:', err);
    res.status(500).json({ error: 'Failed to send notification: ' + err.message });
  } finally {
    client.release();
  }
});

/**
 * GET /api/servicetracking/:id
 * Get a single service tracking entry by ID
 */
router.get('/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;

  if (isNaN(parseInt(id, 10))) {
    return res.status(400).json({ error: 'Invalid tracking ID provided.' });
  }

  const client = await pool.connect();
  
  try {
    
    // First, get the tracking entry with review data
    const trackingQuery = `
      SELECT 
        st.id, 
        st.service_entry_id,
        st.application_number,
        st.assigned_to, 
        st.status, 
        st.current_step,
        st.estimated_delivery,
        st.average_time,
        st.notes,
        st.progress,
        st.aadhaar,
        st.email,
        st.priority,
        st.updated_at,
        st.status_key,
        (st.status_changed_at AT TIME ZONE current_setting('TimeZone')) AS status_changed_at,
        st.tracking_values,

        -- Review Info (Only Submitted Reviews)
        sr.service_rating,
        sr.staff_rating,
        sr.review_text,
        sr.submitted_at
      FROM service_tracking st
      LEFT JOIN service_reviews sr 
        ON (
            sr.tracking_id = st.id
            OR sr.booking_id = (SELECT customer_service_id FROM service_entries WHERE id = st.service_entry_id)
          )
        AND sr.is_submitted = true
      WHERE st.id = $1 OR st.service_entry_id = $1
      ORDER BY CASE WHEN st.id = $1 THEN 1 ELSE 2 END
      LIMIT 1
    `;
    
    const trackingResult = await client.query(trackingQuery, [parseInt(id)]);
    
    if (trackingResult.rows.length === 0) {
      return res.status(404).json({ error: `Service tracking entry with ID ${id} not found` });
    }
    
    const tracking = trackingResult.rows[0];
    
    // Get the associated service entry details
    const serviceEntryQuery = `
      SELECT 
        se.id,
        se.customer_name, 
        se.phone, 
        se.category_id,
        se.subcategory_id,
        se.service_charges,
        se.department_charges,
        se.total_charges,
        se.token_id,
        se.expiry_date,
        ${dateLabelSql("s")} AS date_label,
        se.created_at,
        se.customer_service_id,
        se.work_source,
        s.name AS service_name,
        sc.name AS subcategory_name,
        s.status_list AS service_status_list,
        sc.status_list AS sub_status_list,
        s.tracking_fields AS service_tracking_fields,
        sc.tracking_fields AS sub_tracking_fields,
        staff.name AS staff_name,
        staff.centre_id,
        
        -- 🔥 NEW: Calculate payments for the single view
        COALESCE((
          SELECT SUM(amount::numeric) 
          FROM payments p 
          WHERE p.service_entry_id = se.id AND p.status = 'received'
        ), 0) AS total_received,
        COALESCE((
          SELECT json_agg(json_build_object('method', p.method, 'amount', p.amount, 'status', p.status))
          FROM payments p 
          WHERE p.service_entry_id = se.id
        ), '[]'::json) AS payment_details_array

      FROM service_entries se
      LEFT JOIN services s ON se.category_id = s.id
      LEFT JOIN subcategories sc ON se.subcategory_id = sc.id
      LEFT JOIN staff ON se.staff_id = staff.id
      WHERE se.id = $1
    `;
    
    const serviceEntryResult = await client.query(serviceEntryQuery, [tracking.service_entry_id]);
    
    if (serviceEntryResult.rows.length === 0) {
      return res.status(404).json({ error: `Service entry for tracking ID ${id} not found` });
    }
    
    const serviceEntry = serviceEntryResult.rows[0];

    // Staff and admins may only open applications from their own centre
    if (req.user.role !== 'superadmin' && Number(serviceEntry.centre_id) !== Number(req.user.centre_id)) {
      return res.status(403).json({ error: 'You do not have access to this application' });
    }
    
    // Get assigned staff name
    let assignedToName = null;
    if (tracking.assigned_to) {
      const staffResult = await client.query(
        'SELECT name FROM staff WHERE id = $1',
        [tracking.assigned_to]
      );
      assignedToName = staffResult.rows[0]?.name || null;
    }
    
    // Get steps
    const stepsResult = await client.query(
      `SELECT id, name, completed, date, created_at, step_order, estimated_days
       FROM service_tracking_steps
       WHERE service_tracking_id = $1
       ORDER BY step_order, created_at`,
      [tracking.id]
    );
    
    const steps = stepsResult.rows.map(step => ({
      id: step.id,
      name: step.name,
      completed: step.completed,
      date: step.date ? step.date.toISOString() : null,
      created_at: step.created_at ? step.created_at.toISOString() : null,
      step_order: step.step_order,
      estimated_days: step.estimated_days
    }));
    
    const statusInfo = describeStatus({
      ...tracking,
      service_status_list: serviceEntry.service_status_list,
      sub_status_list: serviceEntry.sub_status_list,
    });
    const historyResult = await client.query(
      `SELECT h.id, h.from_key, h.from_label, h.to_key, h.to_label, h.stage, h.source, h.note,
              (h.changed_at AT TIME ZONE current_setting('TimeZone')) AS changed_at, h.changed_by, s.name AS changed_by_name
         FROM service_tracking_status_history h
         LEFT JOIN staff s ON s.id = h.changed_by
        WHERE h.service_tracking_id = $1
        ORDER BY h.changed_at, h.id`,
      [tracking.id]
    );

    const response = {
      ...statusInfo,
      ...describeFields({
        ...tracking,
        service_tracking_fields: serviceEntry.service_tracking_fields,
        sub_tracking_fields: serviceEntry.sub_tracking_fields,
      }),
      status_history: historyResult.rows,
      id: tracking.id,
      service_entry_id: tracking.service_entry_id,
      customer_service_id: serviceEntry.customer_service_id,
      application_number: tracking.application_number,
      customer_name: serviceEntry.customer_name,
      phone: serviceEntry.phone,
      service_name: serviceEntry.service_name,
      subcategory_name: serviceEntry.subcategory_name,
      category_id: serviceEntry.category_id,
      subcategory_id: serviceEntry.subcategory_id,
      service_charges: parseFloat(serviceEntry.service_charges),
      department_charges: parseFloat(serviceEntry.department_charges),
      total_charges: parseFloat(serviceEntry.total_charges),

      total_received: parseFloat(serviceEntry.total_received),
      payment_details_array: serviceEntry.payment_details_array,

      assigned_to: tracking.assigned_to,
      assigned_to_name: assignedToName,
      status: tracking.status,
      current_step: tracking.current_step,
      estimated_delivery: tracking.estimated_delivery ? tracking.estimated_delivery.toISOString() : null,
      average_time: tracking.average_time,
      notes: tracking.notes,
      progress: tracking.progress,
      aadhaar: tracking.aadhaar,
      email: tracking.email,
      priority: tracking.priority || 'medium',
      expiry_date: serviceEntry.expiry_date ? serviceEntry.expiry_date.toISOString() : null,
      date_label: serviceEntry.date_label,
      steps: steps,
      updated_at: tracking.updated_at ? tracking.updated_at.toISOString() : null,
      created_at: serviceEntry.created_at ? serviceEntry.created_at.toISOString() : null,
      
      // Add work source
      work_source: serviceEntry.work_source || (serviceEntry.customer_service_id ? 'online' : 'offline'),
      
      // Add review data
      service_rating: tracking.service_rating,
      staff_rating: tracking.staff_rating,
      review_text: tracking.review_text,
      submitted_at: tracking.submitted_at
    };
    
    res.json(response);
    
  } catch (err) {
    console.error('servicetracking.js: Error fetching single tracking entry:', err);
    res.status(500).json({ error: 'Failed to fetch tracking entry: ' + err.message });
  } finally {
    client.release();
  }
});

/**
 * GET /api/servicetracking/:id/activity
 * Get activity history for a service tracking entry
 */
router.get('/:id/activity', authenticateToken, async (req, res) => {
  const { id } = req.params;

  if (isNaN(parseInt(id, 10))) {
    return res.status(400).json({ error: 'Invalid tracking ID provided.' });
  }

  const client = await pool.connect();

  try {
    const trackingId = parseInt(id, 10);

    // First verify that the tracking entry exists
    const trackingResult = await client.query(
      `
      SELECT 
        st.id,
        st.service_entry_id,
        se.staff_id,
        staff.centre_id
      FROM service_tracking st
      JOIN service_entries se ON se.id = st.service_entry_id
      JOIN staff ON staff.id = se.staff_id
      WHERE st.id = $1
      `,
      [trackingId]
    );

    if (trackingResult.rows.length === 0) {
      return res.status(404).json({
        error: 'Service tracking entry not found'
      });
    }

    const tracking = trackingResult.rows[0];

    // Centre-level access protection
    if (
      req.user.role !== 'superadmin' &&
      parseInt(req.user.centre_id) !== parseInt(tracking.centre_id)
    ) {
      return res.status(403).json({
        error: 'Unauthorized to view this activity history'
      });
    }

    const activityResult = await client.query(
      `
      SELECT
        a.id,
        a.action,
        a.description,
        a.performed_by,
        a.performed_by_role,
        a.created_at,
        s.name AS performed_by_name
      FROM activities a
      LEFT JOIN staff s
        ON s.id = a.performed_by
      WHERE a.related_type = 'service_tracking'
        AND a.related_id = $1
      ORDER BY a.created_at DESC, a.id DESC
      `,
      [trackingId]
    );

    const activities = activityResult.rows.map(activity => ({
      id: activity.id,
      action: activity.action,
      description: activity.description,
      performed_by: activity.performed_by,
      performed_by_name:
        activity.performed_by_name ||
        (
          activity.performed_by_role === 'customer'
            ? 'Customer'
            : activity.performed_by_role === 'system'
              ? 'System'
              : activity.performed_by_role || 'System'
        ),
      performed_by_role: activity.performed_by_role,
      created_at: activity.created_at
        ? activity.created_at.toISOString()
        : null
    }));
    res.json({
      activities
    });
  } catch (err) {
    console.error(
      'servicetracking.js: Error fetching activity history:',
      err
    );
    res.status(500).json({
      error: 'Failed to fetch activity history'
    });
  } finally {
    client.release();
  }
});

/**
 * POST /api/servicetracking - Create new service tracking entry
 */
router.post('/', authenticateToken, async (req, res) => {
  const {
    applicationNumber,
    serviceEntryId,
    assignedTo,
    status,
    currentStep,
    estimatedDelivery,
    averageTime,
    notes,
    aadhaar,
    email,
    priority
  } = req.body;

  console.log('servicetracking.js: Received POST payload:', JSON.stringify(req.body, null, 2));

  const client = await pool.connect();
  try {
    const errors = [];
    if (applicationNumber && typeof applicationNumber !== 'string') {
      errors.push('applicationNumber must be a string');
    }
    if (!serviceEntryId || isNaN(parseInt(serviceEntryId))) {
      errors.push('serviceEntryId is required and must be a valid integer');
    }
    if (!assignedTo || isNaN(parseInt(assignedTo))) {
      errors.push('assignedTo is required and must be a valid integer');
    }
    if (!status || !['pending', 'in_progress', 'completed', 'rejected', 'resubmit', 'paid'].includes(status)) {
      errors.push('status is required and must be one of: pending, in_progress, completed, rejected, resubmit, paid');
    }
    if (estimatedDelivery && isNaN(Date.parse(estimatedDelivery))) {
      errors.push('estimatedDelivery must be a valid date');
    }
    if (aadhaarColumns(aadhaar)?.invalid) {
      errors.push('aadhaar must be a 12-digit number');
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push('email must be a valid email address');
    }
    if (priority && !['low', 'medium', 'high'].includes(priority)) {
      errors.push('priority must be one of: low, medium, high');
    }

    if (errors.length > 0) {
      console.log('servicetracking.js: Validation errors:', errors);
      return res.status(400).json({ error: 'Missing or invalid fields', details: errors });
    }

    await client.query('BEGIN');

    const serviceEntryResult = await client.query(
      'SELECT id, customer_name, phone, category_id, subcategory_id, staff_id, service_charges, department_charges, total_charges, token_id, expiry_date, created_at, customer_service_id FROM service_entries WHERE id = $1',
      [parseInt(serviceEntryId)]
    );
    if (serviceEntryResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Service Entry ID ${serviceEntryId} not found` });
    }
    const serviceEntry = serviceEntryResult.rows[0];

    const serviceResult = await client.query('SELECT id FROM services WHERE id = $1', [serviceEntry.category_id]);
    if (serviceResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Service ID ${serviceEntry.category_id} not found` });
    }

    const subcategoryResult = await client.query(
      'SELECT id FROM subcategories WHERE id = $1 AND service_id = $2',
      [serviceEntry.subcategory_id, serviceEntry.category_id]
    );
    if (subcategoryResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Subcategory ID ${serviceEntry.subcategory_id} not found for service ID ${serviceEntry.category_id}` });
    }

    const staffResult = await client.query('SELECT id, centre_id, name FROM staff WHERE id = $1 AND status = $2', [parseInt(assignedTo), 'Active']);
    if (staffResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Staff ID ${assignedTo} not found or not active` });
    }
    const assignedStaffCentreId = staffResult.rows[0].centre_id;

    const entryStaffResult = await client.query('SELECT centre_id FROM staff WHERE id = $1', [serviceEntry.staff_id]);
    if (entryStaffResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Staff ID ${serviceEntry.staff_id} not found for service entry` });
    }
    const centreId = entryStaffResult.rows[0].centre_id;

    if (req.user.role !== 'superadmin') {
      if (!req.user.centre_id) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'Centre ID required for non-superadmin users' });
      }
      if (assignedStaffCentreId !== parseInt(req.user.centre_id) || centreId !== parseInt(req.user.centre_id)) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: `Staff ID ${assignedTo} or Service Entry ID ${serviceEntryId} does not belong to your centre` });
      }
    }

    if (applicationNumber) {
      const existingEntry = await client.query(
        'SELECT id FROM service_tracking WHERE application_number = $1',
        [applicationNumber.trim()]
      );
      if (existingEntry.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: `Application number ${applicationNumber} already exists` });
      }
    }

    // Calculate progress based on current_step, not status
    const stepProgressMap = {
      'Submitted': 25,
      'Initial Review': 50,
      'Document Verification': 75,
      'Final Approval': 100
    };
    
    let progress = stepProgressMap[currentStep || 'Submitted'] || 25;
    
    // Override for completed/paid status
    if (status === 'completed' || status === 'paid') {
      progress = 100;
    }

    const result = await client.query(
      `INSERT INTO service_tracking (
        application_number, service_entry_id, assigned_to, status, current_step, 
        estimated_delivery, average_time, notes, progress, aadhaar, email, priority, updated_at,
        aadhaar_hash, aadhaar_last4
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CURRENT_TIMESTAMP, $13, $14)
      RETURNING *`,
      [
        applicationNumber ? applicationNumber.trim() : (serviceEntry.token_id ? `T${serviceEntry.token_id}` : `APP${serviceEntryId}`),
        parseInt(serviceEntryId),
        parseInt(assignedTo),
        status,
        currentStep || 'Submitted',
        estimatedDelivery || null,
        averageTime || null,
        notes || null,
        progress,
        aadhaarColumns(aadhaar)?.aadhaar ?? null, // masked "XXXX-XXXX-1234", never the full number
        email || null,
        priority || 'medium',
        aadhaarColumns(aadhaar)?.aadhaar_hash ?? null,
        aadhaarColumns(aadhaar)?.aadhaar_last4 ?? null
      ]
    );
    const newEntry = result.rows[0];
    const firstStatus = await setInitialStatus(client, newEntry.id, { changedBy: req.user.id });
    if (firstStatus) {
      newEntry.status = firstStatus.stage;
      newEntry.current_step = firstStatus.label;
      newEntry.status_key = firstStatus.key;
    }
    // the customer with this Aadhaar sees this entry in their portal
    if (newEntry.aadhaar_hash) await linkEntryToCustomerByAadhaar(client, newEntry.service_entry_id, newEntry.aadhaar_hash);

    const defaultSteps = [
      { name: 'Submitted', completed: true, step_order: 1, estimated_days: 1, date: serviceEntry.created_at || new Date() },
      { name: 'Initial Review', completed: status !== 'pending', step_order: 2, estimated_days: 3, date: status !== 'pending' ? new Date() : null },
      { name: 'Document Verification', completed: status === 'completed' || currentStep === 'Document Verification', step_order: 3, estimated_days: 5, date: (status === 'completed' || currentStep === 'Document Verification') ? new Date() : null },
      { name: 'Final Approval', completed: status === 'completed', step_order: 4, estimated_days: 2, date: status === 'completed' ? new Date() : null }
    ];

    const stepsData = [];
    for (const step of defaultSteps) {
      const stepResult = await client.query(
        `INSERT INTO service_tracking_steps (
          service_tracking_id, name, completed, date, created_at, step_order, estimated_days
        ) VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP, $5, $6)
        RETURNING id, name, completed, date, created_at, step_order, estimated_days`,
        [newEntry.id, step.name, step.completed, step.date, step.step_order, step.estimated_days]
      );
      stepsData.push({
        id: stepResult.rows[0].id,
        name: stepResult.rows[0].name,
        completed: stepResult.rows[0].completed,
        date: stepResult.rows[0].date ? stepResult.rows[0].date.toISOString() : null,
        created_at: stepResult.rows[0].created_at ? stepResult.rows[0].created_at.toISOString() : null,
        step_order: stepResult.rows[0].step_order,
        estimated_days: stepResult.rows[0].estimated_days
      });
    }

    await client.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      [
        'Service Tracking Created',
        req.user.username,
        `Created service tracking entry ${newEntry.application_number || 'N/A'} for service entry ${serviceEntryId} by ${req.user.role} with aadhaar ${newEntry.aadhaar || 'N/A'}, priority ${priority || 'Medium'}`,
        centreId
      ]
    );

    // ========== ACTIVITY LOGGING ==========
    // Log task creation activity
    const serviceName = (await client.query('SELECT name FROM services WHERE id = $1', [serviceEntry.category_id])).rows[0].name;
    await logActivity({
      centre_id: centreId,
      related_type: 'service_tracking',
      related_id: newEntry.id,
      action: 'Task Created',
      description: `New task created for ${serviceEntry.customer_name} - ${serviceName} (Application: ${newEntry.application_number || 'N/A'})`,
      performed_by: req.user.id,
      performed_by_role: req.user.role
    });
    // ======================================

    io.to(`centre_${centreId}`).emit('serviceTrackingUpdate', {
      application_number: newEntry.application_number,
      status: newEntry.status,
      aadhaar: newEntry.aadhaar,
      email: newEntry.email,
      priority: newEntry.priority,
      message: `New service tracking entry ${newEntry.application_number || 'N/A'} created`
    });

    // 🔄 Sync with customer_services if this service entry is linked to one
    if (serviceEntry.customer_service_id) {
      await syncWithCustomerServices(client, newEntry, serviceEntry.customer_service_id);
    }

    await client.query('COMMIT');

    // Send notification with status (not currentStep) — only after the data is saved
    await notifyAfterCommit(serviceEntryId, newEntry.status, newEntry.current_step, notes, newEntry.public_token, newEntry.application_number, newEntry.current_step);

    res.status(201).json({
      message: 'Service tracking entry created successfully',
      entry: {
        id: newEntry.id,
        service_entry_id: newEntry.service_entry_id,
        customer_service_id: serviceEntry.customer_service_id,
        application_number: newEntry.application_number,
        customer_name: serviceEntry.customer_name,
        phone: serviceEntry.phone,
        service_name: (await client.query('SELECT name FROM services WHERE id = $1', [serviceEntry.category_id])).rows[0].name,
        subcategory_name: (await client.query('SELECT name FROM subcategories WHERE id = $1', [serviceEntry.subcategory_id])).rows[0].name,
        category_id: serviceEntry.category_id,
        subcategory_id: serviceEntry.subcategory_id,
        service_charges: parseFloat(serviceEntry.service_charges),
        department_charges: parseFloat(serviceEntry.department_charges),
        total_charges: parseFloat(serviceEntry.total_charges),
        assigned_to: newEntry.assigned_to,
        assigned_to_name: staffResult.rows[0].name,
        status: newEntry.status,
        current_step: newEntry.current_step,
        estimated_delivery: newEntry.estimated_delivery ? newEntry.estimated_delivery.toISOString() : null,
        average_time: newEntry.average_time,
        notes: newEntry.notes,
        progress: newEntry.progress,
        aadhaar: newEntry.aadhaar,
        email: newEntry.email,
        priority: newEntry.priority,
        expiry_date: serviceEntry.expiry_date ? serviceEntry.expiry_date.toISOString() : null,
        steps: stepsData,
        updated_at: newEntry.updated_at ? newEntry.updated_at.toISOString() : null
      }
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('servicetracking.js: Error creating service tracking entry:', err);
    res.status(500).json({ error: 'Failed to create service tracking entry: ' + err.message });
  } finally {
    client.release();
  }
});

// Helper function to sync service_tracking with customer_services
const syncWithCustomerServices = async (client, trackingEntry, customerServiceId) => {
  if (!customerServiceId) return;

  console.log('servicetracking.js: Syncing tracking entry to customer_services:', {
    trackingId: trackingEntry.id,
    customerServiceId,
    applicationNumber: trackingEntry.application_number,
    status: trackingEntry.status,
    currentStep: trackingEntry.current_step,
    progress: trackingEntry.progress,
    estimatedDelivery: trackingEntry.estimated_delivery,
    assignedTo: trackingEntry.assigned_to
  });

  // First, get the current service_data to preserve existing structure
  const currentData = await client.query(
    'SELECT service_data FROM customer_services WHERE id = $1',
    [customerServiceId]
  );
  
  const currentServiceData = currentData.rows[0]?.service_data || {};
  
  // Determine payment status based on tracking status
  let paymentStatus = 'pending';
  if (trackingEntry.status === 'completed') {
    paymentStatus = 'completed';
  } else if (trackingEntry.status === 'paid') {
    paymentStatus = 'paid';
  } else {
    // Preserve existing payment status if available
    paymentStatus = currentServiceData.payment?.payment_status || 'pending';
  }

  // Get assigned staff name
  let assignedStaffName = null;
  if (trackingEntry.assigned_to) {
    const staffResult = await client.query(
      'SELECT name FROM staff WHERE id = $1',
      [trackingEntry.assigned_to]
    );
    assignedStaffName = staffResult.rows[0]?.name || null;
  }

  // Calculate progress based on current_step if not provided
  const stepProgressMap = {
    'Submitted': 25,
    'Initial Review': 50,
    'Document Verification': 75,
    'Final Approval': 100,
    'Documents Submitted': 40,
    'Under Review': 50,
    'In Progress': 60,
    'Completed': 100
  };
  
  // Use the progress from tracking entry, or calculate from current_step
  const progress = trackingEntry.progress || 
                   stepProgressMap[trackingEntry.current_step || 'Submitted'] || 
                   25;

  // Get estimated delivery as string in YYYY-MM-DD format
  let estimatedDeliveryStr = null;
  if (trackingEntry.estimated_delivery) {
    if (trackingEntry.estimated_delivery instanceof Date) {
      estimatedDeliveryStr = trackingEntry.estimated_delivery.toISOString().split('T')[0];
    } else {
      estimatedDeliveryStr = trackingEntry.estimated_delivery;
    }
  }

  // Update customer_services with tracking information
  await client.query(
    `UPDATE customer_services
     SET 
       status = $1,
       application_number = COALESCE($2, application_number),
       estimated_completion = $3,
       remarks = $4,
       last_updated = NOW(),
       service_data = jsonb_set(
         jsonb_set(
           jsonb_set(
             jsonb_set(
               COALESCE(service_data, '{}'::jsonb),
               '{tracking}',
               $5::jsonb
             ),
             '{payment,payment_status}',
             $6::jsonb
           ),
           '{assigned_staff}',
           $7::jsonb
         ),
         '{progress}',
         $8::jsonb
       )
     WHERE id = $9
     RETURNING *`,
    [
      trackingEntry.status,                          // $1 - text
      trackingEntry.application_number,              // $2 - text
      estimatedDeliveryStr,                          // $3 - text or null
      trackingEntry.notes || 'Status updated',       // $4 - text
      JSON.stringify({                                // $5 - jsonb
        current_step: trackingEntry.current_step,
        progress: progress,
        updated_at: new Date().toISOString(),
        assigned_staff_id: trackingEntry.assigned_to,
        assigned_staff_name: assignedStaffName,
        estimated_delivery: estimatedDeliveryStr,
        application_number: trackingEntry.application_number
      }),
      JSON.stringify(paymentStatus),                  // $6 - jsonb
      JSON.stringify({                                // $7 - jsonb
        id: trackingEntry.assigned_to,
        name: assignedStaffName
      }),
      JSON.stringify(progress),                       // $8 - jsonb
      customerServiceId                               // $9 - integer
    ]
  );

  console.log(`servicetracking.js: Synced customer_service ${customerServiceId} with progress ${progress}%`);

  // If we have aadhaar, update the customer_documents table
  if (trackingEntry.aadhaar && /^\d{12}$/.test(trackingEntry.aadhaar)) {
    // First get the customer_id
    const customerResult = await client.query(
      `SELECT customer_id FROM customer_services WHERE id = $1`,
      [customerServiceId]
    );
    
    if (customerResult.rows.length > 0) {
      const customerId = customerResult.rows[0].customer_id;
      
      // Check if Aadhaar document already exists for this customer
      const aadhaarDocResult = await client.query(
        `SELECT id FROM customer_documents 
         WHERE customer_id = $1 AND document_name ILIKE '%aadhaar%' AND is_latest = true`,
        [customerId]
      );
      
      if (aadhaarDocResult.rows.length > 0) {
        // Update existing Aadhaar document
        await client.query(
          `UPDATE customer_documents 
           SET document_number = $1, updated_at = NOW()
           WHERE id = $2`,
          [trackingEntry.aadhaar, aadhaarDocResult.rows[0].id]
        );
      } else {
        // Insert new Aadhaar document
        await client.query(
          `INSERT INTO customer_documents 
           (customer_id, document_name, document_number, status, is_latest, version, created_at, updated_at)
           VALUES ($1, $2, $3, 'approved', true, 1, NOW(), NOW())`,
          [customerId, 'Aadhaar Card', trackingEntry.aadhaar]
        );
      }
    }
  }

  // Update email in customers table if provided
  if (trackingEntry.email) {
    const customerResult = await client.query(
      `SELECT customer_id FROM customer_services WHERE id = $1`,
      [customerServiceId]
    );
    
    if (customerResult.rows.length > 0) {
      const customerId = customerResult.rows[0].customer_id;
      
      await client.query(
        `UPDATE customers
         SET email = COALESCE($1, email), updated_at = NOW()
         WHERE id = $2`,
        [trackingEntry.email, customerId]
      );
    }
  }

  // Update phone in customers table if provided
  if (trackingEntry.phone) {
    const customerResult = await client.query(
      `SELECT customer_id FROM customer_services WHERE id = $1`,
      [customerServiceId]
    );
    
    if (customerResult.rows.length > 0) {
      const customerId = customerResult.rows[0].customer_id;
      
      await client.query(
        `UPDATE customers
         SET primary_phone = COALESCE($1, primary_phone), updated_at = NOW()
         WHERE id = $2`,
        [trackingEntry.phone, customerId]
      );
    }
  }
};

/**
 * PUT /api/servicetracking/:id - Update service tracking entry
 */
router.put('/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  // currentStep is no longer used: the status list (statusKey) gives the label. A `status`
  // (stage) still works and picks the first status of that stage.
  const { status: requestedStatus, statusKey, assignedTo, estimatedDelivery, averageTime, notes, priority, trackingValues } = req.body;
  let status = requestedStatus;
  // Normalise what staff type or paste: spaces/dashes in Aadhaar and application numbers, stray spaces in email
  const aadhaar = typeof req.body.aadhaar === 'string' ? req.body.aadhaar.replace(/[\s-]/g, '') : req.body.aadhaar;
  const email = typeof req.body.email === 'string' ? req.body.email.trim() : req.body.email;
  const applicationNumber = typeof req.body.applicationNumber === 'string'
    ? req.body.applicationNumber
      .replace(/[\u2010-\u2015\u2212]/g, '-') // pasted en/em dashes -> plain hyphen; hyphens are valid (CRB-M0122121-2026)
      .replace(/[\s\u200B-\u200D\uFEFF]+/g, '')
      .toUpperCase()
    : req.body.applicationNumber;

  if (isNaN(parseInt(id, 10))) {
    return res.status(400).json({ error: 'Invalid tracking ID provided.' });
  }
  
  console.log('servicetracking.js: Received update payload:', JSON.stringify({ id, applicationNumber, status, statusKey, assignedTo, estimatedDelivery, averageTime, notes, aadhaar, email, priority }, null, 2));

  const client = await pool.connect();
  try {
    const errors = [];
    if (applicationNumber && typeof applicationNumber !== 'string') {
      errors.push('applicationNumber must be a string');
    }
    if (status && !['pending', 'in_progress', 'completed', 'rejected', 'resubmit', 'paid'].includes(status)) {
      errors.push('status must be one of: pending, in_progress, completed, rejected, resubmit, paid');
    }
    if (assignedTo && isNaN(parseInt(assignedTo))) {
      errors.push('assignedTo must be a valid integer');
    }
    if (estimatedDelivery && isNaN(Date.parse(estimatedDelivery))) {
      errors.push('estimatedDelivery must be a valid date');
    }
    if (applicationNumber && applicationNumber.length > 50) {
      errors.push('applicationNumber is too long (max 50 characters)');
    }
    if (aadhaarColumns(aadhaar)?.invalid) {
      errors.push('aadhaar must be a 12-digit number');
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push('email must be a valid email address');
    }
    if (priority && !['low', 'medium', 'high'].includes(priority)) {
      errors.push('priority must be one of: low, medium, high');
    }

    if (errors.length > 0) {
      console.log('servicetracking.js: Validation errors:', errors);
      return res.status(400).json({ error: 'Invalid fields', details: errors });
    }

    await client.query('BEGIN');

    const entryResult = await client.query(
      `
      SELECT
        application_number,
        service_entry_id,
        status,
        status_key,
        current_step,
        assigned_to,
        progress,
        aadhaar,
        email,
        priority,
        tracking_values
      FROM service_tracking
      WHERE id = $1
      `,
      [parseInt(id)]
    );
    if (entryResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: `Service tracking entry ID ${id} not found` });
    }
    const existingEntry = entryResult.rows[0];

    const serviceEntry = await client.query(
      'SELECT staff_id, category_id, subcategory_id, customer_name, phone, service_charges, department_charges, total_charges, token_id, expiry_date, customer_service_id FROM service_entries WHERE id = $1',
      [existingEntry.service_entry_id]
    );
    if (serviceEntry.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Service Entry ID ${existingEntry.service_entry_id} not found` });
    }
    const entryStaffResult = await client.query('SELECT centre_id FROM staff WHERE id = $1', [serviceEntry.rows[0].staff_id]);
    if (entryStaffResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Staff ID ${serviceEntry.rows[0].staff_id} not found for service entry` });
    }
    const centreId = entryStaffResult.rows[0].centre_id;
    const customerServiceId = serviceEntry.rows[0].customer_service_id;

    // staff: only applications assigned to them. Admin and supervisor: any in their centre.
    if (req.user.role === 'staff') {
      const assignedCheck = await client.query(
        'SELECT id FROM service_tracking WHERE id = $1 AND assigned_to = $2',
        [parseInt(id), parseInt(req.user.id)]
      );
      if (assignedCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'Unauthorized: You can only update entries assigned to you' });
      }
    } else if (['admin', 'supervisor'].includes(req.user.role) && centreId !== parseInt(req.user.centre_id)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Unauthorized: You can only update entries in your centre' });
    }

    let assignedToName = null;
    if (assignedTo) {
      const staffResult = await client.query('SELECT id, centre_id, name FROM staff WHERE id = $1 AND status = $2', [parseInt(assignedTo), 'Active']);
      if (staffResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: `Staff ID ${assignedTo} not found or not active` });
      }
      if (req.user.role !== 'superadmin' && staffResult.rows[0].centre_id !== parseInt(req.user.centre_id)) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: `Staff ID ${assignedTo} does not belong to your centre` });
      }
      assignedToName = staffResult.rows[0].name;
    }

    if (applicationNumber && applicationNumber !== existingEntry.application_number) {
      const existingEntryCheck = await client.query(
        'SELECT id FROM service_tracking WHERE application_number = $1 AND id != $2',
        [applicationNumber.trim(), parseInt(id)]
      );
      if (existingEntryCheck.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: `Application number ${applicationNumber} already exists` });
      }
    }

    // Status from the service's list (see utils/statusLists.js)
    let progress = existingEntry.progress;
    let toItem = null;
    let fromItem = null;
    if (statusKey || status) {
      const listRow = (await client.query(
        `SELECT (SELECT status_list FROM services WHERE id = $1) AS service_list,
                (SELECT status_list FROM subcategories WHERE id = $2) AS sub_list`,
        [serviceEntry.rows[0].category_id, serviceEntry.rows[0].subcategory_id]
      )).rows[0];
      const statusList = resolveStatusList(listRow.service_list, listRow.sub_list);
      fromItem = currentStatus(statusList, existingEntry.status_key, existingEntry.status);
      toItem = statusKey
        ? findStatus(statusList, statusKey)
        : (fromItem.stage === normalizeStage(status) ? fromItem : statusForStage(statusList, status));
      if (!toItem) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: statusKey ? 'That status is not in this service\'s list' : 'This service has no status in that stage' });
      }
      status = toItem.stage;
      if (toItem.key === existingEntry.status_key) toItem = null; // nothing changes
      else progress = progressFor(statusList, toItem.key, progress || 0);
    }

    // Tracking details (date of birth, file number…): saved with this update, and the ones
    // required for tracking must be filled before the status can change.
    const fieldRow = (await client.query(
      `SELECT (SELECT tracking_fields FROM services WHERE id = $1) AS sf,
              (SELECT tracking_fields FROM subcategories WHERE id = $2) AS bf`,
      [serviceEntry.rows[0].category_id, serviceEntry.rows[0].subcategory_id]
    )).rows[0];
    const trackingFields = resolveFields(fieldRow.sf, fieldRow.bf);
    let newTrackingValues = null;
    let changedDetails = [];
    if (trackingValues && typeof trackingValues === 'object' && trackingFields.length) {
      const submitted = { ...trackingValues };
      delete submitted[APPLICATION_NUMBER]; // the application number comes in applicationNumber
      try {
        const applied = applyValues(trackingFields, existingEntry.tracking_values, submitted);
        newTrackingValues = applied.values;
        changedDetails = applied.changed;
      } catch (e) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: e.message });
      }
    }
    if (toItem) {
      const after = {
        tracking_values: newTrackingValues || existingEntry.tracking_values,
        application_number: applicationNumber !== undefined ? (applicationNumber || '').trim() : existingEntry.application_number,
      };
      const missing = missingFields(trackingFields, after);
      if (missing.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: missingMessage(missing.map((f) => f.label)), missingFields: missing.map((f) => f.key) });
      }
    }

    const updateFields = [];
    const updateValues = [];
    let paramIndex = 1;

    if (applicationNumber !== undefined) {
      updateFields.push(`application_number = $${paramIndex++}`);
      // Empty means "not added yet". (Never invent APP<id> / T<token> numbers: they look real.)
      updateValues.push(applicationNumber || null);
    }
    if (toItem) {
      updateFields.push(`status = $${paramIndex++}`);
      updateValues.push(toItem.stage);
      updateFields.push(`status_key = $${paramIndex++}`);
      updateValues.push(toItem.key);
      updateFields.push(`current_step = $${paramIndex++}`);
      updateValues.push(toItem.label.slice(0, 100));
      updateFields.push(`status_changed_at = NOW()`);
    }
    if (newTrackingValues) {
      updateFields.push(`tracking_values = $${paramIndex++}::jsonb`);
      updateValues.push(JSON.stringify(newTrackingValues));
    }
    if (assignedTo !== undefined && (assignedTo || req.user.role !== 'staff')) {
      // null / '' = Unassigned (admins only, so staff can't lock themselves out)
      updateFields.push(`assigned_to = $${paramIndex++}`);
      updateValues.push(assignedTo ? parseInt(assignedTo) : null);
    }
    if (estimatedDelivery !== undefined) {
      updateFields.push(`estimated_delivery = $${paramIndex++}`);
      updateValues.push(estimatedDelivery || null);
    }
    if (averageTime !== undefined) {
      updateFields.push(`average_time = $${paramIndex++}`);
      updateValues.push(averageTime || null);
    }
    if (notes !== undefined) {
      updateFields.push(`notes = $${paramIndex++}`);
      updateValues.push(notes || null);
    }
    if (aadhaar !== undefined) {
      // masked value sent back unchanged → leave it; otherwise masked + fingerprint, never the full number
      const aad = aadhaarColumns(aadhaar);
      if (aad !== undefined) {
        updateFields.push(`aadhaar = $${paramIndex++}`);
        updateValues.push(aad?.aadhaar ?? null);
        updateFields.push(`aadhaar_hash = $${paramIndex++}`);
        updateValues.push(aad?.aadhaar_hash ?? null);
        updateFields.push(`aadhaar_last4 = $${paramIndex++}`);
        updateValues.push(aad?.aadhaar_last4 ?? null);
      }
    }
    if (email !== undefined) {
      updateFields.push(`email = $${paramIndex++}`);
      updateValues.push(email || null);
    }
    if (priority !== undefined) {
      updateFields.push(`priority = $${paramIndex++}`);
      updateValues.push(priority || 'medium');
    }
    updateFields.push(`progress = $${paramIndex++}`);
    updateValues.push(progress);
    updateFields.push(`updated_at = CURRENT_TIMESTAMP`);
    updateValues.push(parseInt(id));

    if (updateFields.length === 1) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'No fields to update' });
    }

    const updateQuery = `
      UPDATE service_tracking
      SET ${updateFields.join(', ')}
      WHERE id = $${paramIndex}
      RETURNING *
    `;
    const result = await client.query(updateQuery, updateValues);
    const updatedEntry = result.rows[0];
    if (aadhaarColumns(aadhaar) !== undefined) {
      await linkEntryToCustomerByAadhaar(client, updatedEntry.service_entry_id, updatedEntry.aadhaar_hash);
    }

    if (toItem) {
      await client.query(
        `INSERT INTO service_tracking_status_history
           (service_tracking_id, from_key, from_label, to_key, to_label, stage, source, changed_by)
         VALUES ($1, $2, $3, $4, $5, $6, 'staff', $7)`,
        [updatedEntry.id, existingEntry.status_key ? fromItem.key : null, existingEntry.current_step || fromItem.label,
         toItem.key, toItem.label, toItem.stage, parseInt(req.user.id, 10) || null]
      );
      await closeFollowUps(client, updatedEntry.id);
    }

    // Fetch updated steps
    const stepsResult = await client.query(
      `SELECT id, name, completed, date, created_at, step_order, estimated_days
       FROM service_tracking_steps
       WHERE service_tracking_id = $1
       ORDER BY step_order, created_at`,
      [updatedEntry.id]
    );
    const stepsData = stepsResult.rows.map(step => ({
      id: step.id,
      name: step.name,
      completed: step.completed,
      date: step.date ? step.date.toISOString() : null,
      created_at: step.created_at ? step.created_at.toISOString() : null,
      step_order: step.step_order,
      estimated_days: step.estimated_days
    }));


    const serviceName = (await client.query('SELECT name FROM services WHERE id = $1', [serviceEntry.rows[0].category_id])).rows[0].name;
    const subcategoryName = (await client.query('SELECT name FROM subcategories WHERE id = $1', [serviceEntry.rows[0].subcategory_id])).rows[0].name;

    await client.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      [
        'Service Tracking Updated',
        req.user.username,
        `Updated service tracking entry ${updatedEntry.application_number || 'N/A'} by ${req.user.role} with aadhaar ${updatedEntry.aadhaar || 'N/A'}, priority ${updatedEntry.priority || 'Medium'}`,
        centreId
      ]
    );

    // ========== ACTIVITY LOGGING ==========

    // 1. STATUS CHANGE
    if (toItem) {
      await logActivity({
        centre_id: centreId,
        related_type: 'service_tracking',
        related_id: parseInt(id),
        action: 'Status changed',
        description:
          `Changed from ${existingEntry.current_step || fromItem.label} to ${toItem.label}`,
        performed_by: req.user.id,
        performed_by_role: req.user.role
      });
    }


    // 1b. TRACKING DETAILS (names only, never the values: they can be personal, e.g. date of birth)
    if (changedDetails.length) {
      await logActivity({
        centre_id: centreId,
        related_type: 'service_tracking',
        related_id: parseInt(id),
        action: 'Details updated',
        description: `Updated ${changedDetails.join(', ')}`,
        performed_by: req.user.id,
        performed_by_role: req.user.role
      });
    }

    // 2. ASSIGNMENT CHANGE
    if (
        assignedTo !== undefined &&
        assignedTo !== null &&
        assignedTo !== '' &&
        parseInt(assignedTo) !== parseInt(existingEntry.assigned_to)
      ) {
      const newAssignedStaff = await client.query(
        'SELECT name FROM staff WHERE id = $1',
        [parseInt(assignedTo)]
      );

      const newAssignedName =
        newAssignedStaff.rows[0]?.name || 'Unknown staff';

      await logActivity({
        centre_id: centreId,
        related_type: 'service_tracking',
        related_id: parseInt(id),
        action: 'Service assigned',
        description: `Assigned to ${newAssignedName}`,
        performed_by: req.user.id,
        performed_by_role: req.user.role
      });
    }


    // ======================================

    io.to(`centre_${centreId}`).emit('serviceTrackingUpdate', {
      application_number: updatedEntry.application_number,
      status: updatedEntry.status,
      assigned_to: updatedEntry.assigned_to,
      aadhaar: updatedEntry.aadhaar,
      email: updatedEntry.email,
      priority: updatedEntry.priority,
      message: `Service tracking entry ${updatedEntry.application_number || 'N/A'} updated`
    });

    // 🔄 Sync with customer_services if linked
    if (customerServiceId) {
      await syncWithCustomerServices(client, updatedEntry, customerServiceId);
    }

    await client.query('COMMIT');

    // Send notification with the appropriate status — only after the data is saved
    if (toItem && toItem.notify !== false) {
      await notifyAfterCommit(
        updatedEntry.service_entry_id,
        updatedEntry.status,
        toItem.label,
        notes || updatedEntry.notes,
        updatedEntry.public_token,
        updatedEntry.application_number,
        toItem.label
      );
    }

    res.json({
      message: 'Service tracking entry updated successfully',
      entry: {
        id: updatedEntry.id,
        service_entry_id: updatedEntry.service_entry_id,
        customer_service_id: customerServiceId,
        application_number: updatedEntry.application_number,
        customer_name: serviceEntry.rows[0].customer_name,
        phone: serviceEntry.rows[0].phone,
        service_name: serviceName,
        subcategory_name: subcategoryName,
        category_id: serviceEntry.rows[0].category_id,
        subcategory_id: serviceEntry.rows[0].subcategory_id,
        service_charges: parseFloat(serviceEntry.rows[0].service_charges),
        department_charges: parseFloat(serviceEntry.rows[0].department_charges),
        total_charges: parseFloat(serviceEntry.rows[0].total_charges),
        assigned_to: updatedEntry.assigned_to,
        assigned_to_name: assignedToName || (await client.query('SELECT name FROM staff WHERE id = $1', [updatedEntry.assigned_to])).rows[0]?.name,
        status: updatedEntry.status,
        current_step: updatedEntry.current_step,
        estimated_delivery: updatedEntry.estimated_delivery ? updatedEntry.estimated_delivery.toISOString() : null,
        average_time: updatedEntry.average_time,
        notes: updatedEntry.notes,
        progress: updatedEntry.progress,
        aadhaar: updatedEntry.aadhaar,
        email: updatedEntry.email,
        priority: updatedEntry.priority,
        expiry_date: serviceEntry.rows[0].expiry_date ? serviceEntry.rows[0].expiry_date.toISOString() : null,
        steps: stepsData,
        updated_at: updatedEntry.updated_at ? updatedEntry.updated_at.toISOString() : null
      }
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('servicetracking.js: Error updating service tracking entry:', err);
    // Bad input that only the database catches -> tell staff what to fix (400), not a server error
    if (err.code === '22001') return res.status(400).json({ error: 'Invalid fields', details: ['A value is too long for this field (check the application number length)'] });
    if (err.code === '22007' || err.code === '22008') return res.status(400).json({ error: 'Invalid fields', details: ['estimatedDelivery must be a valid date'] });
    res.status(500).json({ error: 'Failed to update service tracking entry: ' + err.message });
  } finally {
    client.release();
  }
});

/**
 * PUT /api/servicetracking/entries/:id/update-status - Update only status
 */
// Body: { statusKey } (a status from the service's list) or { status } (a stage, e.g. a
// kanban drop: the application moves to the first status of that stage). Optional note.
router.put('/entries/:id/update-status', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { statusKey } = req.body || {};
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) || null : null;
  let status = req.body?.status;

  if (isNaN(parseInt(id, 10))) {
    return res.status(400).json({ error: 'Invalid tracking ID provided.' });
  }

  const client = await pool.connect();
  try {
    if (!statusKey && (!status || !['pending', 'in_progress', 'completed', 'rejected', 'resubmit', 'paid'].includes(status))) {
      return res.status(400).json({ error: 'Choose a status' });
    }

    await client.query('BEGIN');

    const entryResult = await client.query(
      'SELECT application_number, service_entry_id, status, status_key, current_step, progress, notes, aadhaar, email, priority, tracking_values FROM service_tracking WHERE id = $1',
      [parseInt(id)]
    );
    if (entryResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: `Service tracking entry ID ${id} not found` });
    }
    const existingEntry = entryResult.rows[0];

    const serviceEntry = await client.query(
      'SELECT staff_id, category_id, subcategory_id, customer_name, phone, service_charges, department_charges, total_charges, token_id, expiry_date, customer_service_id FROM service_entries WHERE id = $1',
      [existingEntry.service_entry_id]
    );
    if (serviceEntry.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Service Entry ID ${existingEntry.service_entry_id} not found` });
    }
    const entryStaffResult = await client.query('SELECT centre_id FROM staff WHERE id = $1', [serviceEntry.rows[0].staff_id]);
    if (entryStaffResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Staff ID ${serviceEntry.rows[0].staff_id} not found for service entry` });
    }
    const centreId = entryStaffResult.rows[0].centre_id;
    const customerServiceId = serviceEntry.rows[0].customer_service_id;

    // staff: only applications assigned to them. Admin and supervisor: any in their centre.
    if (req.user.role === 'staff') {
      const assignedCheck = await client.query(
        'SELECT id FROM service_tracking WHERE id = $1 AND assigned_to = $2',
        [parseInt(id), parseInt(req.user.id)]
      );
      if (assignedCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'Unauthorized: You can only update entries assigned to you' });
      }
    } else if (['admin', 'supervisor'].includes(req.user.role) && centreId !== parseInt(req.user.centre_id)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Unauthorized: You can only update entries in your centre' });
    }

    // Which status of the service's list: the one asked for, or the first of the stage asked for
    const listRow = (await client.query(
      `SELECT (SELECT status_list FROM services WHERE id = $1) AS service_list,
              (SELECT status_list FROM subcategories WHERE id = $2) AS sub_list`,
      [serviceEntry.rows[0].category_id, serviceEntry.rows[0].subcategory_id]
    )).rows[0];
    const statusList = resolveStatusList(listRow.service_list, listRow.sub_list);
    const fromItem = currentStatus(statusList, existingEntry.status_key, existingEntry.status);
    let toItem;
    if (statusKey) {
      toItem = findStatus(statusList, statusKey);
      if (!toItem) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'That status is not in this service\'s list any more. Reload the page.' });
      }
    } else {
      toItem = fromItem.stage === normalizeStage(status) ? fromItem : statusForStage(statusList, status);
      if (!toItem) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'This service has no status in that column' });
      }
    }
    status = toItem.stage;
    const keyChanged = toItem.key !== existingEntry.status_key;

    // Details required for tracking (date of birth, ARN…) must be filled before the status changes
    if (keyChanged) {
      const fieldRow = (await client.query(
        `SELECT (SELECT tracking_fields FROM services WHERE id = $1) AS sf,
                (SELECT tracking_fields FROM subcategories WHERE id = $2) AS bf`,
        [serviceEntry.rows[0].category_id, serviceEntry.rows[0].subcategory_id]
      )).rows[0];
      const missing = missingFields(resolveFields(fieldRow.sf, fieldRow.bf), existingEntry);
      if (missing.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: missingMessage(missing.map((f) => f.label)), missingFields: missing.map((f) => f.key) });
      }
    }
    const progress = progressFor(statusList, toItem.key, existingEntry.progress || 0);

    const result = await client.query(
      `UPDATE service_tracking
       SET status = $1, progress = $2, status_key = $4, current_step = $5,
           status_changed_at = CASE WHEN $6 THEN NOW() ELSE COALESCE(status_changed_at, NOW()) END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $3
       RETURNING *, (status_changed_at AT TIME ZONE current_setting('TimeZone')) AS status_changed_tz`,
      [status, progress, parseInt(id), toItem.key, toItem.label.slice(0, 100), keyChanged]
    );
    const updatedEntry = result.rows[0];

    if (keyChanged) {
      await client.query(
        `INSERT INTO service_tracking_status_history
           (service_tracking_id, from_key, from_label, to_key, to_label, stage, source, note, changed_by)
         VALUES ($1, $2, $3, $4, $5, $6, 'staff', $7, $8)`,
        [updatedEntry.id, existingEntry.status_key ? fromItem.key : null, existingEntry.current_step || fromItem.label,
         toItem.key, toItem.label, toItem.stage, note, parseInt(req.user.id, 10) || null]
      );
      await closeFollowUps(client, updatedEntry.id);
    }

    // 🔹 DEBUG: Check if status is 'completed'
    console.log("🔥 STATUS COMPLETED CHECK - Status value:", status);
    console.log("🔥 STATUS COMPLETED BLOCK ENTERED:", status === 'completed');

    // (Status WhatsApp notification is sent after COMMIT, below.)

    // ======================================
    // 🔹 AUTO CREATE REVIEW
    // ======================================
    // Scheduled only after the status message has gone out (after COMMIT), so it still arrives second.
    let scheduleReview = null;
    if (status === 'completed' && normalizeStage(existingEntry.status) !== 'completed') {
      const entryData = serviceEntry.rows[0];
      
      if (!entryData.customer_service_id) {
        try {
          const existingReview = await client.query(
            'SELECT id FROM service_reviews WHERE tracking_id = $1 AND is_submitted = true',
            [updatedEntry.id]
          );

          if (existingReview.rows.length === 0) {
            const centreNameResult = await client.query(
              'SELECT name FROM centres WHERE id = $1', 
              [centreId]
            );
            const actualCentreName = centreNameResult.rows[0]?.name || "Akshaya Sahayi";

            // Delay the feedback form by 2 seconds so the completion message arrives first.
            // Using setTimeout ensures the API doesn't hang for the user while waiting.
            scheduleReview = () => setTimeout(() => {
              createReviewRequest({
                centreId: centreId,
                trackingId: updatedEntry.id,
                serviceId: entryData.category_id,
                staffId: entryData.staff_id,
                customerName: entryData.customer_name,
                customerPhone: entryData.phone,
                centreName: actualCentreName 
              }).catch(err =>
                console.error("Review auto-send failed:", err)
              );
            }, 2000); 
          }
        } catch (err) {
          console.error("Review trigger error:", err);
        }
      }
    }

    // REMOVED: All the step update logic that was automatically changing steps based on status
    // We only update steps when current_step is explicitly changed in the main update endpoint

    // Fetch current steps (unchanged)
    const stepsResult = await client.query(
      `SELECT id, name, completed, date, created_at, step_order, estimated_days
       FROM service_tracking_steps
       WHERE service_tracking_id = $1
       ORDER BY step_order, created_at`,
      [updatedEntry.id]
    );
    const stepsData = stepsResult.rows.map(step => ({
      id: step.id,
      name: step.name,
      completed: step.completed,
      date: step.date ? step.date.toISOString() : null,
      created_at: step.created_at ? step.created_at.toISOString() : null,
      step_order: step.step_order,
      estimated_days: step.estimated_days
    }));

    console.log('servicetracking.js: Status updated, steps unchanged for service tracking ID:', id);

    const serviceName = (await client.query('SELECT name FROM services WHERE id = $1', [serviceEntry.rows[0].category_id])).rows[0].name;
    const subcategoryName = (await client.query('SELECT name FROM subcategories WHERE id = $1', [serviceEntry.rows[0].subcategory_id])).rows[0].name;

    await client.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      [
        'Service Tracking Status Updated',
        req.user.username,
        `Updated service tracking entry ${updatedEntry.application_number || 'N/A'} status to ${toItem.label} (${status}) by ${req.user.role}`,
        centreId
      ]
    );

    // ========== ACTIVITY LOGGING ==========

    // Log every actual status change
    if (keyChanged) {
      await logActivity({
        centre_id: centreId,
        related_type: 'service_tracking',
        related_id: parseInt(id),
        action: 'Status changed',
        description:
          `Changed from ${existingEntry.current_step || fromItem.label} to ${toItem.label}${note ? ` — ${note}` : ''}`,
        performed_by: req.user.id,
        performed_by_role: req.user.role
      });
    }

    // ======================================

    io.to(`centre_${centreId}`).emit('serviceTrackingUpdate', {
      application_number: updatedEntry.application_number,
      status: updatedEntry.status,
      aadhaar: updatedEntry.aadhaar,
      email: updatedEntry.email,
      priority: updatedEntry.priority,
      message: `Service tracking entry ${updatedEntry.application_number || 'N/A'} status updated to ${status}`
    });

    // Sync with customer_services if linked
    if (customerServiceId) {
      await syncWithCustomerServices(client, updatedEntry, customerServiceId);
    }

    await client.query('COMMIT');

    // Tell the customer (after the data is saved), unless this status is marked "don't notify"
    if (keyChanged && toItem.notify !== false) {
      await notifyAfterCommit(
        updatedEntry.service_entry_id,
        status,
        toItem.label,
        updatedEntry.notes,
        updatedEntry.public_token,
        updatedEntry.application_number,
        toItem.label
      );
    }
    if (scheduleReview) scheduleReview();

    res.json({
      message: 'Service tracking status updated successfully',
      entry: {
        id: updatedEntry.id,
        service_entry_id: updatedEntry.service_entry_id,
        customer_service_id: customerServiceId,
        application_number: updatedEntry.application_number,
        customer_name: serviceEntry.rows[0].customer_name,
        phone: serviceEntry.rows[0].phone,
        service_name: serviceName,
        subcategory_name: subcategoryName,
        category_id: serviceEntry.rows[0].category_id,
        subcategory_id: serviceEntry.rows[0].subcategory_id,
        service_charges: parseFloat(serviceEntry.rows[0].service_charges),
        department_charges: parseFloat(serviceEntry.rows[0].department_charges),
        total_charges: parseFloat(serviceEntry.rows[0].total_charges),
        assigned_to: updatedEntry.assigned_to,
        assigned_to_name: (await client.query('SELECT name FROM staff WHERE id = $1', [updatedEntry.assigned_to])).rows[0]?.name,
        status: updatedEntry.status,
        current_step: updatedEntry.current_step,
        status_list: statusList,
        status_key: toItem.key,
        status_label: toItem.label,
        status_days: toItem.days || null,
        status_changed_at: updatedEntry.status_changed_tz,
        overdue: false,
        estimated_delivery: updatedEntry.estimated_delivery ? updatedEntry.estimated_delivery.toISOString() : null,
        average_time: updatedEntry.average_time,
        notes: updatedEntry.notes,
        progress: updatedEntry.progress, // This will be based on current_step
        aadhaar: updatedEntry.aadhaar,
        email: updatedEntry.email,
        priority: updatedEntry.priority,
        expiry_date: serviceEntry.rows[0].expiry_date ? serviceEntry.rows[0].expiry_date.toISOString() : null,
        steps: stepsData,
        updated_at: updatedEntry.updated_at ? updatedEntry.updated_at.toISOString() : null
      }
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('servicetracking.js: Error updating service tracking status:', err);
    res.status(500).json({ error: 'Failed to update service tracking status: ' + err.message });
  } finally {
    client.release();
  }
});

/**
 * GET /api/servicetracking - Get all service tracking entries
 */
router.get('/', authenticateToken, async (req, res) => {
  const { today, centre_id } = req.query;
  const client = await pool.connect();
  try {
    let query = `
      SELECT 
        st.id, 
        st.service_entry_id,
        st.application_number,
        se.customer_name, 
        se.phone, 
        s.name AS service_name, 
        sc.name AS subcategory_name, 
        se.category_id,
        se.subcategory_id,
        se.service_charges,
        se.department_charges,
        se.total_charges,
        st.assigned_to, 
        staff.name AS assigned_to_name, 
        st.status, 
        st.current_step,
        st.estimated_delivery,
        st.average_time,
        st.notes,
        st.progress,
        st.aadhaar,
        st.email,
        st.priority,
        se.expiry_date,
        st.updated_at,
        se.created_at, 
        se.customer_service_id
      FROM service_tracking st
      JOIN service_entries se ON st.service_entry_id = se.id
      JOIN services s ON se.category_id = s.id
      JOIN subcategories sc ON se.subcategory_id = sc.id
      LEFT JOIN staff ON st.assigned_to = staff.id
      JOIN staff se_staff ON se.staff_id = se_staff.id
    `;
    let values = [];
    let conditions = [];

    if (today === 'true') {
      conditions.push(`st.updated_at::date = CURRENT_DATE`);
    }

    if (isStaffLike(req.user.role)) {
      conditions.push(`st.assigned_to = $${values.length + 1}`);
      values.push(parseInt(req.user.id));
    } else if (req.user.role === 'admin') {
      conditions.push(`se_staff.centre_id = $${values.length + 1}`);
      values.push(parseInt(req.user.centre_id));
    } else if (req.user.role === 'superadmin' && centre_id) {
      conditions.push(`se_staff.centre_id = $${values.length + 1}`);
      values.push(parseInt(centre_id));
    }

    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(' AND ')}`;
    }

    query += ` ORDER BY se.created_at DESC, st.id DESC`;

    console.log('servicetracking.js: Fetching service tracking entries with query:', query, 'values:', values);

    const entries = await fetchTrackingEntries(client, req, query, values);
    console.log('servicetracking.js: Service tracking entries fetched:', JSON.stringify(entries, null, 2));
    res.json(entries);
  } catch (err) {
    console.error('servicetracking.js: Error fetching service tracking entries:', err);
    res.status(500).json({ error: 'Failed to fetch service tracking entries: ' + err.message });
  } finally {
    client.release();
  }
});

// Used by the portal agents (utils/portalAgents.js) to send the usual status message after a change
export { notifyAfterCommit, syncWithCustomerServices };

export default router;