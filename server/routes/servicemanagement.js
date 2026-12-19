import express from 'express';
import pool from '../db.js';
import jwt from 'jsonwebtoken';
import { io } from '../server.js';
import { logActivity } from "../utils/activityLogger.js";
import { negativeWallets } from "../utils/walletWarnings.js";
import { triggerNotification } from '../utils/communication/notificationEngine.js';
import crypto from 'crypto';
import axios from "axios";
import notificationService from '../utils/notificationService.js';
import { BOOKING_MODES, getBookingMode } from '../utils/orgSettings.js';
import { linkCustomerToCentre } from '../utils/customerCentres.js';
import { aadhaarColumns } from '../utils/aadhaar.js';
import { todayIST, istParts, parseYear, yearBounds, yearScopeSql } from '../utils/dates.js';
import { lockServiceTask, completeServiceTask, afterServiceTaskCompleted } from '../services/serviceTaskLink.js';
import { scheduleUpiMatch } from "../services/upiMatcher.js";
import { isStaffLike, staffLimitsApply, ENTRY_MANAGERS } from "../utils/roles.js";
import { activeStaffSql } from "../utils/staffStatus.js";
import {
  normalizeRule, resolveEntryExpiry, syncHasExpiry, effectiveRule, isAuto, computeExpiry, describeRule,
} from "../utils/expiryRules.js";
import { addDays as addDaysYMD } from '../utils/dates.js';
import { normalizeStatusList, DEFAULT_STATUS_LIST, setInitialStatus } from "../utils/statusLists.js";
import { normalizeFieldList, saveEntryFields } from "../utils/trackingFields.js";
import { loadBillService, planEntryBill, saveEntryBill, entryBill, removeEntryBill, syncEntryBill } from "../utils/bills.js";

// Save the expiry rule sent with a service / subcategory form (undefined = form didn't send one).
// A service always has a rule; a subcategory's null means "same as the service".
async function saveExpiryRule(client, table, id, raw) {
  if (raw === undefined) return false;
  let rule = normalizeRule(raw);
  if (table === 'services' && !rule) rule = { type: 'none' };
  await client.query(`UPDATE ${table} SET expiry_rule = $1 WHERE id = $2`, [rule ? JSON.stringify(rule) : null, id]);
  return true;
}

const router = express.Router();

const httpErr = (status, message) => Object.assign(new Error(message), { status });

/** The website typed for a type: "https://…", or null for "same as the service". */
function typeWebsite(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  let url = null;
  try { url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`); } catch { /* not an address */ }
  if (!url || !/^https?:$/.test(url.protocol) || !url.hostname.includes('.') || text.length > 500) throw httpErr(400, 'Enter the website as https://…');
  return url.href;
}

/* Department fee wallet for an entry = the wallet THIS centre connected to the service
   (subcategory configuration first, then the service configuration).
   Never a wallet sent by the browser, never another centre's wallet. Before this, an old
   configuration that pointed at another centre's wallet took the fee from that centre silently. */
async function deptWalletFor(client, { centreId, categoryId, subcategoryId, sentWalletId, deptCharge, label }) {
  const cat = parseInt(categoryId, 10);
  const sub = parseInt(subcategoryId, 10);
  let walletId = null;
  if (!Number.isInteger(cat)) {
    walletId = parseInt(sentWalletId, 10) || null; // quick service: no configuration to look up
  } else {
    if (Number.isInteger(sub)) {
      const r = await client.query(
        'SELECT wallet_id FROM subcategory_configurations WHERE subcategory_id = $1 AND centre_id = $2',
        [sub, centreId]
      );
      walletId = r.rows[0]?.wallet_id ?? null;
    }
    if (!walletId) {
      const r = await client.query(
        'SELECT wallet_id FROM service_configurations WHERE service_id = $1 AND centre_id = $2',
        [cat, centreId]
      );
      walletId = r.rows[0]?.wallet_id ?? null;
    }
  }
  if (!(Number(deptCharge) > 0)) return walletId;
  if (!walletId) {
    throw httpErr(400, `${label}: no wallet is connected to this service for your centre. Ask the admin to connect one in Service Management.`);
  }
  const w = await client.query('SELECT centre_id FROM wallets WHERE id = $1', [walletId]);
  if (!w.rows.length || Number(w.rows[0].centre_id) !== Number(centreId)) {
    throw httpErr(409, `${label}: the wallet connected to this service belongs to another centre. Ask the admin to connect this centre's own wallet in Service Management.`);
  }
  return Number(walletId);
}

// Payment wallets must belong to the entry's centre too.
async function assertOwnWallets(client, walletIds, centreId) {
  const ids = [...new Set(walletIds.map((w) => parseInt(w, 10)).filter(Number.isInteger))];
  if (!ids.length) return;
  const r = await client.query('SELECT id FROM wallets WHERE id = ANY($1::int[]) AND centre_id = $2', [ids, centreId]);
  if (r.rows.length !== ids.length) throw httpErr(403, 'A payment wallet does not belong to your centre');
}

// Middleware to verify token and role
// Saves a service's (or sub-category's) required documents. Each item is a
// document type picked from the list, { document_type_id, note }, or, from
// older screens, just a name (found or added in the list by the database).
// The same type with the same note is kept once.
async function saveRequiredDocuments(client, serviceId, subId, list) {
  const saved = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const item = typeof raw === 'string' ? { name: raw } : (raw || {});
    const note = String(item.note || '').replace(/\s+/g, ' ').trim().slice(0, 200) || null;
    let typeId = Number(item.document_type_id) || null;
    if (typeId) {
      const { rows } = await client.query('SELECT id FROM document_master WHERE id = $1', [typeId]);
      if (!rows[0]) throw new Error('A chosen document no longer exists. Please pick it again.');
    } else {
      const name = String(item.name || '').replace(/\s+/g, ' ').trim();
      if (!name.replace(/[^a-zA-Z0-9]/g, '')) continue;
      typeId = (await client.query('SELECT doc_type_for($1) AS id', [name])).rows[0].id;
    }
    const key = `${typeId}|${(note || '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // document_name ("<type> (<note>)") is filled in by the database trigger.
    const { rows } = await client.query(
      `INSERT INTO required_documents (service_id, sub_category_id, document_type_id, note, document_name)
       VALUES ($1, $2, $3, $4, '') RETURNING *`,
      [serviceId, subId, typeId, note]
    );
    saved.push(rows[0]);
  }
  return saved;
}

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    console.log('servicemanagement.js: No token provided');
    return res.status(403).json({ error: 'Access token required' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    console.error('servicemanagement.js: Token verification error:', err.message);
    return res.status(403).json({ error: 'Invalid or expired token' });
  }
};

// Services and their types are shared by every centre: admins keep them current, and only the
// superadmin removes one, as that removes it from all centres.
const only = (roles, error) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error });
const canEditServices = only(['admin', 'superadmin'], 'Only an admin can change services');
const canDeleteServices = only(['superadmin'], 'Only the superadmin can delete this: every centre uses it');

// ==========================================
// CENTRAL COMMUNICATION ENGINE INTEGRATION
// ==========================================
const sendPendingPaymentWhatsApp = async ({
  customerName,
  serviceName,
  subcategoryName,
  pendingAmount,
  dueDate,
  phone,
  centreId 
}) => {
  try {
    const formattedPhone = phone.startsWith("+91")
      ? phone
      : `+91${phone.replace(/^\+91/, "")}`;

    // Map parameters exactly as your Libromi template expects them
    const templateParams = [
      customerName || "Customer",
      serviceName || "Service",
      subcategoryName || "General",
      pendingAmount.toString(),
      dueDate || "Today"
    ];

    // 🔥 HAND OFF TO THE CENTRAL NOTIFICATION ENGINE
    const response = await triggerNotification({
      eventKey: 'pending_payment',
      centreId: centreId,          
      customerPhone: formattedPhone,
      templateParams: templateParams
    });

    if (!response.success) {
      throw new Error(response.error || response.reason);
    }

    console.log("Pending payment WhatsApp sent via Engine");

    return {
      success: true,
      data: response.data,
    };
  } catch (err) {
    console.error("Pending payment WhatsApp failed:", err.message);
    return {
      success: false,
      error: err.message,
    };
  }
};

// ==========================================
// TOKEN NOTIFICATION HELPER
// ==========================================
const sendTokenNotification = async ({
  customerName,
  phone,
  tokenNumber,
  status,
  assignedStaff,
  centreId
}) => {
  try {
    // Map parameters exactly as your old 'campaigns' template expected them
    const templateParams = [
      customerName || 'Customer',
      tokenNumber || 'N/A',
      status || 'Pending',
      assignedStaff || 'Waiting for Assignment'
    ];

    // 🔥 HAND OFF TO THE CENTRAL NOTIFICATION ENGINE
    const response = await triggerNotification({
      eventKey: 'token_generated', // Ensure this key is mapped in communication_template_mappings
      centreId: centreId,          
      customerPhone: phone,
      templateParams: templateParams
    });

    if (!response.success) {
      throw new Error(response.error || response.reason);
    }

    console.log(`Token WhatsApp sent via Engine to ${phone}`);

    return {
      success: true,
      data: response.data,
    };
  } catch (err) {
    console.error("Token WhatsApp failed:", err.message);
    return {
      success: false,
      error: err.message,
    };
  }
};

// Get centres
router.get('/centres', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM centres ORDER BY name');
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching centres:', err);
    res.status(500).json({ error: 'Failed to fetch centres' });
  }
});

// GET /api/servicemanagement/services
router.get('/services', authenticateToken, async (req, res) => {
  const { search, centre_id } = req.query;
  const client = await pool.connect();
  try {
    // 🔥 SUPERADMIN MASTER VIEW (Returns raw services without centre configs)
    if (req.user.role === 'superadmin' && !centre_id) {
      let query = `
        SELECT s.*, (
          SELECT COALESCE(json_agg(sc), '[]'::json)
          FROM (
            SELECT sc.*, (
              SELECT COALESCE(json_agg(rd), '[]'::json)
              FROM required_documents rd
              WHERE rd.sub_category_id = sc.id
            ) AS required_documents
            FROM subcategories sc
            WHERE sc.service_id = s.id
          ) sc
        ) AS subcategories,
        (
          SELECT COALESCE(json_agg(rd), '[]'::json)
          FROM required_documents rd
          WHERE rd.service_id = s.id AND rd.sub_category_id IS NULL
        ) AS required_documents
        FROM services s
      `;
      let values = [];
      if (search && (typeof search !== 'string' || search.length > 100)) {
        return res.status(400).json({ error: 'Search query must be a string and less than 100 characters' });
      }
      if (search) {
        query += ` WHERE s.name ILIKE $1 OR s.description ILIKE $1
                  OR EXISTS (
                    SELECT 1 FROM subcategories sc
                    WHERE sc.service_id = s.id AND sc.name ILIKE $1
                  )`;
        values = [`%${search}%`];
      }
      query += ' ORDER BY s.name ASC';
      const result = await client.query(query, values);
      return res.json(result.rows);
    }

    // 🔥 ADMIN/STAFF CONFIGURATION VIEW
    const targetCentreId = centre_id ? parseInt(centre_id) : parseInt(req.user.centre_id);

    let query = `
      SELECT 
        s.id, s.name, s.description, s.website, s.status, s.requires_workflow, s.has_expiry, s.expiry_rule, s.status_list, s.tracking_fields, s.portal, s.service_kind, s.bill_settings,
        s.requires_wallet AS master_requires_wallet, -- set by the superadmin
        sc.wallet_id,
        COALESCE(sc.department_charge, 0) AS department_charges,
        COALESCE(sc.service_charge, 0) AS service_charges,
        COALESCE(sc.requires_wallet, s.requires_wallet) AS requires_wallet,
        (
          SELECT COALESCE(json_agg(sub), '[]'::json)
          FROM (
            SELECT 
              scat.id, scat.name, scat.service_id, scat.expiry_rule, scat.status_list, scat.tracking_fields, scat.website, scat.bill_settings, scat.portal,
              subconf.wallet_id,
              COALESCE(subconf.department_charge, 0) AS department_charges,
              COALESCE(subconf.service_charge, 0) AS service_charges,
              COALESCE(subconf.requires_wallet, false) AS requires_wallet,
              (
                SELECT COALESCE(json_agg(rd), '[]'::json)
                FROM required_documents rd
                WHERE rd.sub_category_id = scat.id
              ) AS required_documents
            FROM subcategories scat
            -- 🔥 LEFT JOIN: Shows subcategories even if not configured yet
            LEFT JOIN subcategory_configurations subconf ON scat.id = subconf.subcategory_id AND subconf.centre_id = $1
            WHERE scat.service_id = s.id 
              AND (subconf.is_enabled = true OR subconf.is_enabled IS NULL)
          ) sub
        ) AS subcategories,
        (
          SELECT COALESCE(json_agg(rd), '[]'::json)
          FROM required_documents rd
          WHERE rd.service_id = s.id AND rd.sub_category_id IS NULL
        ) AS required_documents
      FROM services s
      -- 🔥 LEFT JOIN: Shows master services to new centres so they can configure them!
      LEFT JOIN service_configurations sc ON s.id = sc.service_id AND sc.centre_id = $1
      WHERE s.status = 'active' AND (sc.is_enabled = true OR sc.is_enabled IS NULL)
    `;

    let values = [targetCentreId];

    if (search) {
      query += ` AND (s.name ILIKE $2 OR s.description ILIKE $2
                OR EXISTS (
                  SELECT 1 FROM subcategories scat
                  WHERE scat.service_id = s.id AND scat.name ILIKE $2
                ))`;
      values.push(`%${search}%`);
    }

    const result = await client.query(query, values);
    
    const services = result.rows.map(service => ({
      ...service,
      wallet_name: null, balance: null, wallet_type: null, is_shared: null, wallet_status: null, assigned_staff_id: null
    }));

    for (let service of services) {
      if (service.wallet_id) {
        const walletQuery = `SELECT * FROM wallets WHERE id = $1`;
        const walletResult = await client.query(walletQuery, [service.wallet_id]);
        if (walletResult.rows.length > 0) {
          const wallet = walletResult.rows[0];
          service.wallet_name = wallet.name;
          service.balance = wallet.balance;
          service.wallet_type = wallet.wallet_type;
          service.is_shared = wallet.is_shared;
          service.wallet_status = wallet.status;
          service.assigned_staff_id = wallet.assigned_staff_id;
        }
      }
    }

    res.json(services);
  } catch (err) {
    console.error('Error fetching services:', err);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }
});

// GET /api/servicemanagement/workflow_services
// Dedicated route for Operations Hub / Service Tracking (Only returns true workflow services)
router.get('/workflow_services', authenticateToken, async (req, res) => {
  const { search } = req.query;
  const client = await pool.connect();
  try {
    const targetCentreId = req.query.centre_id ? parseInt(req.query.centre_id) : parseInt(req.user.centre_id);

    if (search && (typeof search !== 'string' || search.length > 100)) {
      return res.status(400).json({ error: 'Search query must be a string and less than 100 characters' });
    }

    // FIX: superadmin has no centre_id, so parseInt() gave NaN and the query
    // crashed with a 500 (Operations Hub showed no services for superadmin).
    // With no centre chosen, superadmin gets every workflow service that is
    // enabled in at least one centre. Centre-specific charges / wallets don't
    // apply at that level, so they come back empty.
    if (Number.isNaN(targetCentreId)) {
      if (req.user.role !== 'superadmin') {
        return res.status(400).json({ error: 'No centre found for this user.' });
      }

      let globalQuery = `
        SELECT
          s.id, s.name, s.description, s.website, s.status, s.requires_workflow, s.has_expiry,
          NULL AS wallet_id,
          0 AS department_charges,
          0 AS service_charges,
          false AS requires_wallet,
          (
            SELECT COUNT(*)
            FROM knowledge_discussions kd
            JOIN knowledge_workspaces kw ON kd.workspace_id = kw.id
            WHERE kw.service_id = s.id
              AND (kd.status != 'solved' OR kd.status IS NULL)
              AND kd.deleted_at IS NULL
          ) AS open_discussions,
          (
            SELECT COUNT(*)
            FROM knowledge_discussions kd
            JOIN knowledge_workspaces kw ON kd.workspace_id = kw.id
            WHERE kw.service_id = s.id
              AND kd.status = 'solved'
              AND kd.deleted_at IS NULL
          ) AS closed_discussions,
          (
            SELECT COALESCE(json_agg(sub), '[]'::json)
            FROM (
              SELECT
                scat.id, scat.name, scat.service_id,
                NULL AS wallet_id,
                0 AS department_charges,
                0 AS service_charges,
                false AS requires_wallet,
                (
                  SELECT COALESCE(json_agg(rd), '[]'::json)
                  FROM required_documents rd
                  WHERE rd.sub_category_id = scat.id
                ) AS required_documents
              FROM subcategories scat
              WHERE scat.service_id = s.id
            ) sub
          ) AS subcategories,
          (
            SELECT COALESCE(json_agg(rd), '[]'::json)
            FROM required_documents rd
            WHERE rd.service_id = s.id AND rd.sub_category_id IS NULL
          ) AS required_documents
        FROM services s
        WHERE s.requires_workflow = true
          AND EXISTS (
            SELECT 1 FROM service_configurations sc
            WHERE sc.service_id = s.id AND sc.is_enabled = true
          )
      `;
      const globalValues = [];
      if (search) {
        globalQuery += ` AND (s.name ILIKE $1 OR s.description ILIKE $1
                  OR EXISTS (
                    SELECT 1 FROM subcategories scat
                    WHERE scat.service_id = s.id AND scat.name ILIKE $1
                  ))`;
        globalValues.push(`%${search}%`);
      }
      globalQuery += ` ORDER BY s.name ASC`;

      const globalResult = await client.query(globalQuery, globalValues);
      return res.json(globalResult.rows.map(service => ({
        ...service,
        open_discussions: parseInt(service.open_discussions, 10) || 0,
        closed_discussions: parseInt(service.closed_discussions, 10) || 0,
        wallet_name: null, balance: null, wallet_type: null, is_shared: null, wallet_status: null, assigned_staff_id: null
      })));
    }

    let query = `
      SELECT 
        s.id, s.name, s.description, s.website, s.status, s.requires_workflow, s.has_expiry,
        sc.wallet_id,
        COALESCE(sc.department_charge, 0) AS department_charges,
        COALESCE(sc.service_charge, 0) AS service_charges,
        COALESCE(sc.requires_wallet, false) AS requires_wallet,
        
        -- PRESERVED: COUNTS OPEN DISCUSSIONS FOR THIS SERVICE
        (
          SELECT COUNT(*) 
          FROM knowledge_discussions kd
          JOIN knowledge_workspaces kw ON kd.workspace_id = kw.id
          WHERE kw.service_id = s.id 
            AND (kd.status != 'solved' OR kd.status IS NULL) 
            AND kd.deleted_at IS NULL
        ) AS open_discussions,

        -- PRESERVED: COUNTS SOLVED DISCUSSIONS FOR THIS SERVICE
        (
          SELECT COUNT(*) 
          FROM knowledge_discussions kd
          JOIN knowledge_workspaces kw ON kd.workspace_id = kw.id
          WHERE kw.service_id = s.id 
            AND kd.status = 'solved' 
            AND kd.deleted_at IS NULL
        ) AS closed_discussions,

        (
          SELECT COALESCE(json_agg(sub), '[]'::json)
          FROM (
            SELECT 
              scat.id, scat.name, scat.service_id,
              subconf.wallet_id,
              COALESCE(subconf.department_charge, 0) AS department_charges,
              COALESCE(subconf.service_charge, 0) AS service_charges,
              COALESCE(subconf.requires_wallet, false) AS requires_wallet,
              (
                SELECT COALESCE(json_agg(rd), '[]'::json)
                FROM required_documents rd
                WHERE rd.sub_category_id = scat.id
              ) AS required_documents
            FROM subcategories scat
            JOIN subcategory_configurations subconf ON scat.id = subconf.subcategory_id
            WHERE scat.service_id = s.id 
              AND subconf.centre_id = $1 
              AND subconf.is_enabled = true
          ) sub
        ) AS subcategories,
        (
          SELECT COALESCE(json_agg(rd), '[]'::json)
          FROM required_documents rd
          WHERE rd.service_id = s.id AND rd.sub_category_id IS NULL
        ) AS required_documents
      FROM services s
      JOIN service_configurations sc ON s.id = sc.service_id
      WHERE s.requires_workflow = true 
        AND sc.centre_id = $1 
        AND sc.is_enabled = true
    `;
    
    let values = [targetCentreId];
    
    if (search && (typeof search !== 'string' || search.length > 100)) {
      return res.status(400).json({ error: 'Search query must be a string and less than 100 characters' });
    }
    
    if (search) {
      query += ` AND (s.name ILIKE $2 OR s.description ILIKE $2
                OR EXISTS (
                  SELECT 1 FROM subcategories scat
                  WHERE scat.service_id = s.id AND scat.name ILIKE $2
                ))`;
      values.push(`%${search}%`);
    }
    
    const result = await client.query(query, values);
    
    const services = result.rows.map(service => ({
      ...service,
      open_discussions: parseInt(service.open_discussions, 10) || 0,
      closed_discussions: parseInt(service.closed_discussions, 10) || 0,
      wallet_name: null, balance: null, wallet_type: null, is_shared: null, wallet_status: null, assigned_staff_id: null
    }));

    for (let service of services) {
      if (service.wallet_id) {
        const walletQuery = `SELECT * FROM wallets WHERE id = $1`;
        const walletResult = await client.query(walletQuery, [service.wallet_id]);
        if (walletResult.rows.length > 0) {
          const wallet = walletResult.rows[0];
          service.wallet_name = wallet.name;
          service.balance = wallet.balance;
          service.wallet_type = wallet.wallet_type;
          service.is_shared = wallet.is_shared;
          service.wallet_status = wallet.status;
          service.assigned_staff_id = wallet.assigned_staff_id;
        }
      }
    }

    res.json(services);
  } catch (err) {
    console.error('Error fetching workflow services:', err);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }
});

// POST /api/servicemanagement/services
router.post('/services', authenticateToken, canEditServices, async (req, res) => {
  const {
    name, description, wallet_id, website, status,
    department_charges, service_charges, requires_wallet,
    requires_workflow, requiredDocuments, has_expiry
  } = req.body;

  const client = await pool.connect();
  try {
    if (!name || !description || !website || !status || department_charges == null || service_charges == null) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    await client.query('BEGIN');

    let finalWalletId = null;
    if (req.user.role === 'superadmin') {
      if (wallet_id) {
        throw new Error('Superadmins cannot set wallet_id for services at the master level');
      }
    } else if (requires_wallet && wallet_id) {
      const walletQuery = `SELECT id, centre_id FROM wallets WHERE id = $1`;
      const walletResult = await client.query(walletQuery, [wallet_id]);
      if (walletResult.rows.length === 0) {
        throw new Error('Invalid wallet selected');
      }
      if (walletResult.rows[0].centre_id !== req.user.centre_id) {
        throw new Error('Wallet does not belong to your centre');
      }
      finalWalletId = wallet_id;
    } else if (requires_wallet && !wallet_id) {
      throw new Error('Wallet ID is required when requires_wallet is true for admins');
    } else if (!requires_wallet && wallet_id) {
      throw new Error('Wallet ID should not be provided when requires_wallet is false');
    }

    // 🔥 1. Insert into Master Table (No Financials for true architecture, but legacy columns kept for safety)
    const serviceQuery = `
      INSERT INTO services (name, description, website, status, requires_workflow, has_expiry, created_at, updated_at, department_charges, service_charges, requires_wallet, wallet_id)
      VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW(), $7, $8, $9, $10)
      RETURNING *
    `;
    const serviceValues = [
      name, description, website, status,
      requires_workflow !== false, has_expiry || false,
      department_charges, service_charges, requires_wallet || false, finalWalletId
    ];
    const serviceResult = await client.query(serviceQuery, serviceValues);
    const newService = serviceResult.rows[0];
    if (await saveExpiryRule(client, 'services', newService.id, req.body.expiry_rule)) {
      await syncHasExpiry(client, newService.id);
      Object.assign(newService, (await client.query('SELECT has_expiry, expiry_rule FROM services WHERE id = $1', [newService.id])).rows[0]);
    }

    // 🔥 2. Insert into Configuration Table ONLY if not Superadmin
    if (req.user.role !== 'superadmin') {
      const configQuery = `
        INSERT INTO service_configurations (centre_id, service_id, wallet_id, service_charge, department_charge, requires_wallet, is_enabled, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, true, NOW(), NOW())
      `;
      await client.query(configQuery, [
        req.user.centre_id, newService.id, finalWalletId, service_charges, department_charges, requires_wallet || false
      ]);
    }

    // 3. Insert Documents
    let documents = [];
    if (requiredDocuments && Array.isArray(requiredDocuments) && requiredDocuments.length > 0) {
      documents = await saveRequiredDocuments(client, newService.id, null, requiredDocuments);
    }

    const auditDetails = `Created service ${name} by ${req.user.role}`;
    await client.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())`,
      ['Service Created', req.user.username, auditDetails, req.user.centre_id]
    );

    await client.query('COMMIT');

    // Fetch Wallet Details for Frontend
    let wallet = null;
    if (finalWalletId) {
      const walletQuery = `SELECT * FROM wallets WHERE id = $1`;
      const walletResult = await client.query(walletQuery, [finalWalletId]);
      wallet = walletResult.rows[0];
    }

    res.status(201).json({
      ...newService,
      wallet_id: finalWalletId, // Override for frontend
      department_charges: department_charges, // Override for frontend
      service_charges: service_charges, // Override for frontend
      requires_wallet: requires_wallet, // Override for frontend
      wallet_name: wallet?.name, balance: wallet?.balance, wallet_type: wallet?.wallet_type,
      is_shared: wallet?.is_shared, wallet_status: wallet?.status, assigned_staff_id: wallet?.assigned_staff_id,
      subcategories: [], // Brand new service has no subcategories yet
      required_documents: documents
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error creating service:', err);
    res.status(400).json({ error: err.message || 'Internal server error' });
  } finally {
    client.release();
  }
});

// PUT /api/servicemanagement/services/:id
router.put('/services/:id', authenticateToken, canEditServices, async (req, res) => {
  const { id } = req.params;
  const {
    name, description, wallet_id, website, status,
    department_charges, service_charges, requires_wallet,
    requires_workflow, requiredDocuments, has_expiry
  } = req.body;

  const client = await pool.connect();
  try {
    if (!name || !description || !website || !status || department_charges == null || service_charges == null) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    await client.query('BEGIN');

    const serviceCheck = await client.query('SELECT * FROM services WHERE id = $1', [id]);
    if (serviceCheck.rows.length === 0) throw new Error('Service not found');

    // the superadmin decides whether a service needs a wallet; a centre admin can't switch it off
    if (req.user.role !== 'superadmin' && serviceCheck.rows[0].requires_wallet && !requires_wallet) {
      throw new Error('This service requires a wallet (set by the superadmin). Choose one of your wallets.');
    }

    let finalWalletId = null;
    if (req.user.role === 'superadmin') {
      if (wallet_id) throw new Error('Superadmins cannot set wallet_id for services');
    } else if (requires_wallet && wallet_id) {
      const walletQuery = `SELECT id, centre_id FROM wallets WHERE id = $1`;
      const walletResult = await client.query(walletQuery, [wallet_id]);
      if (walletResult.rows.length === 0) throw new Error('Invalid wallet selected');
      if (walletResult.rows[0].centre_id !== req.user.centre_id) throw new Error('Wallet does not belong to your centre');
      finalWalletId = wallet_id;
    } else if (requires_wallet && !wallet_id) {
      throw new Error('Wallet ID is required when requires_wallet is true for admins');
    } else if (!requires_wallet && wallet_id) {
      throw new Error('Wallet ID should not be provided when requires_wallet is false');
    }

    let updatedService;

    // 🔥 1. Update Master Table (ONLY IF SUPERADMIN)
    if (req.user.role === 'superadmin') {
      const serviceQuery = `
        UPDATE services
        SET name = $1, description = $2, website = $3, status = $4, requires_workflow = $5, has_expiry = $6,
            department_charges = $7, service_charges = $8, requires_wallet = $9, wallet_id = $10,
            updated_at = NOW()
        WHERE id = $11
        RETURNING *
      `;
      const serviceValues = [
        name, description, website, status, requires_workflow !== false, has_expiry || false,
        department_charges, service_charges, requires_wallet || false, finalWalletId, id
      ];
      const serviceResult = await client.query(serviceQuery, serviceValues);
      updatedService = serviceResult.rows[0];
    } else {
      // Centre admins keep the shared details current too (a department website or the way a
      // service is done changes for every centre). Name, description and website are shared by
      // all centres; status, wallet requirement and charges stay with the superadmin / the centre.
      const serviceResult = await client.query(
        `UPDATE services SET name = $1, description = $2, website = $3, updated_at = NOW()
         WHERE id = $4 RETURNING *`,
        [String(name).trim(), String(description).trim(), String(website).trim(), id]
      );
      updatedService = serviceResult.rows[0];
    }

    // How long what the service issues stays valid: shared by every centre, set by an admin or the superadmin
    if (await saveExpiryRule(client, 'services', id, req.body.expiry_rule)) {
      await syncHasExpiry(client, id);
      Object.assign(updatedService, (await client.query('SELECT has_expiry, expiry_rule FROM services WHERE id = $1', [id])).rows[0]);
    }

    // 🔥 2. Upsert Configuration Table for this specific centre
    if (req.user.role !== 'superadmin') {
      const configQuery = `
        INSERT INTO service_configurations (centre_id, service_id, wallet_id, service_charge, department_charge, requires_wallet, is_enabled, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, true, NOW())
        ON CONFLICT (centre_id, service_id) 
        DO UPDATE SET 
            wallet_id = EXCLUDED.wallet_id,
            service_charge = EXCLUDED.service_charge,
            department_charge = EXCLUDED.department_charge,
            requires_wallet = EXCLUDED.requires_wallet,
            updated_at = NOW()
      `;
      await client.query(configQuery, [
        req.user.centre_id, id, finalWalletId, service_charges, department_charges, requires_wallet || false
      ]);

      // 🔥 3. CASCADE PATCH: Update inherited wallet for all subcategories
      await client.query(`
        UPDATE subcategory_configurations 
        SET wallet_id = $1, updated_at = NOW() 
        WHERE centre_id = $2 AND subcategory_id IN (SELECT id FROM subcategories WHERE service_id = $3)
      `, [finalWalletId, req.user.centre_id, id]);
    }

    // 4. Update Documents
    await client.query('DELETE FROM required_documents WHERE service_id = $1 AND sub_category_id IS NULL', [id]);
    let documents = [];
    if (requiredDocuments && Array.isArray(requiredDocuments) && requiredDocuments.length > 0) {
      documents = await saveRequiredDocuments(client, id, null, requiredDocuments);
    }

    // record what changed in the shared details, so other centres / the superadmin can see who changed it
    const before = serviceCheck.rows[0];
    const changed = ['name', 'description', 'website']
      .filter((k) => String(before[k] ?? '').trim() !== String(req.body[k] ?? '').trim())
      .map((k) => `${k}: "${String(before[k] ?? '').slice(0, 120)}" → "${String(req.body[k] ?? '').slice(0, 120)}"`);
    const auditDetails = `Updated service ${name} by ${req.user.role}` + (changed.length ? ` (shared: ${changed.join('; ')})` : '');
    await client.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())`,
      ['Service Updated', req.user.username, auditDetails, req.user.centre_id]
    );

    await client.query('COMMIT');

    let wallet = null;
    if (finalWalletId) {
      const walletQuery = `SELECT * FROM wallets WHERE id = $1`;
      const walletResult = await client.query(walletQuery, [finalWalletId]);
      wallet = walletResult.rows[0];
    }

    // Fetch existing subcategories to return to frontend
    const subcategoriesQuery = `
      SELECT *, (
        SELECT COALESCE(json_agg(rd), '[]'::json)
        FROM required_documents rd WHERE rd.sub_category_id = subcategories.id
      ) AS required_documents
      FROM subcategories WHERE service_id = $1
    `;
    const subcategoriesResult = await client.query(subcategoriesQuery, [id]);

    res.json({
      ...updatedService,
      wallet_id: finalWalletId,
      department_charges: department_charges,
      service_charges: service_charges,
      requires_wallet: requires_wallet,
      wallet_name: wallet?.name, balance: wallet?.balance, wallet_type: wallet?.wallet_type,
      is_shared: wallet?.is_shared, wallet_status: wallet?.status, assigned_staff_id: wallet?.assigned_staff_id,
      subcategories: subcategoriesResult.rows, required_documents: documents
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error updating service:', err);
    res.status(err.message === 'Service not found' ? 404 : 400).json({ error: err.message || 'Internal server error' });
  } finally {
    client.release();
  }
});

// DELETE /api/servicemanagement/services/:id
router.delete('/services/:id', authenticateToken, canDeleteServices, async (req, res) => {
  const { id } = req.params;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const serviceCheck = await client.query('SELECT * FROM services WHERE id = $1', [id]);
    if (serviceCheck.rows.length === 0) {
      throw new Error('Service not found');
    }

    await client.query('DELETE FROM required_documents WHERE service_id = $1', [id]);
    await client.query('DELETE FROM subcategories WHERE service_id = $1', [id]);
    await client.query('DELETE FROM services WHERE id = $1', [id]);

    const auditDetails = `Deleted service ID ${id} by ${req.user.role}`;
    await client.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      ['Service Deleted', req.user.username, auditDetails, req.user.centre_id]
    );

    await client.query('COMMIT');
    res.json({ message: 'Service deleted successfully' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error deleting service:', err);
    res.status(err.message === 'Service not found' ? 404 : 400).json({ error: err.message || 'Internal server error' });
  } finally {
    client.release();
  }
});

// POST /api/servicemanagement/services/:id/subcategories
router.post('/services/:id/subcategories', authenticateToken, canEditServices, async (req, res) => {
  const { id } = req.params;
  const { name, department_charges, service_charges, requires_wallet, requiredDocuments } = req.body;
  const client = await pool.connect();
  try {
    const website = typeWebsite(req.body.website);
    if (!name || department_charges == null || service_charges == null) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    await client.query('BEGIN');

    const serviceCheck = await client.query('SELECT requires_wallet FROM services WHERE id = $1', [id]);
    if (serviceCheck.rows.length === 0) throw new Error('Service not found');
    
    if (requires_wallet !== serviceCheck.rows[0].requires_wallet) {
      throw new Error('Subcategory requires_wallet must match the parent service');
    }

    // 🔥 1. Insert into Master Table
    const subcategoryQuery = `
      INSERT INTO subcategories (service_id, name, department_charges, service_charges, requires_wallet, website, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
      RETURNING *
    `;
    const subcategoryValues = [id, name, department_charges, service_charges, requires_wallet || false, website];
    const subcategoryResult = await client.query(subcategoryQuery, subcategoryValues);
    const newSubcategory = subcategoryResult.rows[0];
    if (await saveExpiryRule(client, 'subcategories', newSubcategory.id, req.body.expiry_rule)) {
      await syncHasExpiry(client, id);
      newSubcategory.expiry_rule = (await client.query('SELECT expiry_rule FROM subcategories WHERE id = $1', [newSubcategory.id])).rows[0].expiry_rule;
    }

    // 🔥 2 & 3. Fetch Parent's Config and Insert Sub Config ONLY if not Superadmin
    if (req.user.role !== 'superadmin') {
      const parentConfigRes = await client.query(`
        SELECT wallet_id FROM service_configurations WHERE service_id = $1 AND centre_id = $2
      `, [id, req.user.centre_id]);
      
      const inheritedWalletId = parentConfigRes.rows.length > 0 ? parentConfigRes.rows[0].wallet_id : null;

      const subConfigQuery = `
        INSERT INTO subcategory_configurations (centre_id, subcategory_id, wallet_id, service_charge, department_charge, requires_wallet, is_enabled, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, true, NOW(), NOW())
      `;
      await client.query(subConfigQuery, [
        req.user.centre_id, newSubcategory.id, inheritedWalletId, service_charges, department_charges, requires_wallet || false
      ]);
    }

    // 4. Insert Documents
    let documents = [];
    if (requiredDocuments && Array.isArray(requiredDocuments) && requiredDocuments.length > 0) {
      documents = await saveRequiredDocuments(client, id, newSubcategory.id, requiredDocuments);
    }

    const auditDetails = `Added subcategory ${name} to service ID ${id} by ${req.user.role}`;
    await client.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())`,
      ['Subcategory Created', req.user.username, auditDetails, req.user.centre_id]
    );

    await client.query('COMMIT');
    res.status(201).json({ ...newSubcategory, required_documents: documents });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error adding subcategory:', err);
    res.status(err.message === 'Service not found' ? 404 : 400).json({ error: err.message || 'Internal server error' });
  } finally {
    client.release();
  }
});

// DELETE /api/servicemanagement/services/:id/subcategories/:subId
router.delete('/services/:id/subcategories/:subId', authenticateToken, canDeleteServices, async (req, res) => {
  const { id, subId } = req.params;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const subcategoryCheck = await client.query('SELECT * FROM subcategories WHERE id = $1 AND service_id = $2', [subId, id]);
    if (subcategoryCheck.rows.length === 0) {
      throw new Error('Subcategory not found');
    }

    await client.query('DELETE FROM required_documents WHERE sub_category_id = $1', [subId]);
    await client.query('DELETE FROM subcategories WHERE id = $1 AND service_id = $2', [subId, id]);
    await syncHasExpiry(client, id);

    const auditDetails = `Deleted subcategory ID ${subId} from service ID ${id} by ${req.user.role}`;
    await client.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      ['Subcategory Deleted', req.user.username, auditDetails, req.user.centre_id]
    );

    await client.query('COMMIT');
    res.json({ message: 'Subcategory deleted successfully' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error deleting subcategory:', err);
    res.status(err.message === 'Subcategory not found' ? 404 : 400).json({ error: err.message || 'Internal server error' });
  } finally {
    client.release();
  }
});

// PUT /api/servicemanagement/services/:id/subcategories/:subId
router.put('/services/:id/subcategories/:subId', authenticateToken, canEditServices, async (req, res) => {
  const { id, subId } = req.params;
  const { name, department_charges, service_charges, requires_wallet, requiredDocuments } = req.body;
  
  const client = await pool.connect();
  try {
    if (!name || department_charges == null || service_charges == null) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    await client.query('BEGIN');

    const subCheck = await client.query('SELECT * FROM subcategories WHERE id = $1 AND service_id = $2', [subId, id]);
    if (subCheck.rows.length === 0) throw new Error('Subcategory not found');

    let updatedSubcategory;

    // 🔥 1. Update Master Table (ONLY IF SUPERADMIN)
    if (req.user.role === 'superadmin') {
      const updateQuery = `
        UPDATE subcategories 
        SET name = $1, department_charges = $2, service_charges = $3, requires_wallet = $4, updated_at = NOW()
        WHERE id = $5 AND service_id = $6
        RETURNING *
      `;
      const subResult = await client.query(updateQuery, [
        name, department_charges, service_charges, requires_wallet || false, subId, id
      ]);
      updatedSubcategory = subResult.rows[0];
    } else {
      const subResult = await client.query('SELECT * FROM subcategories WHERE id = $1 AND service_id = $2', [subId, id]);
      updatedSubcategory = subResult.rows[0];
    }
    if (req.body.website !== undefined) { // shared by every centre, like the expiry rule
      const website = typeWebsite(req.body.website);
      await client.query('UPDATE subcategories SET website = $1 WHERE id = $2 AND service_id = $3', [website, subId, id]);
      updatedSubcategory.website = website;
    }
    if (await saveExpiryRule(client, 'subcategories', subId, req.body.expiry_rule)) {
      await syncHasExpiry(client, id);
      updatedSubcategory.expiry_rule = (await client.query('SELECT expiry_rule FROM subcategories WHERE id = $1', [subId])).rows[0].expiry_rule;
    }

    // 🔥 2 & 3. Upsert Configuration Table (ONLY IF NOT SUPERADMIN)
    if (req.user.role !== 'superadmin') {
      const parentConfigRes = await client.query(`
        SELECT wallet_id FROM service_configurations WHERE service_id = $1 AND centre_id = $2
      `, [id, req.user.centre_id]);
      const inheritedWalletId = parentConfigRes.rows.length > 0 ? parentConfigRes.rows[0].wallet_id : null;

      const subConfigQuery = `
        INSERT INTO subcategory_configurations (centre_id, subcategory_id, wallet_id, service_charge, department_charge, requires_wallet, is_enabled, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, true, NOW())
        ON CONFLICT (centre_id, subcategory_id)
        DO UPDATE SET 
            wallet_id = EXCLUDED.wallet_id,
            service_charge = EXCLUDED.service_charge,
            department_charge = EXCLUDED.department_charge,
            requires_wallet = EXCLUDED.requires_wallet,
            updated_at = NOW()
      `;
      await client.query(subConfigQuery, [
        req.user.centre_id, subId, inheritedWalletId, service_charges, department_charges, requires_wallet || false
      ]);
    }

    // 4. Replace required documents
    await client.query('DELETE FROM required_documents WHERE sub_category_id = $1', [subId]);
    let documents = [];
    if (requiredDocuments && Array.isArray(requiredDocuments) && requiredDocuments.length > 0) {
      documents = await saveRequiredDocuments(client, id, subId, requiredDocuments);
    }

    const auditDetails = `Updated subcategory ${name} in service ID ${id} by ${req.user.role}`;
    await client.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())`,
      ['Subcategory Updated', req.user.username, auditDetails, req.user.centre_id]
    );

    await client.query('COMMIT');
    res.json({ ...updatedSubcategory, required_documents: documents });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error updating subcategory:', err);
    res.status(err.message === 'Subcategory not found' ? 404 : 400).json({ error: err.message || 'Internal server error' });
  } finally {
    client.release();
  }
});

// GET /api/servicemanagement/wallets
/* ================================
   Status lists (see utils/statusLists.js)
   PUT /services/:id/status-list                   { status_list: [...] | null }
   PUT /services/:id/subcategories/:subId/status-list  (null = same as the service)
   Shared by every centre, like expiry rules: admins and the superadmin edit them.
================================ */
async function saveStatusList(req, res, table, id, serviceId) {
  if (!['admin', 'superadmin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Only an admin can change the status list' });
  }
  let list;
  try {
    list = normalizeStatusList(req.body?.status_list);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const where = table === 'subcategories' ? 'id = $2 AND service_id = $3' : 'id = $2';
  const params = [list ? JSON.stringify(list) : null, id];
  if (table === 'subcategories') params.push(serviceId);
  const { rows } = await pool.query(
    `UPDATE ${table} SET status_list = $1 WHERE ${where} RETURNING id, name, status_list`,
    params
  );
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  await pool.query(
    `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())`,
    ['Status List Updated', req.user.username || String(req.user.id),
     `${table === 'services' ? 'Service' : 'Subcategory'} "${rows[0].name}": ${list ? list.map((s) => s.label).join(' → ') : 'default list'}`,
     req.user.centre_id || null]
  );
  res.json({ ...rows[0], effective: rows[0].status_list || (table === 'services' ? DEFAULT_STATUS_LIST : null) });
}

router.put('/services/:id/status-list', authenticateToken, async (req, res) => {
  try {
    await saveStatusList(req, res, 'services', parseInt(req.params.id, 10));
  } catch (err) {
    console.error('servicemanagement.js: save status list failed:', err);
    res.status(500).json({ error: err.message });
  }
});

router.put('/services/:id/subcategories/:subId/status-list', authenticateToken, async (req, res) => {
  try {
    await saveStatusList(req, res, 'subcategories', parseInt(req.params.subId, 10), parseInt(req.params.id, 10));
  } catch (err) {
    console.error('servicemanagement.js: save subcategory status list failed:', err);
    res.status(500).json({ error: err.message });
  }
});

/* ------------------------------------------------------------------
   Tracking fields (details a service needs to follow the application up)
   PUT /services/:id/tracking-fields                   { tracking_fields: [...] | null }
   PUT /services/:id/subcategories/:subId/tracking-fields
------------------------------------------------------------------- */
async function saveFieldList(req, res, table, id, serviceId) {
  if (!['admin', 'superadmin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Only an admin can change the tracking details' });
  }
  let list;
  try {
    list = normalizeFieldList(req.body?.tracking_fields);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  if (list && !list.length) list = null;
  const where = table === 'subcategories' ? 'id = $2 AND service_id = $3' : 'id = $2';
  const params = [list ? JSON.stringify(list) : null, id];
  if (table === 'subcategories') params.push(serviceId);
  const { rows } = await pool.query(
    `UPDATE ${table} SET tracking_fields = $1 WHERE ${where} RETURNING id, name, tracking_fields`,
    params
  );
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  await pool.query(
    `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())`,
    ['Tracking Fields Updated', req.user.username || String(req.user.id),
     `${table === 'services' ? 'Service' : 'Subcategory'} "${rows[0].name}": ${list ? list.map((f) => f.label + (f.required ? ` (required ${f.required === 'entry' ? 'at entry' : 'before tracking'})` : '')).join(', ') : 'none'}`,
     req.user.centre_id || null]
  );
  res.json(rows[0]);
}

router.put('/services/:id/tracking-fields', authenticateToken, async (req, res) => {
  try {
    await saveFieldList(req, res, 'services', parseInt(req.params.id, 10));
  } catch (err) {
    console.error('servicemanagement.js: save tracking fields failed:', err);
    res.status(500).json({ error: err.message });
  }
});

router.put('/services/:id/subcategories/:subId/tracking-fields', authenticateToken, async (req, res) => {
  try {
    await saveFieldList(req, res, 'subcategories', parseInt(req.params.subId, 10), parseInt(req.params.id, 10));
  } catch (err) {
    console.error('servicemanagement.js: save subcategory tracking fields failed:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/wallets', authenticateToken, async (req, res) => {
  const client = await pool.connect();
  try {
    let query = 'SELECT * FROM wallets';
    let values = [];
    if (req.user.role !== 'superadmin') {
      query += ' WHERE centre_id = $1';
      values = [req.user.centre_id];
    }
    const result = await client.query(query, values);
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching wallets:', err);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }
});

// GET /api/servicemanagement/categories
router.get('/categories', authenticateToken, async (req, res) => {
  const client = await pool.connect();
  try {
    // 🔥 Handle Superadmin impersonating a centre, fallback to user's centre
    const targetCentreId = req.query.centre_id ? parseInt(req.query.centre_id) : parseInt(req.user.centre_id);

    // A superadmin has no centre: without ?centre_id, list the whole catalogue
    // (used by the all-centres Service Logs filter) instead of failing on NaN.
    if (!Number.isInteger(targetCentreId)) {
      const { rows } = await client.query(`
        SELECT s.id, s.name, s.description, s.website, s.status,
               s.wallet_id, s.requires_wallet, s.requires_workflow, s.has_expiry, s.expiry_rule, s.status_list, s.tracking_fields, s.portal, s.service_kind, s.bill_settings,
               COALESCE(s.department_charges, 0) AS department_charges,
               COALESCE(s.service_charges, 0) AS service_charges,
               (SELECT COALESCE(json_agg(json_build_object(
                         'id', sub.id, 'name', sub.name, 'service_id', sub.service_id, 'expiry_rule', sub.expiry_rule, 'status_list', sub.status_list, 'tracking_fields', sub.tracking_fields, 'website', sub.website, 'bill_settings', sub.bill_settings,
                         'department_charges', COALESCE(sub.department_charges, 0),
                         'service_charges', COALESCE(sub.service_charges, 0)) ORDER BY sub.name), '[]'::json)
                  FROM subcategories sub WHERE sub.service_id = s.id) AS subcategories
          FROM services s
         WHERE s.status = 'active'
         ORDER BY s.name ASC`);
      return res.json(rows.map((c) => ({
        ...c,
        department_charges: parseFloat(c.department_charges),
        service_charges: parseFloat(c.service_charges),
        required_documents: [],
        subcategories: (c.subcategories || []).map((sub) => ({
          ...sub,
          wallet_id: null,
          requires_wallet: false,
          department_charges: parseFloat(sub.department_charges),
          service_charges: parseFloat(sub.service_charges),
          required_documents: [],
        })),
      })));
    }

    const query = `
      SELECT 
        s.id, s.name, s.description, s.website, s.status,
        s.requires_workflow, s.has_expiry, s.expiry_rule, s.status_list, s.tracking_fields, s.portal, s.service_kind, s.bill_settings,
        sc.wallet_id, 
        COALESCE(sc.department_charge, 0) AS department_charges,
        COALESCE(sc.service_charge, 0) AS service_charges,
        COALESCE(sc.requires_wallet, s.requires_wallet) AS requires_wallet,
        
        (SELECT COALESCE(json_agg(rd), '[]'::json)
         FROM required_documents rd
         WHERE rd.service_id = s.id AND rd.sub_category_id IS NULL) AS required_documents,
         
        (SELECT COALESCE(json_agg(sub), '[]'::json)
         FROM (
            SELECT 
              sub.id, sub.name, sub.service_id, sub.expiry_rule, sub.status_list, sub.tracking_fields, sub.website, sub.bill_settings,
              subconf.wallet_id,
              COALESCE(subconf.department_charge, 0) AS department_charges,
              COALESCE(subconf.service_charge, 0) AS service_charges,
              COALESCE(subconf.requires_wallet, false) AS requires_wallet,
              (SELECT COALESCE(json_agg(rd2), '[]'::json)
               FROM required_documents rd2
               WHERE rd2.sub_category_id = sub.id) AS required_documents
            FROM subcategories sub
            JOIN subcategory_configurations subconf ON sub.id = subconf.subcategory_id
            WHERE sub.service_id = s.id 
              AND subconf.centre_id = $1 
              AND subconf.is_enabled = true
         ) sub) AS subcategories
         
      FROM services s
      JOIN service_configurations sc ON s.id = sc.service_id
      WHERE s.status = 'active' 
        AND sc.centre_id = $1 
        AND sc.is_enabled = true
      ORDER BY s.name ASC
    `;

    const result = await client.query(query, [targetCentreId]);
    
    const categories = result.rows.map(category => ({
      id: category.id,
      name: category.name,
      description: category.description,
      wallet_id: category.wallet_id,
      website: category.website,
      status: category.status,
      department_charges: parseFloat(category.department_charges),
      service_charges: parseFloat(category.service_charges),
      requires_wallet: category.requires_wallet,
      requires_workflow: category.requires_workflow,
      has_expiry: category.has_expiry,
      expiry_rule: category.expiry_rule,
      status_list: category.status_list,
      tracking_fields: category.tracking_fields,
      portal: category.portal || null,
      service_kind: category.service_kind,
      bill_settings: category.bill_settings,
      required_documents: category.required_documents || [],
      subcategories: (category.subcategories || []).map(sub => ({
        id: sub.id,
        name: sub.name,
        service_id: sub.service_id,
        wallet_id: sub.wallet_id, // 🔥 Explicitly passing the subcategory's wallet
        department_charges: parseFloat(sub.department_charges),
        service_charges: parseFloat(sub.service_charges),
        requires_wallet: sub.requires_wallet,
        expiry_rule: sub.expiry_rule,
        status_list: sub.status_list,
        tracking_fields: sub.tracking_fields,
        website: sub.website,
        bill_settings: sub.bill_settings,
        required_documents: sub.required_documents || []
      }))
    }));

    res.json(categories);
  } catch (err) {
    console.error('servicemanagement.js: Error fetching categories:', err);
    res.status(500).json({ error: 'Failed to fetch categories: ' + err.message });
  } finally {
    client.release();
  }
});

/* GET /api/servicemanagement/supervisor/day?date=YYYY-MM-DD   (supervisor, admin; superadmin with ?centre_id)
   One day's service entries for the whole centre (today by default) for the
   supervisor's "Today's entries" page: each entry with what has been paid,
   the charges set for that service at this centre, and a check:
     check = 'swapped'    service charge and department fee look swapped
                          (entered SC = usual dept AND entered dept = usual SC)
             'sc_low'     service charge is below the usual one (more is fine:
                          a printout with more pages costs more)
             null         fine, or the service has no set charge (bills, transfers…)
   plus a per-staff collection summary and day totals. */
router.get('/supervisor/day', authenticateToken, async (req, res) => {
  const role = req.user.role;
  if (!['supervisor', 'admin', 'superadmin'].includes(role)) {
    return res.status(403).json({ error: 'Access denied' });
  }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : todayIST();
  const centreId = role === 'superadmin' ? Number(req.query.centre_id || req.user.centre_id) : Number(req.user.centre_id);
  if (!centreId) return res.status(400).json({ error: 'centre_id is required' });

  const client = await pool.connect();
  try {
    // Charge tables are optional on older databases: use the ones that exist
    const reg = await client.query(
      `SELECT to_regclass('public.subcategory_configurations') AS sub, to_regclass('public.service_configurations') AS svc`
    );
    const hasSub = !!reg.rows[0].sub;
    const hasSvc = !!reg.rows[0].svc;
    const confSc = ['scc.service_charge', 'sub.service_charges', hasSvc ? 'vc.service_charge' : null].filter(Boolean);
    const confDept = ['scc.department_charge', 'sub.department_charges', hasSvc ? 'vc.department_charge' : null].filter(Boolean);
    if (!hasSub) { confSc.shift(); confDept.shift(); }

    const { rows } = await client.query(
      `SELECT se.id, se.created_at, se.customer_name, se.phone, se.token_id, se.expiry_date,
              se.service_charges, se.department_charges, se.total_charges, se.status, se.is_edited,
              (to_jsonb(se) ->> 'service_wallet_id')::int AS service_wallet_id, se.category_id, se.subcategory_id,
              se.staff_id, st.name AS staff_name,
              s.name AS service_name, sub.name AS subcategory_name,
              COALESCE(${confSc.join(', ')}) AS conf_sc,
              COALESCE(${confDept.join(', ')}) AS conf_dept,
              (SELECT wt.id FROM wallet_transactions wt
                WHERE wt.reference_id = se.id AND wt.category = 'Department Payment'
                  AND COALESCE(wt.is_reversal, FALSE) = FALSE
                ORDER BY wt.id DESC LIMIT 1) AS dept_tx_id,
              COALESCE((
                SELECT SUM(p.amount) FROM payments p
                WHERE p.service_entry_id = se.id AND p.status = 'received'
                  AND COALESCE(p.is_reversal, FALSE) = FALSE
                  AND NOT EXISTS (SELECT 1 FROM wallet_transactions wt
                                  WHERE wt.reference_payment_id = p.id AND COALESCE(wt.is_reversal, FALSE) = TRUE)
              ), 0) AS received
       FROM service_entries se
       JOIN staff st ON st.id = se.staff_id
       LEFT JOIN services s ON s.id = se.category_id::integer
       LEFT JOIN subcategories sub ON sub.id = se.subcategory_id::integer
       ${hasSub ? 'LEFT JOIN subcategory_configurations scc ON scc.subcategory_id = se.subcategory_id::integer AND scc.centre_id = st.centre_id' : ''}
       ${hasSvc ? 'LEFT JOIN service_configurations vc ON vc.service_id = se.category_id::integer AND vc.centre_id = st.centre_id' : ''}
       WHERE st.centre_id = $1 AND se.created_at::date = $2::date
       ORDER BY se.created_at DESC`,
      [centreId, date]
    );

    const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
    const ids = rows.map((e) => e.id);

    // live payments of each entry, with the wallet transaction a correction works on
    const payRes = ids.length ? await client.query(
      `SELECT p.id, p.service_entry_id, p.wallet_id, w.name AS wallet_name, p.amount, p.created_at,
              (SELECT wt.id FROM wallet_transactions wt
                WHERE wt.reference_payment_id = p.id AND COALESCE(wt.is_reversal, FALSE) = FALSE
                ORDER BY wt.id DESC LIMIT 1) AS tx_id,
              (SELECT wt.description FROM wallet_transactions wt
                WHERE wt.reference_payment_id = p.id AND wt.description LIKE 'Corrected:%'
                ORDER BY wt.id DESC LIMIT 1) AS correction_desc,
              col.name AS collected_by_name
       FROM payments p
       LEFT JOIN wallets w ON w.id = p.wallet_id
       LEFT JOIN staff col ON col.id = (to_jsonb(p) ->> 'collected_by')::int
       WHERE p.service_entry_id = ANY($1::int[]) AND p.status = 'received'
         AND COALESCE(p.is_reversal, FALSE) = FALSE
         AND NOT EXISTS (SELECT 1 FROM wallet_transactions wt
                         WHERE wt.reference_payment_id = p.id AND COALESCE(wt.is_reversal, FALSE) = TRUE)
       ORDER BY p.id`,
      [ids]
    ) : { rows: [] };
    const paymentsOf = new Map();
    for (const p of payRes.rows) {
      const list = paymentsOf.get(p.service_entry_id) || [];
      list.push({ id: p.id, walletId: p.wallet_id, walletName: p.wallet_name, amount: r2(p.amount), createdAt: p.created_at, txId: p.tx_id || null });
      paymentsOf.set(p.service_entry_id, list);
    }

    // history lines per entry: { at, by, text, reason }
    const historyOf = new Map();
    const addHistory = (id, item) => {
      const list = historyOf.get(id) || [];
      list.push(item);
      historyOf.set(id, list);
    };
    for (const e of rows) addHistory(e.id, { at: e.created_at, by: e.staff_name, text: 'Entry made', first: true });
    const inr = (n) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
    for (const p of payRes.rows) {
      if (p.correction_desc) {
        // "Corrected: <reason> (Was: ₹5.00 from Counter Cash)"
        const m = /^Corrected: (.*) \(Was: ₹([\d.]+) from (.*)\)$/.exec(p.correction_desc) || [];
        const moved = m[3] && p.wallet_name && m[3] !== p.wallet_name;
        const sameAmount = m[2] !== undefined && Number(m[2]) === Number(p.amount);
        let text = m[2] === undefined ? `Payment corrected to ${inr(p.amount)}`
          : sameAmount && moved ? `Payment ${inr(p.amount)} moved`
          : `Payment ${inr(m[2])} → ${inr(p.amount)}`;
        if (moved) text += sameAmount ? ` from ${m[3]} to ${p.wallet_name}` : ` (${m[3]} → ${p.wallet_name})`;
        addHistory(p.service_entry_id, { at: p.created_at, by: null, text, reason: m[1] || null, payCorrection: true });
        continue;
      }
      addHistory(p.service_entry_id, {
        at: p.created_at,
        by: p.collected_by_name || null,
        text: `${inr(p.amount)} received in ${p.wallet_name || 'a wallet'}`,
      });
    }

    // edit history: entry saved again (audit log) or money corrected (reversal transactions)
    const editedOf = new Map();
    const note = (id, at, by) => {
      const cur = editedOf.get(id);
      if (!cur || new Date(at) > new Date(cur.at)) editedOf.set(id, { at, by: by || (cur && cur.by) || null });
    };
    if (ids.length) {
      const auditRes = await client.query(
        `SELECT a.action, a.details, a.performed_by, a.created_at, st.name AS performer_name,
                COALESCE(substring(a.details from '^Updated service entry ID ([0-9]+)'),
                         substring(a.details from ' [|] Entry #([0-9]+)$'))::int AS entry_id
         FROM audit_logs a
         LEFT JOIN staff st ON st.username = a.performed_by
         WHERE a.action IN ('Service Entry Updated', 'Transaction Corrected') AND a.created_at >= $2::date
           AND COALESCE(substring(a.details from '^Updated service entry ID ([0-9]+)'),
                        substring(a.details from ' [|] Entry #([0-9]+)$'))::int = ANY($1::int[])
         ORDER BY a.created_at`,
        [ids, date]
      );
      const walletIds = new Set();
      for (const a of auditRes.rows) {
        const m = /\| Wallet: (\d+) → (\d+)/.exec(a.details || '');
        if (m) { walletIds.add(Number(m[1])); walletIds.add(Number(m[2])); }
      }
      const walletNames = new Map();
      if (walletIds.size) {
        const wn = await client.query('SELECT id, name FROM wallets WHERE id = ANY($1::int[])', [[...walletIds]]);
        for (const w of wn.rows) walletNames.set(Number(w.id), w.name);
      }
      const label = { 'Department Payment': 'Department fee', 'Service Payment': 'Payment', 'Service Charge': 'Service charge' };
      for (const a of auditRes.rows) {
        const by = a.performer_name || a.performed_by;
        note(a.entry_id, a.created_at, by);
        const details = String(a.details || '');
        const reason = (/\| Reason: (.*?)(?: \| Entry #\d+)?$/.exec(details) || [])[1] || null;
        let text;
        if (a.action === 'Service Entry Updated') {
          const what = (/^Updated service entry ID \d+: (.*?)(?: \| Reason: .*)?$/.exec(details) || [])[1];
          text = what || 'Entry details saved';
        } else {
          const m = /\(([^)]+)\): ₹([\d.]+) → ₹([\d.]+) \| Wallet: (\d+) → (\d+)/.exec(details);
          if (!m) continue;
          if (m[1] === 'Service Payment') {
            // the line is already there from the payment itself: add who did it
            const line = (historyOf.get(a.entry_id) || []).find((h) => h.payCorrection && !h.by && Math.abs(new Date(h.at) - new Date(a.created_at)) < 60000);
            if (line) { line.by = by; continue; }
          }
          const fmt = (n) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
          const wFrom = walletNames.get(Number(m[4])) || 'wallet', wTo = walletNames.get(Number(m[5])) || 'wallet';
          text = Number(m[2]) === Number(m[3]) && m[4] !== m[5]
            ? `${label[m[1]] || m[1]} ${fmt(m[3])} moved from ${wFrom} to ${wTo}`
            : `${label[m[1]] || m[1]} ${fmt(m[2])} → ${fmt(m[3])}${m[4] !== m[5] ? ` (${wFrom} → ${wTo})` : ''}`;
        }
        addHistory(a.entry_id, { at: a.created_at, by, text, reason });
      }
      const revRes = await client.query(
        `SELECT reference_id, MAX(created_at) AS at FROM wallet_transactions
         WHERE reference_id = ANY($1::int[]) AND COALESCE(is_reversal, FALSE) = TRUE
           AND description LIKE 'Correction reversal%'
         GROUP BY reference_id`,
        [ids]
      );
      for (const r of revRes.rows) note(Number(r.reference_id), r.at, null);
    }

    const entries = rows.map((e) => {
      const sc = r2(e.service_charges), dept = r2(e.department_charges);
      const csc = r2(e.conf_sc), cdept = r2(e.conf_dept);
      const total = r2(e.total_charges), received = r2(e.received);
      let check = null;
      if (csc > 0 && cdept > 0 && csc !== cdept && sc === cdept && dept === csc) check = 'swapped';
      else if (csc > 0 && sc < csc) check = 'sc_low';
      return {
        id: e.id,
        createdAt: e.created_at,
        customerName: e.customer_name,
        phone: e.phone,
        tokenId: e.token_id,
        expiryDate: e.expiry_date,
        staffId: e.staff_id,
        staffName: e.staff_name,
        serviceName: e.service_name,
        subcategoryName: e.subcategory_name,
        categoryId: e.category_id,
        subcategoryId: e.subcategory_id,
        serviceWalletId: e.service_wallet_id,
        status: e.status,
        isEdited: e.is_edited,
        edited: !!e.is_edited || editedOf.has(e.id),
        editedAt: editedOf.get(e.id)?.at || null,
        editedBy: editedOf.get(e.id)?.by || null,
        payments: paymentsOf.get(e.id) || [],
        history: (historyOf.get(e.id) || [])
          // newest first; "Entry made" always last (its payment is saved in the same moment)
          .sort((x, y) => (new Date(y.at) - (y.first ? 1e7 : 0)) - (new Date(x.at) - (x.first ? 1e7 : 0)))
          .map(({ payCorrection, first, ...h }) => h), // eslint-disable-line no-unused-vars
        serviceCharge: sc,
        departmentCharge: dept,
        totalCharge: total,
        received,
        pending: Math.max(r2(total - received), 0),
        usualServiceCharge: csc || null,
        usualDepartmentCharge: cdept || null,
        deptTxId: e.dept_tx_id || null, // the live department debit (corrected when the department fee changes)
        check,
      };
    });

    const byStaff = new Map();
    for (const e of entries) {
      const s = byStaff.get(e.staffId) || { staffId: e.staffId, staffName: e.staffName, entries: 0, serviceCharge: 0, departmentCharge: 0, total: 0, collected: 0, pending: 0, checks: 0, swapped: 0 };
      s.entries += 1;
      s.serviceCharge = r2(s.serviceCharge + e.serviceCharge);
      s.departmentCharge = r2(s.departmentCharge + e.departmentCharge);
      s.total = r2(s.total + e.totalCharge);
      s.collected = r2(s.collected + Math.min(e.received, e.totalCharge));
      s.pending = r2(s.pending + e.pending);
      if (e.check) s.checks += 1;
      if (e.check === 'swapped') s.swapped += 1;
      byStaff.set(e.staffId, s);
    }
    const staff = [...byStaff.values()].sort((a, b) => b.total - a.total);
    const totals = staff.reduce((t, s) => ({
      entries: t.entries + s.entries,
      serviceCharge: r2(t.serviceCharge + s.serviceCharge),
      departmentCharge: r2(t.departmentCharge + s.departmentCharge),
      total: r2(t.total + s.total),
      collected: r2(t.collected + s.collected),
      pending: r2(t.pending + s.pending),
      checks: t.checks + s.checks,
    }), { entries: 0, serviceCharge: 0, departmentCharge: 0, total: 0, collected: 0, pending: 0, checks: 0 });

    // the check is "off" only when none of the day's entries has a usual charge to compare with
    const chargeCheck = entries.length === 0 || entries.some((e) => e.usualServiceCharge !== null);
    res.json({ date, centreId, totals, staff, entries, chargeCheck });
  } catch (err) {
    console.error('Supervisor day error:', err);
    res.status(500).json({ error: 'Failed to load the day\'s entries' });
  } finally {
    client.release();
  }
});

// GET /api/servicemanagement/entries
router.get('/entries', authenticateToken, async (req, res) => {
  const { today, staff_id, limit, startDate, endDate } = req.query; 
  const client = await pool.connect();

  try {
    let query = `
      SELECT se.*, se.is_edited, se.customer_service_id, se.work_source,
             sc.name AS subcategory_name,
             se.service_wallet_id AS service_wallet_id,
             w.name AS service_wallet_name, -- 🔥 NEW: Select the wallet name
             s.name AS service_name,
             st.name AS staff_name,
             tr.id AS tracking_id,
             tk.type AS token_type,
             (SELECT COUNT(*) FROM notes n WHERE n.related_service_entry_id = se.id) AS notes_count
      FROM service_entries se
      JOIN subcategories sc ON se.subcategory_id::integer = sc.id
      JOIN services s ON se.category_id::integer = s.id
      JOIN staff st ON se.staff_id = st.id
      LEFT JOIN wallets w ON se.service_wallet_id = w.id -- 🔥 NEW: Join the wallets table
      LEFT JOIN service_tracking tr ON tr.service_entry_id = se.id
      LEFT JOIN tokens tk ON tk.token_id = se.token_id -- token type (normal / campaign) for the All Entries page
    `;

    let values = [];
    let conditions = [];

    // Prioritize the 'today' flag, otherwise use date ranges if provided
    if (today === 'true') {
      conditions.push(`se.created_at::date = CURRENT_DATE`);
    } else {
      if (startDate) {
        conditions.push(`se.created_at >= $${values.length + 1}`);
        values.push(`${startDate} 00:00:00`);
      }
      if (endDate) {
        conditions.push(`se.created_at <= $${values.length + 1}`);
        values.push(`${endDate} 23:59:59`);
      }
    }

    // 1. Staff can ONLY ever see their own entries (highest security)
    if (isStaffLike(req.user.role)) {
      conditions.push(`se.staff_id = $${values.length + 1}`);
      values.push(parseInt(req.user.id));
    } 
    // 2. Admins/Superadmins explicitly requesting a specific staff dashboard
    else if (staff_id) {
      conditions.push(`se.staff_id = $${values.length + 1}`);
      values.push(parseInt(staff_id));
      
      // Ensure admins still can't snoop on other centres
      if (req.user.role === 'admin') {
        conditions.push(`st.centre_id = $${values.length + 1}`);
        values.push(parseInt(req.user.centre_id));
      }
    } 
    // 3. Fallback: Admin requesting all centre entries
    else if (req.user.role === 'admin') {
      conditions.push(`st.centre_id = $${values.length + 1}`);
      values.push(parseInt(req.user.centre_id));
    }

    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(' AND ')}`;
    }

    query += ` ORDER BY se.created_at DESC`;

    // Apply the limit if requested by the dashboard
    if (limit) {
      query += ` LIMIT $${values.length + 1}`;
      values.push(parseInt(limit));
    }

    const entriesResult = await client.query(query, values);
    const entries = [];

    // PERFORMANCE: fetch payments and charge transactions for ALL entries in 3 queries,
    // instead of 3 queries per entry (300 round trips for 100 entries).
    const entryIds = entriesResult.rows.map(r => Number(r.id));
    const paymentsByEntry = new Map();
    const deptTxByEntry = new Map();
    const serviceTxByEntry = new Map();

    if (entryIds.length > 0) {
      // ALL UNIQUE PAYMENTS (latest of each correction group, reversals excluded)
      const paymentsAll = await client.query(`
        SELECT DISTINCT ON (p.service_entry_id, COALESCE(p.correction_group_id::text, p.id::text))
          p.service_entry_id,
          p.id,
          p.wallet_id,
          p.amount,
          p.status,
          p.correction_group_id,
          p.created_at,
          w.name AS wallet_name,
          w.wallet_type,

          (
            SELECT wt.id
            FROM wallet_transactions wt
            WHERE wt.reference_payment_id = p.id
              AND wt.category = 'Service Payment'
              AND wt.type = 'credit'
              AND (wt.is_reversal IS NULL OR wt.is_reversal = FALSE)
            ORDER BY wt.created_at DESC
            LIMIT 1
          ) AS transaction_id

        FROM payments p
        JOIN wallets w ON p.wallet_id = w.id

        WHERE p.service_entry_id = ANY($1::int[])
          AND COALESCE(p.is_reversal, FALSE) = FALSE
          AND NOT EXISTS (
            SELECT 1 FROM wallet_transactions wt 
            WHERE wt.reference_payment_id = p.id AND COALESCE(wt.is_reversal, FALSE) = TRUE
          )

        ORDER BY p.service_entry_id, COALESCE(p.correction_group_id::text, p.id::text), p.created_at DESC
      `, [entryIds]);

      for (const row of paymentsAll.rows) {
        const key = Number(row.service_entry_id);
        if (!paymentsByEntry.has(key)) paymentsByEntry.set(key, []);
        paymentsByEntry.get(key).push(row);
      }

      // Department / Service charge: latest transaction of each correction group, first group wins
      const loadChargeTx = async (category, target) => {
        const res = await client.query(`
          SELECT DISTINCT ON (wt.reference_id, wt.correction_group_id)
            wt.reference_id,
            wt.id, wt.amount, wt.wallet_id,
            w.name AS wallet_name,
            wt.correction_group_id
          FROM wallet_transactions wt
          JOIN wallets w ON wt.wallet_id = w.id
          WHERE wt.reference_id = ANY($1::int[])
            AND wt.category = $2
            AND (wt.is_reversal IS NULL OR wt.is_reversal = FALSE)
          ORDER BY wt.reference_id, wt.correction_group_id, wt.created_at DESC
        `, [entryIds, category]);
        for (const row of res.rows) {
          const key = Number(row.reference_id);
          if (!target.has(key)) target.set(key, row);
        }
      };
      await loadChargeTx('Department Payment', deptTxByEntry);
      await loadChargeTx('Service Charge', serviceTxByEntry);
    }

    for (const entry of entriesResult.rows) {
      const entryKey = Number(entry.id);
      const deptTx = deptTxByEntry.get(entryKey);
      const serviceChargeTx = serviceTxByEntry.get(entryKey);

      const latestPayments = paymentsByEntry.get(entryKey) || [];

      const paidAmount = latestPayments
        .filter(p => p.status === 'received')
        .reduce((sum, p) => sum + parseFloat(p.amount), 0);

      const pendingAmount = latestPayments
        .filter(p => p.status === 'pending')
        .reduce((sum, p) => sum + parseFloat(p.amount), 0);

      entries.push({
        id: entry.id,
        tokenId: entry.token_id,
        tokenType: entry.token_type || null,
        customerName: entry.customer_name,
        phone: entry.phone,
        category: entry.category_id,
        subcategory: entry.subcategory_id,
        subcategoryName: entry.subcategory_name,

        is_edited: Boolean(entry.is_edited),

        serviceCharge: parseFloat(entry.service_charges),
        departmentCharge: parseFloat(entry.department_charges),
        totalCharge: parseFloat(entry.total_charges),

        serviceWalletId: entry.service_wallet_id,
        serviceWalletName: entry.service_wallet_name,
        staffId: parseInt(entry.staff_id),
        staffName: entry.staff_name,

        created_at: entry.created_at
          ? entry.created_at.toISOString()
          : null,

        paidAmount,
        pendingAmount,
        balanceAmount: parseFloat(entry.total_charges) - paidAmount,

        expiryDate: entry.expiry_date
          ? istParts(entry.expiry_date).ymd
          : null,

        status: entry.status,
        tracking_id: entry.tracking_id,

        notes_count: parseInt(entry.notes_count) || 0,

        // 🔥 ALL PAYMENTS SENT TO FRONTEND NOW
        payments: latestPayments.map(p => ({
          id: p.id,
          transaction_id: p.transaction_id,
          wallet: p.wallet_id,
          walletName: p.wallet_name,
          method: p.wallet_type === 'cash' ? 'cash' : 'wallet',
          amount: parseFloat(p.amount),
          status: p.status,
          correction_group_id: p.correction_group_id,
        })),

        departmentChargeTransaction: deptTx ? {
          id: deptTx.id,
          amount: parseFloat(deptTx.amount),
          wallet_id: deptTx.wallet_id,
          wallet_name: deptTx.wallet_name,
          correction_group_id: deptTx.correction_group_id,
        } : null,

        serviceChargeTransaction: serviceChargeTx ? {
          id: serviceChargeTx.id,
          amount: parseFloat(serviceChargeTx.amount),
          wallet_id: serviceChargeTx.wallet_id,
          wallet_name: serviceChargeTx.wallet_name,
          correction_group_id: serviceChargeTx.correction_group_id,
        } : null,

        workSource: entry.work_source,
        customerServiceId: entry.customer_service_id,
        notes_count: parseInt(entry.notes_count) || 0,
      });
    }

    res.json(entries);

  } catch (err) {
    console.error('❌ servicemanagement.js: Error fetching service entries:', err);
    res.status(500).json({
      error: 'Failed to fetch service entries: ' + err.message
    });
  } finally {
    client.release();
  }
});

// GET /api/servicemanagement/entry/:tokenId
router.get('/entry/:tokenId', authenticateToken, async (req, res) => {
  const { tokenId } = req.params;
  const client = await pool.connect();
  try {
    const result = await client.query(`
      SELECT se.*, sc.name AS subcategory_name, 
             se.service_wallet_id AS service_wallet_id, 
             w.name AS service_wallet_name, -- 🔥 NEW
             s.name AS service_name,
             (SELECT COUNT(*) FROM notes n WHERE n.related_service_entry_id = se.id) AS notes_count
      FROM service_entries se
      JOIN subcategories sc ON se.subcategory_id::integer = sc.id
      JOIN services s ON se.category_id::integer = s.id
      LEFT JOIN wallets w ON se.service_wallet_id = w.id -- 🔥 NEW
      WHERE se.token_id = $1
    `, [tokenId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Service entry not found' });
    }

    const entry = result.rows[0];
    
    // 🔥 ✅ ALL UNIQUE PAYMENTS (FIXED UUID CASTING)
    const paymentsResult = await client.query(`
      SELECT DISTINCT ON (COALESCE(p.correction_group_id::text, p.id::text))
        p.id, 
        p.wallet_id, 
        p.amount, 
        p.status, 
        w.name AS wallet_name, 
        w.wallet_type, 
        p.correction_group_id,
        (
          SELECT wt.id
          FROM wallet_transactions wt
          WHERE wt.reference_payment_id = p.id
            AND wt.category = 'Service Payment'
            AND wt.type = 'credit'
            AND (wt.is_reversal IS NULL OR wt.is_reversal = FALSE)
          ORDER BY wt.created_at DESC
          LIMIT 1
        ) AS transaction_id
      FROM payments p
      JOIN wallets w ON p.wallet_id = w.id
      WHERE p.service_entry_id = $1 
        AND COALESCE(p.is_reversal, FALSE) = FALSE
        AND NOT EXISTS (
          SELECT 1 FROM wallet_transactions wt 
          WHERE wt.reference_payment_id = p.id AND COALESCE(wt.is_reversal, FALSE) = TRUE
        )
      ORDER BY COALESCE(p.correction_group_id::text, p.id::text), p.created_at DESC
    `, [entry.id]);

    const formattedEntry = {
      id: entry.id,
      tokenId: entry.token_id,
      customerName: entry.customer_name,
      phone: entry.phone,
      category: entry.category_id,
      subcategory: entry.subcategory_id,
      subcategoryName: entry.subcategory_name,
      serviceCharge: parseFloat(entry.service_charges),
      departmentCharge: parseFloat(entry.department_charges),
      totalCharge: parseFloat(entry.total_charges),
      serviceWalletId: entry.service_wallet_id,
      serviceWalletName: entry.service_wallet_name,
      staffId: parseInt(entry.staff_id),
      created_at: entry.created_at ? entry.created_at.toISOString() : null,
      paidAmount: paymentsResult.rows.filter(p => p.status === 'received').reduce((sum, p) => sum + parseFloat(p.amount), 0),
      pendingAmount: paymentsResult.rows.filter(p => p.status === 'pending').reduce((sum, p) => sum + parseFloat(p.amount), 0),
      balanceAmount: parseFloat(entry.total_charges) - paymentsResult.rows.filter(p => p.status === 'received').reduce((sum, p) => sum + parseFloat(p.amount), 0),
      expiryDate: entry.expiry_date ? istParts(entry.expiry_date).ymd : null,
      status: entry.status,
      notes_count: parseInt(entry.notes_count) || 0,
      
      // 🔥 UPDATED PAYMENTS MAPPING
      payments: paymentsResult.rows.map(p => ({
        id: p.id,
        transaction_id: p.transaction_id,
        wallet: p.wallet_id,
        walletName: p.wallet_name,
        method: p.wallet_type === 'cash' ? 'cash' : 'wallet',
        amount: parseFloat(p.amount),
        status: p.status,
        correction_group_id: p.correction_group_id,
      })),
    };

    res.json(formattedEntry);
  } catch (err) {
    console.error('servicemanagement.js: Error fetching service entry:', err);
    res.status(500).json({ error: 'Failed to fetch service entry: ' + err.message });
  } finally {
    client.release();
  }
});

// ==========================================
// TEAM RESOLUTION HELPER
// ==========================================

const resolveFinancialTeam = async ({
  client,
  staffId,
  role,
  selectedTeamId
}) => {

  // Admin/Superadmin manually selected
  if (
    selectedTeamId &&
    ['admin', 'superadmin'].includes(role)
  ) {
    return selectedTeamId;
  }

  // Staff automatic primary team
  const result = await client.query(`
    SELECT team_id
    FROM team_members
    WHERE staff_id = $1
      AND is_primary = true
    LIMIT 1
  `, [staffId]);

  return result.rows[0]?.team_id || null;
};

// POST /api/servicemanagement/entry
router.post('/entry', authenticateToken, async (req, res) => {
  const {
    tokenId,
    customerName,
    phone,
    categoryId,
    subcategoryId,
    serviceCharge,
    departmentCharge,
    totalCharge,
    status,
    expiryDate,
    serviceWalletId,
    payments,
    staffId,
    customerServiceId,
    team_id,
    trackingValues,
    applicationNumber,
    bill // which saved bill this pays, for a service that is a bill (utils/bills.js)
  } = req.body;

  const isQuickEntry = customerName == null && phone == null && tokenId == null;
  const isOnlineBooking = !!customerServiceId;
  const workSource = isOnlineBooking ? 'online' : 'offline';

  const client = await pool.connect();

  try {
    const errors = [];

    if (!isQuickEntry) {
      if (!customerName || customerName.trim() === '') errors.push('customerName is required');
      if (!phone || phone.trim() === '') errors.push('phone is required');
      if (!categoryId || isNaN(parseInt(categoryId))) errors.push('categoryId is required');
      if (!subcategoryId || isNaN(parseInt(subcategoryId))) errors.push('subcategoryId is required');
    }

    if (serviceCharge == null || isNaN(serviceCharge) || serviceCharge < 0) errors.push('serviceCharge must be non-negative');
    if (departmentCharge == null || isNaN(departmentCharge) || departmentCharge < 0) errors.push('departmentCharge must be non-negative');

    const calculatedTotal = Number(serviceCharge || 0) + Number(departmentCharge || 0);
    if (Number(totalCharge) !== calculatedTotal) errors.push('totalCharge must match serviceCharge + departmentCharge');

    if (!Array.isArray(payments) || payments.length === 0) errors.push('payments must be a non-empty array');

    for (const [index, payment] of payments.entries()) {
      if (!payment.wallet || isNaN(parseInt(payment.wallet))) errors.push(`Payment ${index + 1}: wallet is required`);
      if (!payment.amount || isNaN(payment.amount) || payment.amount <= 0) errors.push(`Payment ${index + 1}: amount must be > 0`);
      if (!payment.status || !['received', 'pending', 'not_received'].includes(payment.status)) errors.push(`Payment ${index + 1}: invalid status`);
    }

    // Received money can't be more than the bill (the form checks this too).
    if (Array.isArray(payments) && !isNaN(calculatedTotal)) {
      const received = payments.filter((p) => p.status === 'received').reduce((s, p) => s + (Number(p.amount) || 0), 0);
      if (received > calculatedTotal + 0.009) errors.push(`Payments received (₹${received}) are more than the total charge (₹${calculatedTotal})`);
    }

    if (errors.length > 0) {
      return res.status(400).json({ error: 'Validation failed', details: errors });
    }

    await client.query('BEGIN');

    let customerAadhaar = null, customerEmail = null, customerPhone = null;
    let finalCustomerName = customerName, finalCategoryId = categoryId, finalSubcategoryId = subcategoryId;
    let finalServiceCharge = serviceCharge, finalDepartmentCharge = departmentCharge, finalTotalCharge = totalCharge;

    if (isOnlineBooking) {
      const customerServiceResult = await client.query(
        `SELECT cs.*, c.name AS customer_name, c.primary_phone, c.email 
         FROM customer_services cs JOIN customers c ON cs.customer_id = c.id WHERE cs.id = $1`,
        [customerServiceId]
      );
      if (customerServiceResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Customer service not found' });
      }
      const customerData = customerServiceResult.rows[0];
      finalCustomerName = finalCustomerName || customerData.customer_name;
      customerPhone = customerData.primary_phone;
      customerAadhaar = customerData.aadhaar_number;
      customerEmail = customerData.email;
      if (!finalCategoryId) {
        const serviceData = customerData.service_data;
        finalCategoryId = serviceData.category_id || serviceData.service_id;
        finalSubcategoryId = serviceData.subcategory_id;
        if (serviceData.service_charges) finalServiceCharge = serviceData.service_charges;
        if (serviceData.department_charges) finalDepartmentCharge = serviceData.department_charges;
        if (serviceData.total_charges) finalTotalCharge = serviceData.total_charges;
      }
    }

    let centreId = req.user.centre_id;
    let tokenCentreId = null;

    if (tokenId) {
          const tokenResult = await client.query(
            'SELECT centre_id, status FROM tokens WHERE token_id = $1',
            [tokenId]
          );
          if (tokenResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: `Token ${tokenId} not found` });
          }
          centreId = tokenResult.rows[0].centre_id;
          tokenCentreId = centreId;
          
          // ALLOW BOTH pending AND in-progress:
          if (!['pending', 'in-progress'].includes(tokenResult.rows[0].status)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Token ${tokenId} is already processed or completed` });
          }
    }

    let serviceName = 'Quick Service', subcategoryName = null, resolvedServiceWalletId = null;
    let finalExpiryDate = null;
    let billPlan = null;
    let isBill = false; // a paid bill has nothing left to track, whether it is followed or not

    if (!isQuickEntry) {
      // 1. Fetch Master Data for Name and Expiry
      const categoryResult = await client.query(
        'SELECT id, name, has_expiry FROM services WHERE id = $1',
        [parseInt(finalCategoryId)]
      );
      if (!categoryResult.rows.length) throw new Error(`Category ID ${finalCategoryId} not found`);
      const service = categoryResult.rows[0];
      serviceName = service.name;
      
      // Worked out from the service's expiry rule; only a "staff enter the date" rule uses expiryDate
      // A bill that is being followed has its own next date instead
      billPlan = await planEntryBill(client, {
        input: bill, centreId, serviceId: finalCategoryId, subcategoryId: finalSubcategoryId,
        name: finalCustomerName, phone: customerPhone || phone,
      });
      isBill = !!(billPlan || (await loadBillService(client, finalCategoryId, finalSubcategoryId)));
      finalExpiryDate = billPlan ? billPlan.expiryDate : (await resolveEntryExpiry(client, {
        categoryId: finalCategoryId, subcategoryId: finalSubcategoryId, given: expiryDate,
      })).date;

      // 🔥 2. Fetch Wallet from Configurations (Subcategory overrides Service)
      if (finalSubcategoryId) {
        const subResult = await client.query(`
          SELECT scat.name, sconf.wallet_id 
          FROM subcategories scat
          JOIN subcategory_configurations sconf ON scat.id = sconf.subcategory_id
          WHERE scat.id = $1 AND sconf.centre_id = $2
        `, [parseInt(finalSubcategoryId), req.user.centre_id]);
        
        if (!subResult.rows.length) throw new Error(`Subcategory ID ${finalSubcategoryId} configuration missing`);
        subcategoryName = subResult.rows[0].name;
        resolvedServiceWalletId = subResult.rows[0].wallet_id;
      } else {
        const sConfResult = await client.query(`
          SELECT wallet_id 
          FROM service_configurations 
          WHERE service_id = $1 AND centre_id = $2
        `, [parseInt(finalCategoryId), req.user.centre_id]);
        
        if (!sConfResult.rows.length) throw new Error(`Service configuration missing for your centre`);
        resolvedServiceWalletId = sConfResult.rows[0].wallet_id;
      }
    }

    const resolvedTeamId = await resolveFinancialTeam({
      client, staffId, role: req.user.role, selectedTeamId: team_id
    });

    // 🔥 3. Snapshot the Wallet ID into the Ledger
    const result = await client.query(
      `INSERT INTO service_entries (
          token_id, customer_name, phone, category_id, subcategory_id, 
          service_charges, department_charges, total_charges, status, 
          expiry_date, staff_id, customer_service_id, work_source, team_id, created_at, 
          service_wallet_id -- 🔥 NEW: The Snapshot Column
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW(),$15) RETURNING id`,
      [
       tokenId || null, finalCustomerName ? finalCustomerName.trim() : null,
       (customerPhone || phone) ? (customerPhone || phone).trim() : null,
       finalCategoryId ? parseInt(finalCategoryId) : null,
       finalSubcategoryId ? parseInt(finalSubcategoryId) : null,
       finalServiceCharge, finalDepartmentCharge, finalTotalCharge,
       status || 'completed', finalExpiryDate, staffId, 
       customerServiceId || null, workSource, resolvedTeamId, 
       resolvedServiceWalletId // 🔥 NEW: Lock it in
      ]
    );

    const serviceEntryId = result.rows[0].id;
    const paymentStatus = (status === 'completed') ? 'Payment Completed' : 'Payment Pending';

    if (isOnlineBooking) {
      await client.query(
        `UPDATE customer_services SET payment_status = $1, status = $2, last_updated = NOW() WHERE id = $3`,
        [paymentStatus, 'in_progress', customerServiceId]
      );
    }

    if (!isQuickEntry) {
      const aadhaarFor = (() => { const a = aadhaarColumns(customerAadhaar); return a && !a.invalid ? a : null; })();
      const trackingIns = await client.query(
        `INSERT INTO service_tracking (service_entry_id, assigned_to, status, current_step, progress, aadhaar, email, updated_at, aadhaar_hash, aadhaar_last4)
         VALUES ($1, $2, $7, 'Application Received', 0, $3, $4, NOW(), $5, $6)
         RETURNING id`,
        // masked Aadhaar + fingerprint, never the full number
        [serviceEntryId, req.user.id, aadhaarFor?.aadhaar ?? null, customerEmail || null, aadhaarFor?.aadhaar_hash ?? null, aadhaarFor?.aadhaar_last4 ?? null,
          isBill ? 'completed' : 'pending']
      );
      // first status from the service's status list
      await setInitialStatus(client, trackingIns.rows[0].id, { changedBy: req.user.id });
      // tracking details (date of birth, file number…); refuses when one required at entry is empty
      if (!isBill) await saveEntryFields(client, trackingIns.rows[0].id, {
        categoryId: finalCategoryId, subcategoryId: finalSubcategoryId,
        values: trackingValues, applicationNumber, label: serviceName,
      });
      if (billPlan) await saveEntryBill(client, billPlan, { entryId: serviceEntryId, amount: finalDepartmentCharge, staffId });
    }

    // Department fee: only this centre's own configured wallet (see deptWalletFor)
    const debitWalletId = await deptWalletFor(client, {
      centreId: req.user.centre_id,
      categoryId: isQuickEntry ? null : finalCategoryId,
      subcategoryId: isQuickEntry ? null : finalSubcategoryId,
      sentWalletId: serviceWalletId,
      deptCharge: finalDepartmentCharge,
      label: serviceName,
    });
    if (req.user.role !== 'superadmin') {
      await assertOwnWallets(client, payments.map((p) => p.wallet), req.user.centre_id);
    }

    if (debitWalletId && Number(finalDepartmentCharge) > 0) {
      const deptGroupId = crypto.randomUUID();
      await client.query('UPDATE wallets SET balance = balance - $1 WHERE id = $2 RETURNING balance', [Number(finalDepartmentCharge), Number(debitWalletId)]);
      await client.query(
        `INSERT INTO wallet_transactions (wallet_id, staff_id, type, amount, description, category, reference_id, reference_type, correction_group_id, team_id, created_at)
         VALUES ($1, $2, 'debit', $3, $4, 'Department Payment', $5, 'department', $6, $7, NOW())`,
        [Number(debitWalletId), Number(staffId), Number(finalDepartmentCharge), `Department charge for ${serviceName} (#${serviceEntryId})`, serviceEntryId, deptGroupId, resolvedTeamId]
      );
    }

    for (const payment of payments) {
      const groupId = crypto.randomUUID();
      const paymentRes = await client.query(
        `INSERT INTO payments (service_entry_id, wallet_id, amount, status, correction_group_id, original_payment_id, created_at)
         VALUES ($1, $2, $3, $4, $5, NULL, NOW()) RETURNING id`,
        [serviceEntryId, payment.wallet, payment.amount, payment.status, groupId]
      );
      const paymentId = paymentRes.rows[0].id;
      await client.query(`UPDATE payments SET original_payment_id = $1 WHERE id = $1`, [paymentId]);

      if (payment.status === 'received') {
        const walletRes = await client.query('SELECT wallet_type FROM wallets WHERE id = $1', [payment.wallet]);
        const walletType = walletRes.rows[0].wallet_type;
        await client.query('UPDATE wallets SET balance = balance + $1 WHERE id = $2 RETURNING balance', [payment.amount, payment.wallet]);
        await client.query(
          `INSERT INTO wallet_transactions (wallet_id, staff_id, type, amount, description, category, reference_id, reference_type, correction_group_id, team_id, reference_payment_id, created_at)
           VALUES ($1, $2, 'credit', $3, $4, 'Service Payment', $5, 'payment', $6, $7, $8, NOW())`,
          [payment.wallet, staffId, payment.amount, `${walletType === 'cash' ? 'Cash' : 'Online'} payment for ${serviceName} (#${serviceEntryId})`, serviceEntryId, groupId, resolvedTeamId, paymentId]
        );
      }
    }

    if (tokenId) {
      let tokenStatus = 'pending';
      if (status === 'completed') tokenStatus = 'completed';
      else if (status === 'not_received') tokenStatus = 'processed';
      else if (status === 'pending') tokenStatus = 'in-progress';

      await client.query(`UPDATE tokens SET status = $1, staff_id = $2, updated_at = NOW() WHERE token_id = $3`, [tokenStatus, staffId || req.user.id, tokenId]);
      if (tokenCentreId) {
        io.emit('tokenUpdate', { tokenId, status: tokenStatus, message: `Token ${tokenId} status updated to ${tokenStatus}` });
        io.to(`centre_${tokenCentreId}`).emit(`tokenUpdate:${tokenCentreId}`, { tokenId, status: tokenStatus });
      }
    }

    io.emit('serviceEntryCreated', { service_entry_id: serviceEntryId, staff_id: staffId, token_id: tokenId, message: `New service entry created for token ${tokenId}` });

    await client.query('COMMIT');
    scheduleUpiMatch(); // link UPI payments to this save (POST /entry)

    if (status === 'completed') {
      await logActivity({
        centre_id: centreId,
        related_type: 'service_entry',
        related_id: serviceEntryId,
        action: 'Service Completed',
        description: `Service completed for ${finalCustomerName || 'Customer'} - ${serviceName}${subcategoryName ? ` (${subcategoryName})` : ''}`,
        performed_by: staffId || req.user.id,
        performed_by_role: req.user.role
      });
    }

    res.status(201).json({ message: 'Service entry created successfully', 
      serviceEntryId: serviceEntryId,
      id: serviceEntryId });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('servicemanagement.js error:', err);
    res.status(err.status || 500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ============================================================================
// 🔥 POST /api/servicemanagement/entry/bulk (WATERFALL CART CHECKOUT)
// ============================================================================
/* Whose entry is this? Normally the person saving it. An admin, superadmin or
   supervisor may save it for another active staff member of their centre
   (evening accounts, when that staff member isn't there): the entry, its
   charges and payments, and the application all go to that staff member.
   Returns { staffId, onBehalf, staffName }. */
async function resolveEntryStaff(client, user, requestedStaffId) {
  const me = parseInt(user.id, 10);
  const target = requestedStaffId ? parseInt(requestedStaffId, 10) : me;
  if (Number.isNaN(target)) throw httpErr(400, 'staffId must be valid');
  if (target === me) return { staffId: me, onBehalf: false, staffName: null };

  if (!ENTRY_MANAGERS.includes(String(user.role).toLowerCase())) {
    throw httpErr(403, 'You can only add service entries for yourself');
  }
  const { rows } = await client.query(
    `SELECT id, name, centre_id, LOWER(COALESCE(status, 'active')) AS status FROM staff WHERE id = $1`,
    [target]
  );
  if (!rows.length) throw httpErr(400, 'That staff member was not found');
  if (rows[0].status !== 'active') throw httpErr(400, `${rows[0].name} is not active`);
  if (user.role !== 'superadmin' && Number(rows[0].centre_id) !== Number(user.centre_id)) {
    throw httpErr(403, 'That staff member belongs to another centre');
  }
  return { staffId: target, onBehalf: true, staffName: rows[0].name };
}

router.post('/entry/bulk', authenticateToken, async (req, res) => {
  const {
    tokenId,
    customerServiceId,
    customerName,
    phone,
    staffId: requestedStaffId,
    services,
    payments,
    serviceTaskId
  } = req.body;

  if (!customerName || !phone || !services || services.length === 0) {
    return res.status(400).json({ error: 'Missing required fields or empty cart' });
  }

  const client = await pool.connect();
  let completedServiceTask = null;
  let onBehalf = null;

  try {
    await client.query('BEGIN');

    // Whose entry: the saver, or the staff member an admin/supervisor picked
    const entryStaff = await resolveEntryStaff(client, req.user, requestedStaffId);
    const staffId = entryStaff.staffId;
    if (entryStaff.onBehalf) onBehalf = entryStaff;

    // 0. Service task: check it before any money moves (locked until COMMIT)
    const serviceTask = serviceTaskId ? await lockServiceTask(client, serviceTaskId, req.user) : null;

    // 1. Resolve Team ID
    const resolvedTeamId = await resolveFinancialTeam({
      client, staffId, role: req.user.role, selectedTeamId: null
    });

    // 2. Resolve Token Centre
    let centreId = req.user.centre_id;
    let tokenCentreId = null;
    if (tokenId) {
      const tokenResult = await client.query('SELECT centre_id, status FROM tokens WHERE token_id = $1', [tokenId]);
      if (tokenResult.rows.length === 0) throw new Error(`Token ${tokenId} not found`);
      centreId = tokenResult.rows[0].centre_id;
      tokenCentreId = centreId;
    }

    if (req.user.role !== 'superadmin') {
      await assertOwnWallets(client, payments.map((p) => p.wallet), req.user.centre_id);
    }

    // 3. Setup the Payment Pool (The "Waterfall" Source)
    let paymentPool = payments.map(p => ({
      wallet: parseInt(p.wallet),
      method: p.method,
      amount: parseFloat(p.amount),
      status: p.status,
      remaining: parseFloat(p.amount) // Track how much of this payment is left
    }));

    const results = [];
    let allServicesCompleted = true;

    // PERFORMANCE: look service names and wallet types up once, not once per service/payment.
    const categoryIds = [...new Set(services.map(sv => parseInt(sv.categoryId)).filter(Number.isInteger))];
    const serviceNameById = new Map();
    if (categoryIds.length > 0) {
      const nameRows = await client.query('SELECT id, name FROM services WHERE id = ANY($1::int[])', [categoryIds]);
      nameRows.rows.forEach(r => serviceNameById.set(Number(r.id), r.name));
    }
    const walletIds = [...new Set(paymentPool.map(p => p.wallet).filter(Number.isInteger))];
    const walletTypeById = new Map();
    if (walletIds.length > 0) {
      const walletRows = await client.query('SELECT id, wallet_type FROM wallets WHERE id = ANY($1::int[])', [walletIds]);
      walletRows.rows.forEach(r => walletTypeById.set(Number(r.id), r.wallet_type));
    }

    // 4. Loop through the Cart
    for (let i = 0; i < services.length; i++) {
      const svc = services[i];
      const svcTotal = parseFloat(svc.totalCharge || 0);
      const svcDept = parseFloat(svc.departmentCharge || 0);
      const svcService = parseFloat(svc.serviceCharge || 0);

      // --- WATERFALL ALGORITHM ---
      let amountNeeded = svcTotal;
      let amountCollected = 0;
      const appliedPayments = [];

      // Drain the payment pool into this service until it's full
      for (const poolItem of paymentPool) {
        if (amountNeeded <= 0) break; // This service is fully paid
        if (poolItem.remaining <= 0) continue; // This payment is empty

        const amountToTake = Math.min(amountNeeded, poolItem.remaining);

        appliedPayments.push({
          wallet: poolItem.wallet,
          method: poolItem.method,
          amount: amountToTake,
          status: poolItem.status
        });

        poolItem.remaining -= amountToTake; // Deduct from pool
        amountNeeded -= amountToTake;       // Reduce amount needed

        if (poolItem.status === 'received') {
          amountCollected += amountToTake;
        }
      }

      // Determine the status of THIS specific service entry
      const svcStatus = (amountCollected >= svcTotal && svcTotal > 0) ? 'completed' : 'pending';
      if (svcStatus !== 'completed') allServicesCompleted = false;

      // Online Booking is only attached to the first item in the cart
      const currentCustomerServiceId = (i === 0 && customerServiceId) ? customerServiceId : null;

      // Department fee wallet: this centre's own configured wallet, not the one the browser sent
      const deptWalletId = await deptWalletFor(client, {
        centreId: req.user.centre_id,
        categoryId: svc.categoryId,
        subcategoryId: svc.subcategoryId,
        sentWalletId: svc.serviceWalletId,
        deptCharge: svcDept,
        label: serviceNameById.get(Number(svc.categoryId)) || 'Service',
      });

      // A bill that is being followed has its own next date; anything else follows the expiry rule
      const billPlan = await planEntryBill(client, {
        input: svc.bill, centreId, serviceId: svc.categoryId, subcategoryId: svc.subcategoryId, name: customerName, phone,
      });
      const isBill = !!(billPlan || (await loadBillService(client, svc.categoryId, svc.subcategoryId)));
      const svcExpiryDate = billPlan ? billPlan.expiryDate : (await resolveEntryExpiry(client, {
        categoryId: svc.categoryId, subcategoryId: svc.subcategoryId, given: svc.expiryDate,
      })).date;

      // --- DATABASE INSERTIONS ---
      // A. Insert Service Entry
      const insertRes = await client.query(`
        INSERT INTO service_entries (
          token_id, customer_name, phone, category_id, subcategory_id, 
          service_charges, department_charges, total_charges, status, 
          expiry_date, staff_id, customer_service_id, work_source, team_id, created_at,
          service_wallet_id -- 🔥 NEW: The Snapshot Column (Valid inside the SQL string)
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW(),$15) RETURNING id
      `, [
        tokenId || null, customerName, phone, svc.categoryId, svc.subcategoryId, 
        svcService, svcDept, svcTotal, svcStatus, svcExpiryDate, staffId, 
        currentCustomerServiceId, currentCustomerServiceId ? 'online' : 'offline', 
        resolvedTeamId, 
        deptWalletId
      ]);
      const newEntryId = insertRes.rows[0].id;

      // B. Insert Tracking
      const trackingIns = await client.query(`
        INSERT INTO service_tracking (service_entry_id, assigned_to, status, current_step, progress, updated_at)
        VALUES ($1, $2, $3, 'Application Received', 0, NOW())
        RETURNING id
      `, [newEntryId, staffId, isBill ? 'completed' : 'pending']); // a paid bill has nothing left to track
      await setInitialStatus(client, trackingIns.rows[0].id, { changedBy: req.user.id });

      // Fetch Service Name for Logging
      const serviceName = serviceNameById.get(Number(svc.categoryId)) || 'Service';

      // Tracking details (date of birth, file number…); refuses when one required at entry is empty
      if (!isBill) await saveEntryFields(client, trackingIns.rows[0].id, {
        categoryId: svc.categoryId, subcategoryId: svc.subcategoryId,
        values: svc.trackingValues, applicationNumber: svc.applicationNumber,
        label: services.length > 1 ? serviceName : null,
      });
      if (billPlan) await saveEntryBill(client, billPlan, { entryId: newEntryId, amount: svcDept, staffId });

      // C. Process Department Charges (Deduction)
      if (deptWalletId && svcDept > 0) {
        const deptGroupId = crypto.randomUUID();
        await client.query('UPDATE wallets SET balance = balance - $1 WHERE id = $2', [svcDept, deptWalletId]);
        await client.query(`
          INSERT INTO wallet_transactions (wallet_id, staff_id, type, amount, description, category, reference_id, reference_type, correction_group_id, team_id, created_at)
          VALUES ($1, $2, 'debit', $3, $4, 'Department Payment', $5, 'department', $6, $7, NOW())
        `, [deptWalletId, staffId, svcDept, `Department charge for ${serviceName} (#${newEntryId})`, newEntryId, deptGroupId, resolvedTeamId]);
      }

      // D. Process Applied Payments (Additions)
      for (const pmt of appliedPayments) {
        const groupId = crypto.randomUUID();
        const pmtRes = await client.query(`
          INSERT INTO payments (service_entry_id, wallet_id, amount, status, correction_group_id, created_at)
          VALUES ($1, $2, $3, $4, $5, NOW()) RETURNING id
        `, [newEntryId, pmt.wallet, pmt.amount, pmt.status, groupId]);
        
        const newPmtId = pmtRes.rows[0].id;
        await client.query('UPDATE payments SET original_payment_id = $1 WHERE id = $1', [newPmtId]);

        if (pmt.status === 'received') {
          const walletType = walletTypeById.get(Number(pmt.wallet)) || 'digital';
          
          await client.query('UPDATE wallets SET balance = balance + $1 WHERE id = $2', [pmt.amount, pmt.wallet]);
          await client.query(`
            INSERT INTO wallet_transactions (wallet_id, staff_id, type, amount, description, category, reference_id, reference_type, correction_group_id, team_id, reference_payment_id, created_at)
            VALUES ($1, $2, 'credit', $3, $4, 'Service Payment', $5, 'payment', $6, $7, $8, NOW())
          `, [pmt.wallet, staffId, pmt.amount, `${walletType === 'cash' ? 'Cash' : 'Online'} payment for ${serviceName} (#${newEntryId})`, newEntryId, groupId, resolvedTeamId, newPmtId]);
        }
      }

      // E. Activity Log
      if (svcStatus === 'completed') {
        await logActivity({
          centre_id: centreId, related_type: 'service_entry', related_id: newEntryId,
          action: 'Service Completed', description: `Service completed for ${customerName} - ${serviceName}`,
          performed_by: staffId, performed_by_role: req.user.role
        });
      }

      // Package data for the frontend to generate Notes/Tasks
      results.push({
        serviceEntryId: newEntryId,
        categoryId: svc.categoryId,
        subcategoryId: svc.subcategoryId,
        initialNote: svc.initialNote,
        initialNoteMentions: svc.initialNoteMentions,
        initialNoteVisibility: svc.initialNoteVisibility,
        createTask: svc.createTask,
        taskTitle: svc.taskTitle,
        taskAssignee: svc.taskAssignee,
        taskDueDate: svc.taskDueDate
      });
    }

    // 5. Update Online Booking Status
    if (customerServiceId) {
       await client.query(
         `UPDATE customer_services SET payment_status = $1, status = $2, last_updated = NOW() WHERE id = $3`,
         [allServicesCompleted ? 'Payment Completed' : 'Payment Pending', 'in_progress', customerServiceId]
       );
    }

    // 6. Update Token Status
    if (tokenId) {
      const finalTokenStatus = allServicesCompleted ? 'completed' : 'in-progress';
      await client.query(`UPDATE tokens SET status = $1, staff_id = $2, updated_at = NOW() WHERE token_id = $3`, [finalTokenStatus, staffId, tokenId]);
      
      if (tokenCentreId) {
        io.emit('tokenUpdate', { tokenId, status: finalTokenStatus });
        io.to(`centre_${tokenCentreId}`).emit(`tokenUpdate:${tokenCentreId}`, { tokenId, status: finalTokenStatus });
      }
    }

    // 7. Service task: link the entry and complete the task
    if (serviceTask) {
      completedServiceTask = await completeServiceTask(
        client,
        serviceTask,
        results.map((r) => ({ id: r.serviceEntryId, categoryId: r.categoryId, subcategoryId: r.subcategoryId }))
      );
    }

    io.emit('serviceEntryCreated', { staff_id: staffId, token_id: tokenId, message: `Bulk entries processed` });

    await client.query('COMMIT');
    scheduleUpiMatch(); // link UPI payments to this save (POST /entry/bulk)

    if (completedServiceTask) await afterServiceTaskCompleted(completedServiceTask, req.user);

    if (onBehalf) {
      try {
        const who = await pool.query('SELECT name FROM staff WHERE id = $1', [req.user.id]);
        const byName = who.rows[0]?.name || 'Someone';
        const what = `${results.length} service${results.length === 1 ? '' : 's'} for ${customerName}`;
        await logActivity({
          centre_id: req.user.centre_id, related_type: 'service_entry', related_id: results[0]?.serviceEntryId,
          action: 'Entry Added For Staff',
          description: `${byName} added ${what} on behalf of ${onBehalf.staffName}`,
          performed_by: req.user.id, performed_by_role: req.user.role
        });
        await notificationService.createBulkNotifications({
          recipientStaffIds: [onBehalf.staffId],
          senderStaffId: req.user.id,
          relatedEntityType: 'service_entry',
          relatedEntityId: results[0]?.serviceEntryId,
          type: 'service_entry',
          category: 'work',
          title: '📝 Service added for you',
          message: `${byName} added ${what} under your name.`,
          priority: 'normal',
          metadata: { 'Customer': customerName, 'Services': String(results.length) }
        });
      } catch (e) {
        console.error('Non-fatal: on-behalf entry log/notification failed', e);
      }
    }

    // Wallets this save left below zero (saved anyway: the money has already moved)
    const walletWarnings = await negativeWallets(client, [
      ...(payments || []).map((p) => p.wallet),
      ...(services || []).map((svc) => svc.serviceWalletId),
    ]).catch(() => []);

    // Return the array of created services back to React!
    res.status(201).json({
      message: 'Bulk services created successfully',
      createdServices: results,
      serviceTask: completedServiceTask,
      walletWarnings,
    });

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Bulk Entry Error:', err);
    res.status(err.status || 500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// PUT /api/servicemanagement/entry/:id
router.put('/entry/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { customerName, phone, categoryId, subcategoryId, serviceCharge, departmentCharge, totalCharge, status, expiryDate, serviceWalletId, payments, staffId } = req.body;

  const client = await pool.connect();
  try {
    const errors = [];
    if (customerName && (typeof customerName !== 'string' || customerName.trim() === '')) errors.push('customerName must be non-empty');
    if (phone && (typeof phone !== 'string' || phone.trim() === '')) errors.push('phone must be non-empty');
    if (categoryId && isNaN(parseInt(categoryId))) errors.push('categoryId must be valid');
    if (subcategoryId && isNaN(parseInt(subcategoryId))) errors.push('subcategoryId must be valid');
    if (serviceCharge !== undefined && (isNaN(parseFloat(serviceCharge)) || parseFloat(serviceCharge) < 0)) errors.push('serviceCharge must be non-negative');
    if (departmentCharge !== undefined && (isNaN(parseFloat(departmentCharge)) || parseFloat(departmentCharge) < 0)) errors.push('departmentCharge must be non-negative');
    if (totalCharge !== undefined) {
      const calc = parseFloat(serviceCharge || 0) + parseFloat(departmentCharge || 0);
      if (isNaN(parseFloat(totalCharge)) || parseFloat(totalCharge) !== calc) errors.push('totalCharge must match serviceCharge + departmentCharge');
    }
    if (status && !['pending', 'completed', 'not_received'].includes(status)) errors.push('status must be pending/completed/not_received');
    if (staffId && isNaN(parseInt(staffId))) errors.push('staffId must be valid');
    if (req.body.payments && req.body.payments.length > 0) {
      return res.status(400).json({ error: 'Payments cannot be modified during service entry update' });
    }
    if (errors.length > 0) return res.status(400).json({ error: 'Missing or invalid fields', details: errors });

    await client.query('BEGIN');

    const entryResult = await client.query('SELECT * FROM service_entries WHERE id = $1', [parseInt(id)]);
    if (entryResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: `Service Entry ID ${id} not found` });
    }
    const existingEntry = entryResult.rows[0];

    /*const createdDate = new Date(existingEntry.created_at);
    const today = new Date();
    createdDate.setHours(0,0,0,0);
    today.setHours(0,0,0,0);
    if (createdDate.getTime() !== today.getTime()) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Editing allowed only for today\'s entries' });
    }*/

    // 🔥 Check if this specific request is trying to change financials or categories
    let isFinancialEdit = false;
    if (serviceCharge !== undefined && parseFloat(serviceCharge) !== parseFloat(existingEntry.service_charges)) isFinancialEdit = true;
    if (departmentCharge !== undefined && parseFloat(departmentCharge) !== parseFloat(existingEntry.department_charges)) isFinancialEdit = true;
    if (totalCharge !== undefined && parseFloat(totalCharge) !== parseFloat(existingEntry.total_charges)) isFinancialEdit = true;
    if (categoryId !== undefined && parseInt(categoryId) !== parseInt(existingEntry.category_id)) isFinancialEdit = true;
    if (subcategoryId !== undefined && parseInt(subcategoryId) !== parseInt(existingEntry.subcategory_id)) isFinancialEdit = true;

    // Block if they are trying to do a financial edit but have already used their 1 allowed edit
    const limited = staffLimitsApply(req.user, existingEntry.staff_id);
    if (limited && isFinancialEdit && existingEntry.is_edited) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'You have already used your one-time edit for financial details. You can only edit name, phone, and expiry dates.' });
    }

    const existingStaffResult = await client.query('SELECT centre_id FROM staff WHERE id = $1', [existingEntry.staff_id]);
    if (existingStaffResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Staff ID ${existingEntry.staff_id} not found` });
    }
    const centreId = existingStaffResult.rows[0].centre_id;
    if (req.user.role !== 'superadmin' && centreId !== parseInt(req.user.centre_id)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Unauthorized to update this entry' });
    }

    let finalCategoryId = existingEntry.category_id;
    let serviceName = null;
    let resolvedServiceWalletId = undefined; // 🔥 NEW: Track if wallet needs updating
    
    // 1. Validate Category against Master Table (for name/expiry)
    if (categoryId) {
      const categoryResult = await client.query('SELECT id, name, has_expiry FROM services WHERE id = $1', [parseInt(categoryId)]);
      if (categoryResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: `Category ID ${categoryId} not found` });
      }
      finalCategoryId = parseInt(categoryId);
      serviceName = categoryResult.rows[0].name;
      
      // Ensure the centre actually has this service enabled AND grab the wallet
      const confCheck = await client.query('SELECT wallet_id FROM service_configurations WHERE service_id = $1 AND centre_id = $2', [finalCategoryId, centreId]);
      if (confCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: `This service is not configured for your centre.` });
      }
      resolvedServiceWalletId = confCheck.rows[0].wallet_id; // 🔥 NEW: Grab the wallet
    }

    let finalSubcategoryId = existingEntry.subcategory_id;
    let subcategoryName = null;
    
    // 2. Validate Subcategory
    if (subcategoryId) {
      const subcategoryResult = await client.query('SELECT id, service_id, name FROM subcategories WHERE id = $1 AND service_id = $2', [parseInt(subcategoryId), parseInt(categoryId || finalCategoryId)]);
      if (subcategoryResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: `Subcategory ID ${subcategoryId} not found` });
      }
      finalSubcategoryId = parseInt(subcategoryId);
      subcategoryName = subcategoryResult.rows[0].name;
      
      // Ensure the centre actually has this subcategory enabled AND grab the wallet
      const subConfCheck = await client.query('SELECT wallet_id FROM subcategory_configurations WHERE subcategory_id = $1 AND centre_id = $2', [finalSubcategoryId, centreId]);
      if (subConfCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: `This subcategory is not configured for your centre.` });
      }
      resolvedServiceWalletId = subConfCheck.rows[0].wallet_id; // 🔥 NEW: Subcategory wallet overrides parent
    }

    let finalStaffId = existingEntry.staff_id;
    // Moving an entry to another staff member: admin, superadmin or supervisor only
    if (staffId && parseInt(staffId) !== Number(existingEntry.staff_id) && !ENTRY_MANAGERS.includes(req.user.role)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Only an admin or supervisor can move an entry to another staff member' });
    }
    if (staffId) {
      const staffResult = await client.query('SELECT id, centre_id FROM staff WHERE id = $1', [parseInt(staffId)]);
      if (staffResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: `Staff ID ${staffId} not found` });
      }
      if (req.user.role !== 'superadmin' && staffResult.rows[0].centre_id !== parseInt(req.user.centre_id)) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: `Staff ID ${staffId} does not belong to your centre` });
      }
      finalStaffId = parseInt(staffId);
    }

    // Expiry: auto rules are worked out again from the application date (the service or
    // subcategory may have changed); a manual rule takes the date sent; no expiry clears it.
    // An entry that paid a bill keeps the bill's own date, unless it is turned into another service
    // or into a type with other details.
    let finalExpiry; // undefined = leave as it is
    let paidBill = await entryBill(client, existingEntry.id);
    const billScope = async (serviceId, subId) => (await loadBillService(client, serviceId, subId))?.scope ?? null;
    if (paidBill && (Number(paidBill.service_id) !== Number(finalCategoryId)
      || (await billScope(paidBill.service_id, paidBill.subcategory_id)) !== (await billScope(finalCategoryId, finalSubcategoryId)))) {
      await removeEntryBill(client, existingEntry.id);
      paidBill = null;
    }
    if (!paidBill) {
      // created_at is a local (IST) timestamp: let the database give its date, as reports do
      const appliedOn = (await client.query(
        `SELECT to_char(created_at, 'YYYY-MM-DD') AS d FROM service_entries WHERE id = $1`, [existingEntry.id]
      )).rows[0].d;
      const { rule, date } = await resolveEntryExpiry(client, {
        categoryId: finalCategoryId, subcategoryId: finalSubcategoryId,
        given: expiryDate || undefined, appliedOn, requireManual: false,
      });
      if (rule.type === 'after' || rule.type === 'yearly') finalExpiry = date;
      else if (rule.type === 'manual') { if (expiryDate !== undefined) finalExpiry = date; }
      else if (expiryDate !== undefined || categoryId || subcategoryId) finalExpiry = null;
    }

    const updateFields = [];
    const updateValues = [];
    let paramIndex = 1;
    if (customerName) { updateFields.push(`customer_name = $${paramIndex++}`); updateValues.push(customerName.trim()); }
    if (phone) { updateFields.push(`phone = $${paramIndex++}`); updateValues.push(phone.trim()); }
    if (categoryId) { updateFields.push(`category_id = $${paramIndex++}`); updateValues.push(parseInt(categoryId)); }
    if (subcategoryId) { updateFields.push(`subcategory_id = $${paramIndex++}`); updateValues.push(parseInt(subcategoryId)); }
    if (serviceCharge !== undefined) { updateFields.push(`service_charges = $${paramIndex++}`); updateValues.push(parseFloat(serviceCharge)); }
    if (departmentCharge !== undefined) { updateFields.push(`department_charges = $${paramIndex++}`); updateValues.push(parseFloat(departmentCharge)); }
    if (totalCharge !== undefined) { updateFields.push(`total_charges = $${paramIndex++}`); updateValues.push(parseFloat(totalCharge)); }
    if (status) { updateFields.push(`status = $${paramIndex++}`); updateValues.push(status); }
    if (finalExpiry !== undefined) {
      updateFields.push(`expiry_date = $${paramIndex++}`); updateValues.push(finalExpiry);
      // a new date is a new reminder: a dismissal of the old date doesn't carry over
      const oldExpiry = existingEntry.expiry_date ? istParts(new Date(existingEntry.expiry_date)).ymd : null;
      if (oldExpiry !== finalExpiry) updateFields.push('is_expiry_dismissed = FALSE');
    }
    if (staffId) { updateFields.push(`staff_id = $${paramIndex++}`); updateValues.push(parseInt(staffId)); }
    
    // 🔥 NEW: Update the wallet snapshot if the category or subcategory was changed
    if (resolvedServiceWalletId !== undefined) { 
      updateFields.push(`service_wallet_id = $${paramIndex++}`); 
      updateValues.push(resolvedServiceWalletId); 
    }

    updateFields.push(`updated_at = CURRENT_TIMESTAMP`);
    
    // Only lock the entry if they actually changed financial data
    if (limited && isFinancialEdit && !existingEntry.is_edited) {
      updateFields.push(`is_edited = true`);
    }
    
    updateValues.push(parseInt(id));

    if (updateFields.length === 1) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'No fields to update' });
    }

    const updateQuery = `UPDATE service_entries SET ${updateFields.join(', ')} WHERE id = $${paramIndex} RETURNING *`;
    const result = await client.query(updateQuery, updateValues);
    let updatedEntry = result.rows[0];
    if (paidBill) {
      await syncEntryBill(client, updatedEntry.id, {
        amount: updatedEntry.department_charges, name: updatedEntry.customer_name, phone: updatedEntry.phone,
      });
    }

    // ====================================================================
    // 🔥 FIX: MATHEMATICAL RE-EVALUATION OF STATUS
    // ====================================================================
    const paymentsRes = await client.query(`
      SELECT SUM(amount) as total_paid
      FROM payments
      WHERE service_entry_id = $1
        AND status = 'received'
        AND COALESCE(is_reversal, FALSE) = FALSE
        AND NOT EXISTS (
          SELECT 1 FROM wallet_transactions wt 
          WHERE wt.reference_payment_id = payments.id AND COALESCE(wt.is_reversal, FALSE) = TRUE
        )
    `, [parseInt(id)]);

    const totalPaid = parseFloat(paymentsRes.rows[0].total_paid || 0);
    const actualTotalCharges = parseFloat(updatedEntry.total_charges || 0);

    // The bill can't drop below what the customer has already paid: the extra
    // would sit in the wallets with no service behind it. Correct the payment first.
    if (totalPaid > actualTotalCharges + 0.009) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: `₹${totalPaid} has already been received for this service, so the total can't be less than ₹${totalPaid}. Correct the payment first, then change the charges.`,
      });
    }

    // Auto-correct the status based on actual math, overriding what the frontend sent
    let calculatedStatus = updatedEntry.status;

    if (totalPaid >= actualTotalCharges && actualTotalCharges > 0) {
      calculatedStatus = 'completed';
    } else if (totalPaid < actualTotalCharges && updatedEntry.status === 'completed') {
      calculatedStatus = 'pending';
    }

    // If the math demands a status change, apply it to the database instantly
    if (calculatedStatus !== updatedEntry.status) {
      await client.query(`UPDATE service_entries SET status = $1, updated_at = NOW() WHERE id = $2`, [calculatedStatus, parseInt(id)]);
      updatedEntry.status = calculatedStatus;
    }
    // ====================================================================

    // Update Token Status — only when the entry status really changed
    // (a name/phone/expiry edit must not reset the token or the tracking status)
    const statusChanged = updatedEntry.status !== existingEntry.status;
    if (statusChanged && updatedEntry.token_id) {
      let tokenStatus = 'pending';
      if (updatedEntry.status === 'completed') tokenStatus = 'completed';
      else if (updatedEntry.status === 'not_received') tokenStatus = 'processed';
      else if (updatedEntry.status === 'pending') tokenStatus = 'in-progress';
      
      await client.query('UPDATE tokens SET status = $1, updated_at = NOW() WHERE token_id = $2', [tokenStatus, updatedEntry.token_id]);
      io.emit('tokenUpdate', { tokenId: updatedEntry.token_id, status: tokenStatus });
      io.to(`centre_${centreId}`).emit(`tokenUpdate:${centreId}`, { tokenId: updatedEntry.token_id, status: tokenStatus });
    }

    // Update Tracking Status — only when the entry status really changed
    if (statusChanged) {
      const trackingResult = await client.query('SELECT id, status, application_number FROM service_tracking WHERE service_entry_id = $1', [parseInt(id)]);
      if (trackingResult.rows.length > 0) {
        const trackingStatus = updatedEntry.status === 'completed' ? 'completed' : updatedEntry.status === 'not_received' ? 'rejected' : 'pending';
        await client.query(`UPDATE service_tracking SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE service_entry_id = $2`, [trackingStatus, parseInt(id)]);
        io.to(`centre_${centreId}`).emit('serviceTrackingUpdate', { applicationNumber: trackingResult.rows[0].application_number, status: trackingStatus });
      }
    }

    // What changed, for the entry's history ("Service charge ₹5 → ₹100; Phone … | Reason: …")
    const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    const diffs = [];
    const was = existingEntry, now = updatedEntry;
    if (String(was.customer_name || '') !== String(now.customer_name || '')) diffs.push(`Customer ${was.customer_name || '-'} → ${now.customer_name || '-'}`);
    if (String(was.phone || '') !== String(now.phone || '')) diffs.push(`Phone ${was.phone || '-'} → ${now.phone || '-'}`);
    if (Number(was.service_charges) !== Number(now.service_charges)) diffs.push(`Service charge ${money(was.service_charges)} → ${money(now.service_charges)}`);
    if (Number(was.department_charges) !== Number(now.department_charges)) diffs.push(`Department ${money(was.department_charges)} → ${money(now.department_charges)}`);
    if (String(was.category_id) !== String(now.category_id) || String(was.subcategory_id) !== String(now.subcategory_id)) diffs.push('Service changed');
    if (String(was.status || '') !== String(now.status || '')) diffs.push(`Status ${was.status || '-'} → ${now.status || '-'}`);
    if (Number(was.staff_id) !== Number(now.staff_id)) diffs.push('Staff member changed');
    const editReason = String(req.body.reason || '').trim().slice(0, 300);
    const editDetails = `Updated service entry ID ${id}${diffs.length ? `: ${diffs.join('; ')}` : ''}${editReason ? ` | Reason: ${editReason}` : ''}`;
    await client.query(`INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())`, ['Service Entry Updated', req.user.username, editDetails, centreId]);

    const paymentsResult = await client.query(`
      SELECT DISTINCT ON (p.correction_group_id) p.id, p.wallet_id, p.amount, p.status, w.name AS wallet_name, w.wallet_type
      FROM payments p JOIN wallets w ON p.wallet_id = w.id
      WHERE p.service_entry_id = $1 
        AND COALESCE(p.is_reversal, FALSE) = FALSE
        AND NOT EXISTS (
          SELECT 1 FROM wallet_transactions wt 
          WHERE wt.reference_payment_id = p.id AND COALESCE(wt.is_reversal, FALSE) = TRUE
        )
      ORDER BY p.correction_group_id, p.created_at DESC
    `, [id]);

    await client.query('COMMIT');
    scheduleUpiMatch(); // link UPI payments to this save (PUT /entry/:id)

    if (status === 'completed' && existingEntry.status !== 'completed') {
      await logActivity({
        centre_id: centreId, related_type: 'service_entry', related_id: id,
        action: 'Service Completed', description: `Service marked as completed for ${updatedEntry.customer_name}`,
        performed_by: req.user.id, performed_by_role: req.user.role
      });
    }

    // 🔥 Fetch the wallet name for the frontend response
    const walletRes = updatedEntry.service_wallet_id 
      ? await client.query('SELECT name FROM wallets WHERE id = $1', [updatedEntry.service_wallet_id]) 
      : null;
    const updatedWalletName = walletRes?.rows[0]?.name || null;

    const formattedEntry = {
      id: updatedEntry.id,
      tokenId: updatedEntry.token_id,
      customerName: updatedEntry.customer_name,
      phone: updatedEntry.phone,
      category: updatedEntry.category_id,
      subcategory: updatedEntry.subcategory_id,
      subcategoryName: subcategoryName || (await client.query('SELECT name FROM subcategories WHERE id = $1', [updatedEntry.subcategory_id])).rows[0].name,
      serviceCharge: parseFloat(updatedEntry.service_charges),
      departmentCharge: parseFloat(updatedEntry.department_charges),
      totalCharge: parseFloat(updatedEntry.total_charges),
      serviceWalletId: updatedEntry.service_wallet_id, // 🔥 Ensure this reflects the updated snapshot
      serviceWalletName: updatedWalletName, // 🔥 Include the updated wallet name
      staffId: parseInt(updatedEntry.staff_id),
      created_at: updatedEntry.created_at ? updatedEntry.created_at.toISOString() : null,
      paidAmount: paymentsResult.rows.filter(p => p.status === 'received').reduce((sum, p) => sum + parseFloat(p.amount), 0),
      pendingAmount: paymentsResult.rows.filter(p => p.status === 'pending').reduce((sum, p) => sum + parseFloat(p.amount), 0),
      balanceAmount: parseFloat(updatedEntry.total_charges) - paymentsResult.rows.filter(p => p.status === 'received').reduce((sum, p) => sum + parseFloat(p.amount), 0),
      expiryDate: updatedEntry.expiry_date ? istParts(updatedEntry.expiry_date).ymd : null,
      status: updatedEntry.status,
      payments: paymentsResult.rows.map(p => ({ id: p.id, wallet: p.wallet_id, walletName: p.wallet_name, method: p.wallet_type === 'cash' ? 'cash' : 'wallet', amount: parseFloat(p.amount), status: p.status })),
      customerServiceId: updatedEntry.customer_service_id,
    };

    res.json({ message: 'Service entry updated successfully', entry: formattedEntry });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('servicemanagement.js: Error updating service entry:', err);
    res.status(err.message === 'Service Entry ID not found' ? 404 : 500).json({ error: 'Failed to update service entry: ' + err.message });
  } finally {
    client.release();
  }
});

// Dismiss Expiry - for calendar events- to clear the expiry notification for a service entry. This does NOT change the actual expiry date or status, just marks that the user has acknowledged it.
router.put('/entry/:id/dismiss-expiry', authenticateToken, async (req, res) => {
  try {
    await pool.query(
      'UPDATE service_entries SET is_expiry_dismissed = TRUE WHERE id = $1', 
      [req.params.id]
    );
    res.json({ message: "Expiry dismissed" });
  } catch (err) {
    res.status(500).json({ error: "Failed to dismiss expiry" });
  }
});

/* ── Expiry date review ──────────────────────────────────────────────────────
   Finds entries whose saved expiry date doesn't match their service's expiry rule:
     wrong      — the service has an automatic rule and the date differs (or is missing)
     default    — staff enter the date, but it was left at the form's old default (+90 days)
     not_needed — the service has no expiry, yet the entry has a date (it would still show in calendars)
   Nothing changes until an admin applies the fixes. Admin: own centre. Superadmin: ?centre_id or all. */
const EXPIRY_REVIEW_ROLES = ['admin', 'superadmin'];

function reviewCentre(req) {
  if (req.user.role === 'superadmin') {
    const c = parseInt(req.query.centre_id ?? req.body?.centre_id, 10);
    return Number.isInteger(c) ? c : null;
  }
  return parseInt(req.user.centre_id, 10);
}

router.get('/expiry-review', authenticateToken, async (req, res) => {
  if (!EXPIRY_REVIEW_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Admins only' });
  const centreId = reviewCentre(req);
  try {
    const { rows } = await pool.query(
      `SELECT se.id, se.customer_name, se.phone, se.category_id, se.subcategory_id, se.staff_id,
              to_char(se.expiry_date, 'YYYY-MM-DD') AS expiry_date,
              to_char(se.created_at, 'YYYY-MM-DD') AS applied_on, -- created_at is a local (IST) timestamp
              sv.name AS service_name, sv.expiry_rule, sv.has_expiry,
              sc.name AS subcategory_name, sc.expiry_rule AS sub_rule,
              sf.name AS staff_name, sf.centre_id
         FROM service_entries se
         JOIN services sv ON sv.id = se.category_id
         LEFT JOIN subcategories sc ON sc.id = se.subcategory_id
         LEFT JOIN staff sf ON sf.id = se.staff_id
        WHERE (se.expiry_date IS NOT NULL
               OR COALESCE(sc.expiry_rule->>'type', sv.expiry_rule->>'type') IN ('after', 'yearly'))
          AND NOT EXISTS (SELECT 1 FROM bill_cycles bc WHERE bc.entry_id = se.id) -- a bill has its own date
          AND ($1::int IS NULL OR sf.centre_id = $1)
        ORDER BY se.created_at DESC`,
      [centreId]
    );

    const items = [];
    for (const r of rows) {
      const rule = effectiveRule(r, r.sub_rule);
      let issue = null, suggested = null;
      if (isAuto(rule)) {
        suggested = computeExpiry(rule, r.applied_on);
        if (suggested !== r.expiry_date) issue = 'wrong';
      } else if (rule.type === 'manual') {
        if (r.expiry_date && r.expiry_date === addDaysYMD(r.applied_on, 90)) issue = 'default';
      } else if (r.expiry_date) {
        issue = 'not_needed';
      }
      if (!issue) continue;
      items.push({
        id: r.id, issue,
        customer_name: r.customer_name, phone: r.phone, staff_name: r.staff_name, centre_id: r.centre_id,
        service_id: r.category_id, service_name: r.service_name, subcategory_name: r.subcategory_name,
        rule, rule_text: describeRule(rule),
        applied_on: r.applied_on, expiry_date: r.expiry_date, suggested,
      });
    }
    res.json({ items });
  } catch (err) {
    console.error('Expiry review failed:', err);
    res.status(500).json({ error: 'Could not check expiry dates' });
  }
});

// Body: { changes: [{ id, expiryDate: "YYYY-MM-DD" | null }] }
router.post('/expiry-review/apply', authenticateToken, async (req, res) => {
  if (!EXPIRY_REVIEW_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Admins only' });
  const changes = Array.isArray(req.body?.changes) ? req.body.changes : [];
  const clean = [];
  for (const c of changes) {
    const id = parseInt(c?.id, 10);
    const date = c?.expiryDate ?? null;
    if (!Number.isInteger(id)) continue;
    if (date !== null && !(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date)))) {
      return res.status(400).json({ error: `Entry ${id}: "${date}" is not a date` });
    }
    clean.push({ id, date });
  }
  if (!clean.length) return res.status(400).json({ error: 'Nothing to change' });
  if (clean.length > 5000) return res.status(400).json({ error: 'Too many changes at once (max 5000)' });

  const centreId = req.user.role === 'superadmin' ? null : parseInt(req.user.centre_id, 10);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // the dates as they are now, so the audit log can say what each one was before
    const { rows: before } = await client.query(
      `SELECT se.id, to_char(se.expiry_date, 'YYYY-MM-DD') AS old
         FROM service_entries se JOIN staff sf ON sf.id = se.staff_id
        WHERE se.id = ANY($1::int[]) AND ($2::int IS NULL OR sf.centre_id = $2)
        FOR UPDATE OF se`,
      [clean.map((c) => c.id), centreId]
    );
    const oldById = new Map(before.map((r) => [r.id, r.old]));
    // a changed date is a new reminder, so an earlier "dismissed" no longer applies
    const { rowCount } = await client.query(
      `UPDATE service_entries se
          SET expiry_date = c.date,
              is_expiry_dismissed = CASE WHEN se.expiry_date IS DISTINCT FROM c.date THEN FALSE ELSE se.is_expiry_dismissed END,
              updated_at = CURRENT_TIMESTAMP
         FROM unnest($1::int[], $2::date[]) AS c(id, date), staff sf
        WHERE se.id = c.id AND sf.id = se.staff_id
          AND ($3::int IS NULL OR sf.centre_id = $3)`,
      [clean.map((c) => c.id), clean.map((c) => c.date), centreId]
    );
    // Every change with its old date (#id old→new), 500 per audit row, so any date can be put back.
    const changed = clean.filter((c) => oldById.has(c.id));
    for (let i = 0; i < changed.length; i += 500) {
      const part = changed.slice(i, i + 500);
      await client.query(
        `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())`,
        ['Expiry Dates Corrected', req.user.username,
         `Corrected expiry dates (${i + 1}–${i + part.length} of ${changed.length}): ` +
           part.map((c) => `#${c.id} ${oldById.get(c.id) ?? 'none'}→${c.date ?? 'none'}`).join(', '),
         req.user.centre_id || null]
      );
    }
    await client.query('COMMIT');
    res.json({ updated: rowCount });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Expiry review apply failed:', err);
    res.status(500).json({ error: 'Could not save the corrected dates' });
  } finally {
    client.release();
  }
});

// DELETE /api/servicemanagement/entry/:id/force
router.delete('/entry/:id/force', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Fetch entry to check permissions
    const entryRes = await client.query(`
      SELECT se.id, se.token_id, se.customer_name, se.staff_id, st.centre_id,
             se.phone, se.status, se.service_charges, se.department_charges, se.total_charges,
             se.created_at, st.name AS staff_name,
             s.name AS service_name, sub.name AS subcategory_name
      FROM service_entries se
      LEFT JOIN staff st ON se.staff_id = st.id
      LEFT JOIN services s ON s.id = se.category_id::integer
      LEFT JOIN subcategories sub ON sub.id = se.subcategory_id::integer
      WHERE se.id = $1
    `, [id]);

    if (entryRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Service entry not found' });
    }

    const entry = entryRes.rows[0];

    // 2. Security Check: admins/superadmins, and supervisors for other staff's
    //    entries in their centre (with a reason, kept in the audit log)
    const isSupervisor = req.user.role === 'supervisor';
    const deleteReason = String(req.body?.reason || '').trim();
    if (!['admin', 'superadmin', 'supervisor'].includes(req.user.role)) {
       await client.query('ROLLBACK');
       return res.status(403).json({
         error: 'Staff are not authorized to hard-delete entries. Please contact an admin.'
       });
    }
    if (isSupervisor && Number(entry.staff_id) === Number(req.user.id)) {
       await client.query('ROLLBACK');
       return res.status(403).json({ error: 'Your own entries are deleted by the admin' });
    }
    if (isSupervisor && deleteReason.length < 5) {
       await client.query('ROLLBACK');
       return res.status(400).json({ error: 'Give a reason (at least 5 characters)' });
    }

    if ((req.user.role === 'admin' || isSupervisor) && entry.centre_id !== req.user.centre_id) {
       await client.query('ROLLBACK');
       return res.status(403).json({ error: 'Unauthorized to delete this entry' });
    }

    // ====================================================================
    // 🔥 STEP 3: FINANCIAL REVERSAL (FIXING THE WALLET BALANCES)
    // ====================================================================
    
    // Find all wallet transactions linked to this service OR its payments
    const txRes = await client.query(`
      SELECT wt.id, wt.wallet_id, wt.amount, wt.type, wt.category, wt.created_at,
             w.name AS wallet_name
      FROM wallet_transactions wt
      LEFT JOIN wallets w ON w.id = wt.wallet_id
      WHERE wt.reference_id = $1 
         OR wt.reference_payment_id IN (SELECT id FROM payments WHERE service_entry_id = $1)
      ORDER BY wt.id
    `, [id]);

    // Reverse the math on the wallets
    for (const tx of txRes.rows) {
      if (tx.type === 'credit') {
        // If money was added to the wallet, take it back out
        await client.query(`UPDATE wallets SET balance = balance - $1 WHERE id = $2`, [tx.amount, tx.wallet_id]);
      } else if (tx.type === 'debit') {
        // If money was taken from the wallet (like a department charge), give it back
        await client.query(`UPDATE wallets SET balance = balance + $1 WHERE id = $2`, [tx.amount, tx.wallet_id]);
      }
    }

    // ====================================================================
    // 🔥 STEP 4: CASCADING DELETION (WIPING THE DATA)
    // ====================================================================
    
    // 4-pre. Bank statement links (if the bank statement tables exist): a bank row matched to this
    // entry goes back to "open" so it can be matched again, and the match / "checked" marks are
    // removed. Without this the delete fails on bank_statement_match_items_wallet_tx_id_fkey.
    const deletedTxIds = txRes.rows.map((t) => t.id);
    const hasBankTables = (await client.query("SELECT to_regclass('public.bank_statement_match_items') AS t")).rows[0].t;
    if (deletedTxIds.length && hasBankTables) {
      await client.query(`
        UPDATE bank_statement_lines SET status = 'open'
        WHERE status = 'matched' AND id IN (
          SELECT i2.line_id
          FROM bank_statement_match_items i
          JOIN bank_statement_matches m ON m.id = i.match_id AND m.status = 'confirmed'
          JOIN bank_statement_match_items i2 ON i2.match_id = m.id AND i2.line_id IS NOT NULL
          WHERE i.wallet_tx_id = ANY($1::int[]))`, [deletedTxIds]);
      // match items are removed with their match (ON DELETE CASCADE)
      await client.query(`
        DELETE FROM bank_statement_matches
        WHERE id IN (SELECT match_id FROM bank_statement_match_items WHERE wallet_tx_id = ANY($1::int[]))`, [deletedTxIds]);
      await client.query('DELETE FROM bank_statement_app_checks WHERE wallet_tx_id = ANY($1::int[])', [deletedTxIds]);
    }

    // 4a. Delete Wallet Transactions
    await client.query(`
      DELETE FROM wallet_transactions 
      WHERE reference_id = $1 OR reference_payment_id IN (SELECT id FROM payments WHERE service_entry_id = $1)
    `, [id]);

    // 4b. Delete Payments
    await client.query('DELETE FROM payments WHERE service_entry_id = $1', [id]);

    // 🔥 4c. NEW FIX: Delete Tracking Steps first to prevent Foreign Key Violation
    await client.query(`
      DELETE FROM service_tracking_steps 
      WHERE service_tracking_id IN (
        SELECT id FROM service_tracking WHERE service_entry_id = $1
      )
    `, [id]);

    // 4d. Delete Tracking History
    await client.query('DELETE FROM service_tracking WHERE service_entry_id = $1', [id]);

    // 4e. A bill this entry paid is unpaid again (Bills & Renewals)
    await removeEntryBill(client, id);

    // 4f. Delete the Service Entry
    await client.query('DELETE FROM service_entries WHERE id = $1', [id]);

    // ====================================================================
    // 🔥 STEP 5: REVERT THE TOKEN
    // ====================================================================
    if (entry.token_id) {
      await client.query(
        `UPDATE tokens SET status = 'pending', staff_id = NULL, updated_at = NOW() WHERE token_id = $1`,
        [entry.token_id]
      );
      
      // Tell the frontend to update instantly
      const io = req.app.get('io');
      if (io) {
         io.emit('tokenUpdate', { tokenId: entry.token_id, status: 'pending' });
         if (entry.centre_id) {
           io.to(`centre_${entry.centre_id}`).emit(`tokenUpdate:${entry.centre_id}`, { tokenId: entry.token_id, status: 'pending' });
         }
      }
    }

    // 6. Audit Logging — record exactly what was removed, so a later cash/bank
    //    shortage can be traced back to this delete.
    const inr = (v) => `\u20b9${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    const istTime = (d) => (d ? new Date(d).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true,
    }) : '');
    const serviceLabel = [entry.service_name, entry.subcategory_name].filter(Boolean).join(' / ');
    const entryInfo = [
      serviceLabel,
      entry.phone ? `Ph ${entry.phone}` : '',
      entry.staff_name ? `Staff ${entry.staff_name}` : '',
      entry.status ? `Status ${entry.status}` : '',
      entry.created_at ? `Created ${istTime(entry.created_at)}` : '',
      `Charges: service ${inr(entry.service_charges)}, dept ${inr(entry.department_charges)}, total ${inr(entry.total_charges)}`,
    ].filter(Boolean).join(' · ');
    const txLines = txRes.rows.map((t) =>
      `${t.wallet_name || `Wallet #${t.wallet_id}`} ${t.type} ${inr(t.amount)}` +
      `${t.category ? ` (${t.category})` : ''} [txn #${t.id}, ${istTime(t.created_at)}]`
    );
    // Net effect on each wallet of removing these transactions (credit removed = balance goes down)
    const netByWallet = {};
    for (const t of txRes.rows) {
      const k = t.wallet_name || `Wallet #${t.wallet_id}`;
      const amt = Number(t.amount || 0);
      netByWallet[k] = (netByWallet[k] || 0) + (t.type === 'credit' ? -amt : t.type === 'debit' ? amt : 0);
    }
    const netText = Object.entries(netByWallet)
      .map(([k, v]) => `${k} ${v >= 0 ? '+' : '-'}${inr(Math.abs(v))}`)
      .join(', ');
    const auditDetails =
      `Deep deleted service entry #${id} (${entry.customer_name || 'Unknown'}). ` +
      `${entryInfo}. ` +
      (txRes.rows.length
        ? `Reverted ${txRes.rows.length} financial transactions: ${txLines.join('; ')}. Wallet balance change: ${netText}.`
        : 'Reverted 0 financial transactions.') +
      `${deleteReason ? ` Reason (${req.user.role}): ${deleteReason.slice(0, 300)}` : ''}`;

    await client.query(`
      INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at)
      VALUES ($1, $2, $3, $4, NOW())
    `, [
      'Deep Delete Executed',
      req.user.username,
      auditDetails,
      entry.centre_id
    ]);

    await client.query('COMMIT');
    scheduleUpiMatch(); // link UPI payments to this save (DELETE /entry/:id/force)
    
    res.json({ 
      success: true, 
      message: 'Service entry and all related financial data completely deleted. Wallet balances have been restored.' 
    });

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Error executing deep delete:', err);
    res.status(500).json({ error: 'Failed to deep delete service entry: ' + err.message });
  } finally {
    client.release();
  }
});

// ========== UNIFIED TRANSACTION CORRECTION ENGINE ==========

// 🔥 UPDATED: GET /api/servicemanagement/transactions/:id/correction-status
// Now accepts either wallet_transactions.id OR reference_payment_id
router.get('/transactions/:id/correction-status', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const client = await pool.connect();
  try {
    console.log(`🔍 Checking correction status for ID: ${id}`);
    
    // 🔥 FIXED: Try to find by id OR by reference_payment_id
    const txRes = await client.query(
      `SELECT wt.id, wt.correction_group_id, wt.category, wt.type, wt.is_reversal, wt.reference_id
       FROM wallet_transactions wt
       WHERE wt.id = $1 
          OR wt.reference_payment_id = $1
       LIMIT 1`,
      [id]
    );
    
    if (txRes.rows.length === 0) {
      console.log(`❌ Transaction not found for ID: ${id}`);
      return res.status(404).json({ 
        error: 'Transaction not found',
        hint: 'Ensure you are passing a valid wallet_transactions.id or payment reference',
        searched_id: id
      });
    }
    
    const tx = txRes.rows[0];
    console.log(`✅ Found transaction:`, { id: tx.id, category: tx.category, type: tx.type, is_reversal: tx.is_reversal });
    
    if (tx.is_reversal) {
      return res.json({ transaction_id: tx.id, can_correct: false, reason: 'Cannot correct a reversal transaction', corrections_used: 0, max_corrections_staff: 2, role: req.user.role });
    }
    if (tx.category === 'Transfer') {
      return res.json({ transaction_id: tx.id, can_correct: false, reason: 'Transfers must be reversed manually', corrections_used: 0, max_corrections_staff: 2, role: req.user.role });
    }
    
    const groupId = tx.correction_group_id;
    if (!groupId) {
      return res.json({ transaction_id: tx.id, can_correct: true, corrections_used: 0, max_corrections_staff: 2, role: req.user.role, category: tx.category, type: tx.type, reference_id: tx.reference_id });
    }
    
    const countRes = await client.query(
      `SELECT COUNT(*) as correction_count FROM wallet_transactions WHERE correction_group_id = $1 AND (is_reversal IS NULL OR is_reversal = FALSE)`,
      [groupId]
    );
    const correctionCount = parseInt(countRes.rows[0].correction_count);
    const correctionsUsed = correctionCount - 1;
    let ownerId = null;
    if (tx.reference_id) {
      const ownerRes = await client.query('SELECT staff_id FROM service_entries WHERE id = $1', [tx.reference_id]);
      ownerId = ownerRes.rows[0]?.staff_id ?? null;
    }
    const canCorrect = staffLimitsApply(req.user, ownerId) ? correctionsUsed < 2 : true;
    
    res.json({ transaction_id: tx.id, correction_group_id: groupId, total_entries: correctionCount, corrections_used: correctionsUsed, max_corrections_staff: 2, can_correct: canCorrect, role: req.user.role, category: tx.category, type: tx.type, reference_id: tx.reference_id });
  } catch (err) {
    console.error('Error checking correction status:', err);
    res.status(500).json({ error: 'Failed to check correction status' });
  } finally {
    client.release();
  }
});

// GET /api/servicemanagement/transactions/:id/history
router.get('/transactions/:id/history', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const client = await pool.connect();
  try {
    const txRes = await client.query(
      `SELECT wt.id, wt.correction_group_id, wt.amount, wt.type, wt.category, wt.is_reversal, wt.created_at, wt.description, w.name AS wallet_name
       FROM wallet_transactions wt JOIN wallets w ON wt.wallet_id = w.id WHERE wt.id = $1`,
      [id]
    );
    if (txRes.rows.length === 0) return res.status(404).json({ error: 'Transaction not found' });
    
    const groupId = txRes.rows[0].correction_group_id;
    if (!groupId) {
      const tx = txRes.rows[0];
      return res.json([{ id: tx.id, amount: parseFloat(tx.amount), type: tx.type, category: tx.category, wallet_name: tx.wallet_name, is_reversal: tx.is_reversal || false, created_at: tx.created_at, description: tx.description, entry_type: 'Original' }]);
    }

    const result = await client.query(
      `SELECT wt.id, wt.amount, wt.type, wt.category, wt.is_reversal, wt.created_at, wt.description, w.name AS wallet_name, s.name AS staff_name
       FROM wallet_transactions wt JOIN wallets w ON wt.wallet_id = w.id LEFT JOIN staff s ON wt.staff_id = s.id
       WHERE wt.correction_group_id = $1 ORDER BY wt.created_at ASC`,
      [groupId]
    );

    const history = result.rows.map(row => {
      let entryType = 'Correction';
      if (row.is_reversal) entryType = 'Reversal';
      else if (row.id === parseInt(id)) entryType = 'Original';
      return { id: row.id, amount: parseFloat(row.amount), type: row.type, category: row.category, wallet_name: row.wallet_name, is_reversal: row.is_reversal || false, created_at: row.created_at, description: row.description, staff_name: row.staff_name, entry_type: entryType };
    });
    res.json(history);
  } catch (err) {
    console.error('Error fetching transaction history:', err);
    res.status(500).json({ error: 'Failed to fetch transaction history' });
  } finally {
    client.release();
  }
});

// 🔥 PUT /api/servicemanagement/transactions/:id/correct - Unified Correction Engine
router.put('/transactions/:id/correct', authenticateToken, async (req, res) => {
  const client = await pool.connect();

  try {
    const transactionId = parseInt(req.params.id);
    const { new_amount, new_wallet_id, reason } = req.body;
    const user = req.user;

    console.log(`🔧 Correction request for ID: ${transactionId}`, { new_amount, new_wallet_id, reason });

    if (!reason || reason.trim().length < 5) {
      return res.status(400).json({ error: 'Reason is required (min 5 chars)' });
    }

    await client.query('BEGIN');

    // 🔥 STEP 1: FIND TRANSACTION - Try by id OR by reference_payment_id
    const baseRes = await client.query(
      `SELECT wt.*, w.name as wallet_name, w.balance, w.centre_id
       FROM wallet_transactions wt
       JOIN wallets w ON wt.wallet_id = w.id
       WHERE wt.id = $1
          OR ($2::boolean = FALSE AND wt.reference_payment_id = $1)
       ORDER BY (wt.id = $1) DESC
       LIMIT 1`,
      [transactionId, req.body.match === 'transaction']
    );

    if (baseRes.rows.length === 0) {
      console.log(`❌ No transaction found for ID: ${transactionId}`);
      throw new Error('Transaction not found');
    }

    const foundTx = baseRes.rows[0];
    console.log(`✅ Found transaction:`, { id: foundTx.id, category: foundTx.category, type: foundTx.type, is_reversal: foundTx.is_reversal });

    const groupId = foundTx.correction_group_id;

    // 🔥 STEP 2: GET LATEST VALID TRANSACTION IN CORRECTION GROUP
    let latestTxRes;

    if (groupId) {
      latestTxRes = await client.query(
        `SELECT wt.*, w.name as wallet_name, w.balance, w.centre_id
         FROM wallet_transactions wt
         JOIN wallets w ON wt.wallet_id = w.id
         WHERE wt.correction_group_id = $1
         AND (wt.is_reversal IS NULL OR wt.is_reversal = FALSE)
         ORDER BY wt.created_at DESC
         LIMIT 1
         FOR UPDATE`,
        [groupId]
      );
    } else {
      latestTxRes = await client.query(
        `SELECT wt.*, w.name as wallet_name, w.balance, w.centre_id
         FROM wallet_transactions wt
         JOIN wallets w ON wt.wallet_id = w.id
         WHERE wt.id = $1
         FOR UPDATE`,
        [foundTx.id]
      );
    }

    if (latestTxRes.rows.length === 0) {
      throw new Error('Valid transaction not found');
    }

    const original = latestTxRes.rows[0];
    console.log(`✅ Latest valid transaction:`, { id: original.id, amount: original.amount, type: original.type });

    // 🔥 VALIDATIONS
    if (original.is_reversal) {
      throw new Error('Cannot correct reversal transaction');
    }

    const allowedCategories = ['Service Payment', 'Department Payment', 'Service Charge'];
    if (!allowedCategories.includes(original.category)) {
      throw new Error(`Cannot correct ${original.category}`);
    }

    if (user.role !== 'superadmin' && original.centre_id !== user.centre_id) {
      throw new Error('Unauthorized access');
    }

    // FINAL VALUES
    const finalAmount = new_amount !== undefined ? parseFloat(new_amount) : parseFloat(original.amount);
    const finalWalletId = new_wallet_id !== undefined ? parseInt(new_wallet_id) : original.wallet_id;

    if (isNaN(finalAmount) || finalAmount < 0) {
      throw new Error('Invalid amount. Must be 0 or greater.');
    }

    // A customer's payment can't be corrected to more than is left of the bill
    // once their other payments are counted (otherwise the wallets hold money
    // with no service behind it).
    if (original.category === 'Service Payment' && original.type === 'credit' && original.reference_id && original.reference_payment_id) {
      const billRes = await client.query(
        `SELECT se.total_charges,
                COALESCE((SELECT SUM(p.amount) FROM payments p
                           WHERE p.service_entry_id = se.id AND p.status = 'received'
                             AND COALESCE(p.is_reversal, FALSE) = FALSE
                             AND p.id IS DISTINCT FROM $2
                             AND NOT EXISTS (SELECT 1 FROM wallet_transactions x
                                              WHERE x.reference_payment_id = p.id AND COALESCE(x.is_reversal, FALSE) = TRUE)), 0) AS other_paid
           FROM service_entries se WHERE se.id = $1`,
        [original.reference_id, original.reference_payment_id]
      );
      if (billRes.rows[0]) {
        const bill = Number(billRes.rows[0].total_charges) || 0;
        const otherPaid = Number(billRes.rows[0].other_paid) || 0;
        const maxAllowed = Math.max(0, Math.round((bill - otherPaid) * 100) / 100);
        if (finalAmount > maxAllowed + 0.009) {
          throw new Error(otherPaid > 0
            ? `The bill is ₹${bill} and ₹${otherPaid} is already paid in other payments, so this payment can be at most ₹${maxAllowed}.`
            : `The bill is ₹${bill}, so this payment can be at most ₹${maxAllowed}.`);
        }
      }
    }

    // 🔥 LOCK NEW WALLET IF CHANGED
    if (finalWalletId !== original.wallet_id) {
      const newWalletRes = await client.query(
        `SELECT * FROM wallets WHERE id = $1 FOR UPDATE`,
        [finalWalletId]
      );
      if (newWalletRes.rows.length === 0) throw new Error('New wallet not found');
      if (user.role !== 'superadmin' && Number(newWalletRes.rows[0].centre_id) !== Number(original.centre_id)) {
        throw new Error('That wallet belongs to another centre');
      }
    }

    // No balance refusal: like a new entry, a correction may take a wallet below
    // zero (the books often lag the real account). The reply says which wallets
    // ended below zero; the supervisor is alerted and the evening close asks why.
    const reverseType = original.type === 'credit' ? 'debit' : 'credit';

    const correctionGroupId = original.correction_group_id || crypto.randomUUID();

    // 🔥 Always tie the money to the Service Owner
    let trueStaffId = original.staff_id;
    if (original.reference_id) {
      const seOwnerRes = await client.query(
        `SELECT staff_id FROM service_entries WHERE id = $1`, 
        [original.reference_id]
      );
      if (seOwnerRes.rows.length > 0) {
        trueStaffId = seOwnerRes.rows[0].staff_id;
      }
    }

    // 🔥 STAFF LIMIT (a supervisor correcting someone else's entry acts for the centre)
    if (staffLimitsApply(user, trueStaffId)) {
      const countRes = await client.query(
        `SELECT COUNT(*) FROM wallet_transactions 
         WHERE correction_group_id = $1 
         AND (is_reversal IS NULL OR is_reversal = FALSE)`,
        [correctionGroupId]
      );

      if (parseInt(countRes.rows[0].count) >= 3) {
        throw new Error('Max 2 corrections allowed');
      }
    }

    // 🔥 STEP 3: REVERSAL
    await client.query(
      `INSERT INTO wallet_transactions (
        wallet_id, staff_id, type, amount, description, category,
        reference_id, reference_type, is_reversal, correction_group_id,
        reference_payment_id, team_id, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,$9,$10,$11,NOW())`,
      [
        original.wallet_id,
        trueStaffId, // ✅ Forces the reversal to hit the original staff member
        reverseType,
        original.amount,
        `Correction reversal: ${reason} (Original: ${original.description || `Txn #${original.id}`})`,
        original.category,
        original.reference_id,
        original.reference_type || 'transaction',
        correctionGroupId,
        original.reference_payment_id,
        original.team_id
      ]
    );

    // 🔥 FIX: Actively flag the original payment row as a reversal
    if (original.category === 'Service Payment' && original.reference_payment_id) {
      await client.query(
        `UPDATE payments SET is_reversal = TRUE WHERE id = $1`,
        [original.reference_payment_id]
      );
    }

    // UPDATE ORIGINAL WALLET
    if (original.type === 'credit') {
      await client.query(`UPDATE wallets SET balance = balance - $1 WHERE id = $2`,
        [original.amount, original.wallet_id]);
    } else {
      await client.query(`UPDATE wallets SET balance = balance + $1 WHERE id = $2`,
        [original.amount, original.wallet_id]);
    }

    // 🔥 STEP 4: CREATE NEW CORRECTED TRANSACTION
    let newPaymentId = null;

    if (original.category === 'Service Payment' && original.reference_id) {
      const paymentGroupId = crypto.randomUUID();

      const paymentRes = await client.query(
        `INSERT INTO payments (
          service_entry_id, wallet_id, amount, status,
          correction_group_id, original_payment_id, created_at
        ) VALUES ($1,$2,$3,'received',$4,NULL,NOW()) RETURNING id`,
        [original.reference_id, finalWalletId, finalAmount, paymentGroupId]
      );

      newPaymentId = paymentRes.rows[0].id;

      await client.query(
        `UPDATE payments SET original_payment_id = $1 WHERE id = $1`,
        [newPaymentId]
      );
    }

    const newTx = await client.query(
      `INSERT INTO wallet_transactions (
        wallet_id, staff_id, type, amount, description, category,
        reference_id, reference_type, correction_group_id,
        reference_payment_id, team_id, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW()) RETURNING id`,
      [
        finalWalletId,
        trueStaffId, // ✅ Forces the new corrected money to credit the original staff member
        original.type,
        finalAmount,
        `Corrected: ${reason} (Was: ₹${original.amount} from ${original.wallet_name})`,
        original.category,
        original.reference_id,
        original.reference_type || 'transaction',
        correctionGroupId,
        newPaymentId,
        original.team_id
      ]
    );

    // UPDATE NEW WALLET
    if (original.type === 'credit') {
      await client.query(`UPDATE wallets SET balance = balance + $1 WHERE id = $2`,
        [finalAmount, finalWalletId]);
    } else {
      await client.query(`UPDATE wallets SET balance = balance - $1 WHERE id = $2`,
        [finalAmount, finalWalletId]);
    }

    // 🔥 UPDATE SERVICE ENTRY
    if (original.reference_id) {
      if (original.category === 'Department Payment') {
        await client.query(
          `UPDATE service_entries SET department_charges = $1 WHERE id = $2`,
          [finalAmount, original.reference_id]
        );
      }

      if (original.category === 'Service Charge') {
        await client.query(
          `UPDATE service_entries SET service_charges = $1 WHERE id = $2`,
          [finalAmount, original.reference_id]
        );
      }

      await client.query(
        `UPDATE service_entries 
         SET total_charges = service_charges + department_charges 
         WHERE id = $1`,
        [original.reference_id]
      );

      // ====================================================================
      // 🔥 NEW: RE-EVALUATE STATUS AFTER CORRECTION (Re-open or Complete)
      // ====================================================================
      const seRes = await client.query(`
        SELECT se.token_id, se.total_charges, st.centre_id 
        FROM service_entries se
        LEFT JOIN staff st ON se.staff_id = st.id
        WHERE se.id = $1
      `, [original.reference_id]);

      if (seRes.rows.length > 0) {
        const se = seRes.rows[0];
        
        // Calculate new total paid
        const paymentsRes = await client.query(`
          SELECT SUM(amount) as total_paid
          FROM payments
          WHERE service_entry_id = $1
            AND status = 'received'
            AND COALESCE(is_reversal, FALSE) = FALSE
            AND NOT EXISTS (
              SELECT 1 FROM wallet_transactions wt 
              WHERE wt.reference_payment_id = payments.id AND COALESCE(wt.is_reversal, FALSE) = TRUE
            )
        `, [original.reference_id]);

        const totalPaid = parseFloat(paymentsRes.rows[0].total_paid || 0);
        const totalCharges = parseFloat(se.total_charges || 0);

        // If it's fully paid, it's completed. Otherwise, revert to pending.
        const newStatus = (totalPaid >= totalCharges && totalCharges > 0) ? 'completed' : 'pending';

        // Apply new status
        await client.query(`UPDATE service_entries SET status = $1, updated_at = NOW() WHERE id = $2`, [newStatus, original.reference_id]);

        if (se.token_id) {
          await client.query(`UPDATE tokens SET status = $1, updated_at = NOW() WHERE token_id = $2`, [newStatus, se.token_id]);
          
          // Emit socket events to update the dashboard instantly
          const io = req.app.get('io');
          if (io) {
            io.emit('tokenUpdate', { tokenId: se.token_id, status: newStatus });
            if (se.centre_id) {
              io.to(`centre_${se.centre_id}`).emit(`tokenUpdate:${se.centre_id}`, { tokenId: se.token_id, status: newStatus });
            }
          }
        }
      }
      // ====================================================================
    }

    // Audit logging
    const auditDetails = `Corrected txn #${original.id} (${original.category}): ₹${parseFloat(original.amount).toFixed(2)} → ₹${finalAmount.toFixed(2)} | Wallet: ${original.wallet_id} → ${finalWalletId} | Reason: ${reason}${original.reference_id ? ` | Entry #${original.reference_id}` : ''}`;
    
    await client.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) 
       VALUES ($1, $2, $3, $4, NOW())`,
      ['Transaction Corrected', user.username, auditDetails, original.centre_id]
    );

    await logActivity({
      centre_id: original.centre_id,
      related_type: 'transaction',
      related_id: transactionId,
      action: 'Transaction Corrected',
      description: auditDetails,
      performed_by: user.id,
      performed_by_role: user.role
    });

    await client.query('COMMIT');
    scheduleUpiMatch(); // link UPI payments to this save (PUT /transactions/:id/correct)

    console.log(`✅ Correction successful. New transaction ID: ${newTx.rows[0].id}`);

    const walletWarnings = await negativeWallets(client, [original.wallet_id, finalWalletId]).catch(() => []);
    res.json({
      success: true,
      message: 'Transaction corrected successfully',
      new_transaction_id: newTx.rows[0].id,
      correction_group_id: correctionGroupId,
      walletWarnings,
    });

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Correction error:', err);
    res.status(400).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ========== CAMPAIGN AND TOKEN ROUTES ==========

// Get Campaign Token History (includes expired campaigns)
router.get('/tokens/history', authenticateToken, async (req, res) => {
  const { centreId } = req.query;
  const userRole = req.user.role;
  const userId = req.user.id;

  const client = await pool.connect();
  try {
    let query = `
      SELECT t.id, t.token_id, t.centre_id, t.customer_name, t.phone, t.category_id, 
             t.subcategory_id, t.campaign_id, t.status, t.staff_id, t.created_by, t.type, 
             t.created_at, c.name AS centre_name, s.name AS service_name, 
             sc.name AS subcategory_name, cmp.name AS campaign_name, 
             cmp.start_date AS campaign_start_date, cmp.end_date AS campaign_end_date,
             st.name AS staff_name, st2.name AS created_by_name
      FROM tokens t
      JOIN centres c ON t.centre_id = c.id
      LEFT JOIN services s ON t.category_id = s.id
      LEFT JOIN subcategories sc ON t.subcategory_id = sc.id
      LEFT JOIN campaigns cmp ON t.campaign_id = cmp.id
      LEFT JOIN staff st ON t.staff_id::integer = st.id
      LEFT JOIN staff st2 ON t.created_by::integer = st2.id
      WHERE t.type = 'campaign'
    `;
    const queryParams = [];

    if (userRole !== 'superadmin') {
      query += ` AND t.centre_id IN (
        SELECT c.id 
        FROM centres c
        LEFT JOIN staff s ON s.centre_id = c.id
        WHERE c.admin_id = $${queryParams.length + 1} OR s.id = $${queryParams.length + 1}
      )`;
      queryParams.push(parseInt(userId));
      
      if (centreId) {
        query += ` AND t.centre_id = $${queryParams.length + 1}`;
        queryParams.push(parseInt(centreId));
      }
    } else {
      if (centreId) {
        query += ` AND t.centre_id = $${queryParams.length + 1}`;
        queryParams.push(parseInt(centreId));
      }
    }

    query += ` ORDER BY t.created_at DESC`;

    console.log('servicemanagement.js: Fetching campaign history with query:', query, 'params:', queryParams);
    const result = await client.query(query, queryParams);
    const tokens = result.rows.map(row => ({
      id: row.id,
      tokenId: row.token_id,
      centreId: row.centre_id,
      centreName: row.centre_name,
      customerName: row.customer_name,
      phone: row.phone,
      categoryId: row.category_id,
      serviceName: row.service_name,
      subcategoryId: row.subcategory_id,
      subcategoryName: row.subcategory_name,
      campaignId: row.campaign_id,
      campaignName: row.campaign_name,
      campaignStartDate: row.campaign_start_date,
      campaignEndDate: row.campaign_end_date,
      status: row.status,
      staffId: row.staff_id,
      staffName: row.staff_name,
      createdBy: row.created_by,
      createdByName: row.created_by_name,
      type: row.type,
      createdAt: row.created_at.toISOString(),
    }));

    console.log('servicemanagement.js: Fetched campaign history:', JSON.stringify(tokens, null, 2));
    res.json(tokens);
  } catch (err) {
    console.error('servicemanagement.js: Error fetching campaign history:', err);
    res.status(500).json({ error: 'Failed to fetch campaign history: ' + err.message });
  } finally {
    client.release();
  }
});

// Get Active Tokens (excludes expired campaign tokens)
router.get('/tokens', authenticateToken, async (req, res) => {
  // The staff app sends `centre_id`; older callers send `centreId` — accept both.
  // scope=mine (staff dashboard): only tokens assigned to me or unassigned.
  const { status, scope } = req.query;
  const centreId = req.query.centreId || req.query.centre_id;
  const userRole = req.user.role;
  const userId = req.user.id;

  const client = await pool.connect();
  try {
    let query = `
      SELECT t.id, t.token_id, t.centre_id, t.customer_name, t.phone, t.category_id, 
             t.subcategory_id, t.campaign_id, t.status, t.staff_id, t.created_by, t.type, 
             t.created_at, c.name AS centre_name, s.name AS service_name, 
             sc.name AS subcategory_name, cmp.name AS campaign_name, st.name AS staff_name,
             st2.name AS created_by_name,
             st_track.id AS tracking_id
      FROM tokens t
      JOIN centres c ON t.centre_id = c.id
      LEFT JOIN services s ON t.category_id = s.id
      LEFT JOIN subcategories sc ON t.subcategory_id = sc.id
      LEFT JOIN campaigns cmp ON t.campaign_id = cmp.id
      LEFT JOIN staff st ON t.staff_id::integer = st.id
      LEFT JOIN staff st2 ON t.created_by::integer = st2.id
      -- LATERAL + LIMIT 1: one row per token (a token with several entries/tracking
      -- rows used to be returned several times)
      LEFT JOIN LATERAL (
        SELECT trk.id
        FROM service_entries se
        JOIN service_tracking trk ON trk.service_entry_id = se.id
        WHERE se.token_id = t.token_id
        ORDER BY trk.updated_at DESC
        LIMIT 1
      ) st_track ON TRUE
    `;
    const queryParams = [];
    const conditions = [];

    if (userRole !== 'superadmin') {
      conditions.push(`t.centre_id IN (
        SELECT c.id 
        FROM centres c
        LEFT JOIN staff s ON s.centre_id = c.id
        WHERE c.admin_id = $${queryParams.length + 1} OR s.id = $${queryParams.length + 1}
      )`);
      queryParams.push(parseInt(userId));
      
      if (centreId) {
        conditions.push(`t.centre_id = $${queryParams.length + 1}`);
        queryParams.push(parseInt(centreId));
      }
    } else {
      if (centreId) {
        conditions.push(`t.centre_id = $${queryParams.length + 1}`);
        queryParams.push(parseInt(centreId));
      }
    }

    if (status && status !== 'all') {
      conditions.push(`t.status = $${queryParams.length + 1}`);
      queryParams.push(status);
    }

    if (scope === 'mine') {
      conditions.push(`(t.staff_id IS NULL OR t.staff_id::text IN ('', 'null', $${queryParams.length + 1}))`);
      queryParams.push(String(userId));
    }

    // Year archive: that year's tokens; the current year also keeps older ones still open
    const yr = yearScopeSql('t.created_at', req.query.year, queryParams.length + 1, "t.status NOT IN ('completed', 'cancelled')");
    if (yr.sql) { conditions.push(yr.sql.slice(' AND '.length)); queryParams.push(...yr.values); }

    conditions.push(`(
      t.type = 'normal'
      OR (
        t.type = 'campaign' 
        AND CURRENT_DATE BETWEEN cmp.start_date AND cmp.end_date
      )
    )`);

    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(' AND ')}`;
    }

    query += ` ORDER BY t.created_at DESC`;

    const result = await client.query(query, queryParams);
    const tokens = result.rows.map(row => ({
      id: row.id,
      tokenId: row.token_id,
      centreId: row.centre_id,
      centreName: row.centre_name,
      customerName: row.customer_name,
      phone: row.phone,
      categoryId: row.category_id,
      serviceName: row.service_name,
      subcategoryId: row.subcategory_id,
      subcategoryName: row.subcategory_name,
      campaignId: row.campaign_id,
      campaignName: row.campaign_name,
      status: row.status,
      staffId: row.staff_id,
      staffName: row.staff_name,
      createdBy: row.created_by,
      createdByName: row.created_by_name,
      type: row.type,
      createdAt: row.created_at.toISOString(),
      trackingId: row.tracking_id,
    }));

    res.json(tokens);
  } catch (err) {
    console.error('servicemanagement.js: Error fetching tokens:', err);
    res.status(500).json({ error: 'Failed to fetch tokens: ' + err.message });
  } finally {
    client.release();
  }
});

// GET /api/servicemanagement/campaigns
router.get('/campaigns', authenticateToken, async (req, res) => {
  const { centre_id } = req.query;

  try {
    let query = `
      SELECT c.*, s.name AS service_name, ct.name AS centre_name,
             (SELECT COUNT(*) FROM tokens t WHERE t.campaign_id = c.id) AS tokens_generated,
             UPPER(LEFT(REGEXP_REPLACE(c.name, '[^a-zA-Z0-9]', '', 'g'), 5)) AS campaign_code
      FROM campaigns c
      LEFT JOIN services s ON c.service_id = s.id
      LEFT JOIN centres ct ON c.centre_id = ct.id
    `;
    const values = [];
    if (req.user.role !== 'superadmin') {
      query += ` WHERE c.centre_id = $1`;
      values.push(req.user.centre_id);
    } else if (centre_id && centre_id !== 'all') {
      query += ` WHERE c.centre_id = $1`;
      values.push(centre_id);
    }
    query += ` ORDER BY c.created_at DESC`;

    const result = await pool.query(query, values);
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching campaigns:', err);
    res.status(500).json({ error: 'Failed to fetch campaigns: ' + err.message });
  }
});

// GET /api/servicemanagement/campaigns/active
router.get('/campaigns/active', authenticateToken, async (req, res) => {
  const { centre_id } = req.query;

  try {
    let query = `
      SELECT c.*, s.name AS service_name, ct.name AS centre_name,
             (SELECT COUNT(*) FROM tokens t WHERE t.campaign_id = c.id) AS tokens_generated,
             UPPER(LEFT(REGEXP_REPLACE(c.name, '[^a-zA-Z0-9]', '', 'g'), 5)) AS campaign_code
      FROM campaigns c
      LEFT JOIN services s ON c.service_id = s.id
      LEFT JOIN centres ct ON c.centre_id = ct.id
      WHERE CURRENT_DATE BETWEEN c.start_date AND c.end_date
    `;
    const values = [];
    if (req.user.role !== 'superadmin') {
      query += ` AND c.centre_id = $1`;
      values.push(req.user.centre_id);
    } else if (centre_id && centre_id !== 'all') {
      query += ` AND c.centre_id = $1`;
      values.push(centre_id);
    }
    query += ` ORDER BY c.created_at DESC`;

    const result = await pool.query(query, values);
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching active campaigns:', err);
    res.status(500).json({ error: 'Failed to fetch active campaigns: ' + err.message });
  }
});

// GET /api/servicemanagement/campaigns/reports
router.get('/campaigns/reports', authenticateToken, async (req, res) => {
  const { centre_id, start_date, end_date, status } = req.query;

  try {
    let query = `
      SELECT c.id, c.name AS campaign_name, s.name AS service_name, 
             ct.name AS centre_name, c.start_date, c.end_date, c.target_tokens,
             (SELECT COUNT(*) FROM tokens t WHERE t.campaign_id = c.id) AS tokens_generated,
             CASE
               WHEN c.end_date < CURRENT_DATE THEN 'completed'
               WHEN c.start_date <= CURRENT_DATE AND c.end_date >= CURRENT_DATE THEN 'active'
               ELSE 'upcoming'
             END AS status
      FROM campaigns c
      LEFT JOIN services s ON c.service_id = s.id
      LEFT JOIN centres ct ON c.centre_id = ct.id
    `;
    const values = [];
    let conditions = [];

    if (req.user.role !== 'superadmin') {
      conditions.push(`c.centre_id = $${values.length + 1}`);
      values.push(req.user.centre_id);
    } else if (centre_id && centre_id !== 'all') {
      conditions.push(`c.centre_id = $${values.length + 1}`);
      values.push(centre_id);
    }

    if (start_date) {
      conditions.push(`c.start_date >= $${values.length + 1}`);
      values.push(start_date);
    }

    if (end_date) {
      conditions.push(`c.end_date <= $${values.length + 1}`);
      values.push(end_date);
    }

    if (status && status !== 'all') {
      conditions.push(`(
        CASE
          WHEN c.end_date < CURRENT_DATE THEN 'completed'
          WHEN c.start_date <= CURRENT_DATE AND c.end_date >= CURRENT_DATE THEN 'active'
          ELSE 'upcoming'
        END) = $${values.length + 1}`);
      values.push(status);
    }

    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(' AND ')}`;
    }

    query += ` ORDER BY c.created_at DESC`;

    const result = await pool.query(query, values);
    res.json(result.rows);
  } catch (err) {
    console.error('Error generating campaign reports:', err);
    res.status(500).json({ error: 'Failed to generate campaign reports: ' + err.message });
  }
});

// ========== CAMPAIGN STATISTICS (CHARTS) ==========

router.get('/campaigns/stats', authenticateToken, async (req, res) => {
  const client = await pool.connect();
  try {
    const { centre_id, campaign_id, live_only, campaign_state } = req.query;
    const userRole = req.user.role;
    const userId = req.user.id;

    // Determine centre filter
    let targetCentreId = null;
    if (userRole === 'staff') {
      targetCentreId = req.user.centre_id;
    } else if (userRole === 'admin') {
      targetCentreId = req.user.centre_id;
    } else if (userRole === 'superadmin' && centre_id) {
      targetCentreId = parseInt(centre_id);
    }

    if (!targetCentreId && (userRole === 'admin' || userRole === 'staff')) {
      return res.status(400).json({ error: 'Centre ID is required for this role' });
    }

    // Base query for tokens (campaign type only)
    let tokenQuery = `
      SELECT 
        t.token_id,
        t.status AS token_status,
        t.staff_id,
        t.created_at,
        t.campaign_id,
        se.id AS service_entry_id,
        se.status AS service_status,
        st.name AS staff_name
      FROM tokens t
      LEFT JOIN service_entries se ON se.token_id = t.token_id
      LEFT JOIN staff st ON st.id = t.staff_id::integer
      WHERE t.type = 'campaign'
    `;
    const queryParams = [];
    let idx = 1;

    if (targetCentreId) {
      tokenQuery += ` AND t.centre_id = $${idx++}`;
      queryParams.push(targetCentreId);
    }
    if (campaign_id) {
      // accepts one id or a comma-separated list (a campaign created for several centres has one id per centre)
      const campaignIds = String(campaign_id).split(',').map((v) => parseInt(v, 10)).filter((v) => !isNaN(v));
      if (campaignIds.length > 0) {
        tokenQuery += ` AND t.campaign_id = ANY($${idx++}::int[])`;
        queryParams.push(campaignIds);
      }
    }
    // live_only=1 -> only campaigns that are running today
    if (live_only === '1' || live_only === 'true' || campaign_state === 'live') {
      tokenQuery += ` AND t.campaign_id IN (SELECT id FROM campaigns WHERE start_date <= CURRENT_DATE AND end_date >= CURRENT_DATE)`;
    } else if (campaign_state === 'ended') {
      // campaign_state=ended -> only campaigns whose end date has passed
      tokenQuery += ` AND t.campaign_id IN (SELECT id FROM campaigns WHERE end_date < CURRENT_DATE)`;
    }

    const tokensResult = await client.query(tokenQuery, queryParams);
    const tokens = tokensResult.rows;

    // 1️⃣ Staff contributions
    const staffMap = new Map();
    tokens.forEach(token => {
      const staffId = token.staff_id ? parseInt(token.staff_id) : null;
      if (!staffId) return;

      if (!staffMap.has(staffId)) {
        staffMap.set(staffId, {
          staff_id: staffId,
          staff_name: token.staff_name || `Staff ${staffId}`,
          total_tokens: 0,
          completed_tokens: 0,
          pending_tokens: 0,
          in_progress_tokens: 0,
        });
      }
      const staff = staffMap.get(staffId);
      staff.total_tokens++;

      const finalStatus = token.service_status || token.token_status;
      if (finalStatus === 'completed') staff.completed_tokens++;
      else if (finalStatus === 'pending') staff.pending_tokens++;
      else if (finalStatus === 'in-progress' || finalStatus === 'processed') staff.in_progress_tokens++;
    });
    const staffContributions = Array.from(staffMap.values());

    // 2️⃣ Status summary
    let statusSummary = {
      pending: 0,
      processed: 0,
      completed: 0,
      in_progress: 0,
    };
    tokens.forEach(token => {
      const status = token.service_status || token.token_status;
      if (status === 'pending') statusSummary.pending++;
      else if (status === 'processed') statusSummary.processed++;
      else if (status === 'completed') statusSummary.completed++;
      else if (status === 'in-progress') statusSummary.in_progress++;
    });

    // 3️⃣ Campaign performance
    const campaignMap = new Map();
    for (const token of tokens) {
      const cid = token.campaign_id;
      if (!cid) continue;
      if (!campaignMap.has(cid)) {
        // Fetch campaign name if not already known
        const campRes = await client.query(`SELECT name FROM campaigns WHERE id = $1`, [cid]);
        campaignMap.set(cid, {
          campaign_id: cid,
          campaign_name: campRes.rows[0]?.name || `Campaign ${cid}`,
          total_tokens: 0,
          completed_tokens: 0,
        });
      }
      const camp = campaignMap.get(cid);
      camp.total_tokens++;
      const finalStatus = token.service_status || token.token_status;
      if (finalStatus === 'completed') camp.completed_tokens++;
    }
    const campaignSummary = Array.from(campaignMap.values()).map(c => ({
      ...c,
      completion_rate: c.total_tokens ? (c.completed_tokens / c.total_tokens) * 100 : 0,
    }));

    res.json({
      staff_contributions: staffContributions,
      status_summary: statusSummary,
      campaign_summary: campaignSummary,
      total_tokens: tokens.length,
    });
  } catch (err) {
    console.error('❌ Campaign stats error:', err);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// GET /api/servicemanagement/campaign-tokens/table
router.get('/campaign-tokens/table', authenticateToken, async (req, res) => {
  const { page = 1, limit = 20, from, to, status, centre_id, campaign_id, search, staff_id, live_only, campaign_state } = req.query;
  const client = await pool.connect();
  try {
    let centreId = req.user.centre_id;
    if (req.user.role === 'superadmin' && centre_id) centreId = parseInt(centre_id);
    if (!centreId && req.user.role !== 'superadmin') return res.status(400).json({ error: 'Centre ID required' });

    const offset = (parseInt(page) - 1) * parseInt(limit);
    const values = [];
    let idx = 1;
    let whereClause = `t.type = 'campaign' AND t.centre_id = $${idx++}`;
    values.push(centreId);

    if (from) {
      whereClause += ` AND t.created_at >= $${idx++}`;
      values.push(`${from} 00:00:00`);
    }
    if (to) {
      whereClause += ` AND t.created_at <= $${idx++}`;
      values.push(`${to} 23:59:59`);
    }
    if (status && status !== 'all') {
      whereClause += ` AND COALESCE(se.status, t.status) = $${idx++}`;
      values.push(status);
    }
    if (campaign_id && campaign_id !== 'all') {
      whereClause += ` AND t.campaign_id = $${idx++}`;
      values.push(parseInt(campaign_id));
    }
    if (staff_id && staff_id !== 'all') {
      whereClause += ` AND t.staff_id = $${idx++}`;
      values.push(staff_id.toString());
    }
    // live_only=1 -> only tokens of campaigns that are running today
    if (live_only === '1' || live_only === 'true' || campaign_state === 'live') {
      whereClause += ` AND c.start_date <= CURRENT_DATE AND c.end_date >= CURRENT_DATE`;
    } else if (campaign_state === 'ended') {
      whereClause += ` AND c.end_date < CURRENT_DATE`;
    }

    // --- ADD THIS NEW SEARCH BLOCK ---
    if (search && search.trim() !== '') {
      whereClause += ` AND (
        t.token_id ILIKE $${idx} OR 
        t.customer_name ILIKE $${idx} OR 
        t.phone ILIKE $${idx} OR 
        c.name ILIKE $${idx} OR 
        staff.name ILIKE $${idx}
      )`;
      values.push(`%${search.trim()}%`);
      idx++;
    }
    // ---------------------------------

    const countQuery = `SELECT COUNT(*) FROM tokens t LEFT JOIN campaigns c ON t.campaign_id = c.id LEFT JOIN staff ON staff.id::integer = t.staff_id LEFT JOIN service_entries se ON t.token_id = se.token_id WHERE ${whereClause}`;
    const countRes = await client.query(countQuery, values);
    const total = parseInt(countRes.rows[0].count);

    const dataQuery = `
      SELECT
        t.id, t.token_id, t.customer_name, t.phone, t.status AS token_status,
        t.created_at, t.campaign_id, c.name AS campaign_name,
        se.id AS service_entry_id, se.status AS service_status,
        st.id AS tracking_id, st.progress, st.application_number,
        s.name AS service_name, sc.name AS subcategory_name,
        staff.name AS staff_name
      FROM tokens t
      LEFT JOIN campaigns c ON t.campaign_id = c.id
      LEFT JOIN service_entries se ON se.token_id = t.token_id
      LEFT JOIN service_tracking st ON st.service_entry_id = se.id
      LEFT JOIN services s ON se.category_id = s.id
      LEFT JOIN subcategories sc ON se.subcategory_id = sc.id
      LEFT JOIN staff ON staff.id::integer = t.staff_id
      WHERE ${whereClause}
      ORDER BY t.created_at ASC
      LIMIT $${idx} OFFSET $${idx+1}
    `;
    values.push(parseInt(limit), offset);
    const result = await client.query(dataQuery, values);
    const tokens = result.rows.map(row => ({
      id: row.id,
      tokenCode: row.token_id,
      customerName: row.customer_name,
      phone: row.phone,
      campaignName: row.campaign_name,
      status: row.service_status || row.token_status,
      created_at: row.created_at,
      serviceEntryId: row.service_entry_id,
      trackingId: row.tracking_id,  // now from st.id
      progress: row.progress,
      applicationNumber: row.application_number,
      serviceName: row.service_name,
      subcategoryName: row.subcategory_name,
      staffName: row.staff_name || 'Unassigned'
    }));

    res.json({ tokens, total, page: parseInt(page), pages: Math.ceil(total / parseInt(limit)) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// GET /api/servicemanagement/staff/campaigns
router.get('/staff/campaigns', authenticateToken, async (req, res) => {
  try {
    const query = `
      SELECT c.*, s.name AS service_name, ct.name AS centre_name,
             (SELECT COUNT(*) FROM tokens t WHERE t.campaign_id = c.id) AS tokens_generated
      FROM campaigns c
      LEFT JOIN services s ON c.service_id = s.id
      LEFT JOIN centres ct ON c.centre_id = ct.id
      WHERE c.centre_id = $1 AND c.start_date <= CURRENT_DATE AND c.end_date >= CURRENT_DATE
      ORDER BY c.created_at DESC
    `;
    const result = await pool.query(query, [req.user.centre_id]);
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching staff campaigns:', err);
    res.status(500).json({ error: 'Failed to fetch staff campaigns: ' + err.message });
  }
});

// GET /api/servicemanagement/staff/campaign-tokens - Staff's campaign tokens with tracking info
router.get('/staff/campaign-tokens', authenticateToken, async (req, res) => {
  const client = await pool.connect();
  
  try {
    // Only staff and admin/superadmin can access
    if (!isStaffLike(req.user.role) && req.user.role !== 'admin' && req.user.role !== 'superadmin') {
      return res.status(403).json({ error: 'Access denied' });
    }

    let centreId = req.user.centre_id;
    
    // For superadmin, allow centre filter
    if (req.user.role === 'superadmin' && req.query.centre_id) {
      centreId = parseInt(req.query.centre_id);
    }
    
    if (!centreId) {
      return res.status(400).json({ error: 'Centre ID required' });
    }

    const query = `
      SELECT 
        t.id AS token_id,
        t.token_id AS token_code,
        t.customer_name,
        t.phone,
        t.status AS token_status,
        t.created_at AS token_created_at,
        t.campaign_id,
        c.name AS campaign_name,
        c.start_date AS campaign_start,
        c.end_date AS campaign_end,
        se.id AS service_entry_id,
        st.id AS tracking_id,
        st.application_number,
        st.status AS service_status,
        st.current_step,
        st.progress,
        st.updated_at AS last_updated,
        s.name AS service_name,
        sc.name AS subcategory_name
      FROM tokens t
      LEFT JOIN campaigns c ON t.campaign_id = c.id
      LEFT JOIN service_entries se ON se.token_id = t.token_id
      LEFT JOIN service_tracking st ON st.service_entry_id = se.id
      LEFT JOIN services s ON se.category_id = s.id
      LEFT JOIN subcategories sc ON se.subcategory_id = sc.id
      WHERE t.type = 'campaign'
        AND t.centre_id = $1
      ORDER BY c.name, t.created_at DESC
    `;
    
    const result = await client.query(query, [centreId]);
    
    // Group by campaign for better frontend display
    const campaignMap = new Map();
    
    for (const row of result.rows) {
      const campaignId = row.campaign_id;
      if (!campaignMap.has(campaignId)) {
        campaignMap.set(campaignId, {
          campaign_id: campaignId,
          campaign_name: row.campaign_name,
          campaign_start: row.campaign_start,
          campaign_end: row.campaign_end,
          tokens: []
        });
      }
      
      campaignMap.get(campaignId).tokens.push({
        token_id: row.token_id,
        token_code: row.token_code,
        customer_name: row.customer_name,
        phone: row.phone,
        token_status: row.token_status,
        token_created_at: row.token_created_at,
        service_entry_id: row.service_entry_id,
        tracking_id: row.tracking_id,
        application_number: row.application_number,
        service_status: row.service_status,
        current_step: row.current_step,
        progress: row.progress,
        last_updated: row.last_updated,
        service_name: row.service_name,
        subcategory_name: row.subcategory_name
      });
    }
    
    res.json({
      campaigns: Array.from(campaignMap.values()),
      total_tokens: result.rows.length
    });
    
  } catch (err) {
    console.error('Error fetching staff campaign tokens:', err);
    res.status(500).json({ error: 'Failed to fetch campaign tokens: ' + err.message });
  } finally {
    client.release();
  }
});

// GET /api/servicemanagement/staff
router.get('/staff', authenticateToken, async (req, res) => {
  const { centre_id } = req.query;

  try {
    // Salary and personal details only for admin/superadmin: staff and supervisors
    // use this list for names (pickers, notes, tokens, Service Logs)
    const fullDetails = ['admin', 'superadmin'].includes(req.user.role);
    let query = `
      SELECT id, username, name, role, department, email, phone,
             status, join_date, photo, employee_id, employment_type,
             reports_to${fullDetails ? ', salary, dob, gender, emergency_contact, emergency_relationship' : ''}
      FROM staff
    `;
    const values = [];
    const where = [];
    if (req.user.role !== 'superadmin') {
      values.push(req.user.centre_id);
      where.push(`centre_id = $${values.length}`);
    } else if (centre_id) {
      values.push(centre_id);
      where.push(`centre_id = $${values.length}`);
    }
    // On Leave / Terminated staff are left out of pickers unless asked for.
    if (req.query.include_inactive !== '1') where.push(activeStaffSql());
    if (where.length) query += ` WHERE ${where.join(' AND ')}`;
    query += ` ORDER BY id`;

    const result = await pool.query(query, values);
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching staff:', err);
    res.status(500).json({ error: 'Failed to fetch staff: ' + err.message });
  }
});

// GET /api/servicemanagement/tokens/:tokenId
router.get('/tokens/:tokenId', authenticateToken, async (req, res) => {
  const { tokenId } = req.params;
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT t.*, c.name AS centre_name, s.name AS service_name, sc.name AS subcategory_name, cmp.name AS campaign_name,
              st.name AS staff_name, st2.name AS created_by_name
       FROM tokens t
       JOIN centres c ON t.centre_id = c.id
       LEFT JOIN services s ON t.category_id = s.id
       LEFT JOIN subcategories sc ON t.subcategory_id = sc.id
       LEFT JOIN campaigns cmp ON t.campaign_id = cmp.id
       LEFT JOIN staff st ON t.staff_id::integer = st.id
       LEFT JOIN staff st2 ON t.created_by::integer = st2.id
       WHERE t.token_id = $1`,
      [tokenId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Token not found' });
    }
    if (req.user.role !== 'superadmin' && result.rows[0].centre_id !== req.user.centre_id) {
      return res.status(403).json({ error: 'Unauthorized to access this token' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Error fetching token:', err);
    res.status(500).json({ error: 'Failed to fetch token: ' + err.message });
  } finally {
    client.release();
  }
});

// Generate unique token ID
const generateTokenId = async (db, centreId) => {
  const result = await db.query(
    'SELECT COUNT(*) as count FROM tokens WHERE centre_id = $1 AND created_at::date = CURRENT_DATE',
    [centreId]
  );
  const count = parseInt(result.rows[0].count) + 1;
    return `TKN-${centreId}-${todayIST().replace(/-/g, '')}-${count.toString().padStart(2, '0')}`;
};

// Generate campaign-specific token ID
const generateCampaignTokenId = async (db, campaignId, centreId) => {
  const campaignResult = await db.query(
    'SELECT name, start_date FROM campaigns WHERE id = $1',
    [campaignId]
  );
  
  if (campaignResult.rows.length === 0) {
    throw new Error('Campaign not found');
  }
  
  const campaign = campaignResult.rows[0];
  
  const campaignCode = campaign.name
    .replace(/[^a-zA-Z0-9]/g, '')
    .substring(0, 5)
    .toUpperCase();
  
  const countResult = await db.query(
    'SELECT COUNT(*) as count FROM tokens WHERE campaign_id = $1',
    [campaignId]
  );
  
  const count = parseInt(countResult.rows[0].count) + 1;
  
  return `${campaignCode}-${centreId}-${count.toString().padStart(3, '0')}`;
};

// Create Token
router.post('/tokens', authenticateToken, async (req, res) => {
  const { customerName, phone, categoryId, subcategoryId, campaignId, centreId, type } = req.body;
  const staffId = req.user.id;
  const userRole = req.user.role;

  console.log('servicemanagement.js: Received token creation request:', JSON.stringify(req.body, null, 2));

  const errors = [];
  if (!customerName || customerName.trim().length < 2) {
    errors.push('Customer name is required and must be at least 2 characters');
  }
  if (!phone || !/^\d{10}$/.test(phone)) {
    errors.push('Valid 10-digit phone number is required');
  }
  if (userRole !== 'admin' && (!centreId || isNaN(parseInt(centreId)))) {
    errors.push('Valid centre ID is required for non-admin users');
  }
  if (categoryId && isNaN(parseInt(categoryId))) {
    errors.push('Valid category ID is required');
  }
  if (subcategoryId && isNaN(parseInt(subcategoryId))) {
    errors.push('Valid subcategory ID is required');
  }
  if (!type || !['normal', 'campaign'].includes(type)) {
    errors.push('Type is required and must be either "normal" or "campaign"');
  }
  
  if (type === 'campaign') {
    if (!campaignId) {
      errors.push('Campaign ID is required for campaign tokens');
    } else {
      const campaignCheck = await pool.query(
        `SELECT id, name, target_tokens, 
                (SELECT COUNT(*) FROM tokens WHERE campaign_id = $1) as tokens_generated,
                start_date, end_date
         FROM campaigns 
         WHERE id = $2 AND centre_id = $3`,
        [parseInt(campaignId), parseInt(campaignId), parseInt(centreId || req.user.centre_id)]
      );
      
      if (campaignCheck.rows.length === 0) {
        errors.push('Campaign not found');
      } else {
        const campaign = campaignCheck.rows[0];
        const today = new Date();
        const startDate = new Date(campaign.start_date);
        const endDate = new Date(campaign.end_date);
        
        if (today < startDate || today > endDate) {
          errors.push('Campaign is not active (outside campaign dates)');
        }
        
        if (parseInt(campaign.tokens_generated) >= parseInt(campaign.target_tokens)) {
          errors.push('Campaign target tokens limit has been reached');
        }
      }
    }
  } else {
    if (campaignId) {
      errors.push('Campaign ID should not be provided for normal tokens');
    }
  }

  if (errors.length > 0) {
    console.log('servicemanagement.js: Validation errors:', errors);
    return res.status(400).json({ error: 'Invalid input', details: errors });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const finalCentreId = userRole === 'admin' ? req.user.centre_id : parseInt(centreId);

    if (userRole !== 'superadmin') {
      const centreResult = await client.query(
        `SELECT c.id 
         FROM centres c
         LEFT JOIN staff s ON s.centre_id = c.id
         WHERE c.id = $1 AND (c.admin_id = $2 OR s.id = $2)`,
        [finalCentreId, parseInt(staffId)]
      );
      if (centreResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'You do not have access to this centre' });
      }
    }

    if (categoryId) {
      const categoryResult = await client.query(
        'SELECT id FROM services WHERE id = $1',
        [parseInt(categoryId)]
      );
      if (categoryResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Invalid category ID' });
      }
    }
    if (subcategoryId) {
      const subResult = await client.query(
        'SELECT id FROM subcategories WHERE id = $1 AND service_id = $2',
        [parseInt(subcategoryId), parseInt(categoryId)]
      );
      if (subResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Invalid subcategory ID' });
      }
    }

    const staffResult = await client.query(
      'SELECT id FROM staff WHERE id = $1',
      [parseInt(staffId)]
    );
    if (staffResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Invalid staff ID' });
    }

    let tokenId;
    if (type === 'campaign') {
      tokenId = await generateCampaignTokenId(client, parseInt(campaignId), finalCentreId);
    } else {
      tokenId = await generateTokenId(client, finalCentreId);
    }

    const result = await client.query(
      `INSERT INTO tokens (
        token_id, centre_id, customer_name, phone, category_id, subcategory_id, campaign_id, status, staff_id, created_by, type, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, $9, $10, CURRENT_TIMESTAMP)
      RETURNING id, token_id, centre_id, customer_name, phone, category_id, subcategory_id, campaign_id, status, staff_id, created_by, type, created_at`,
      [
        tokenId,
        finalCentreId,
        customerName.trim(),
        phone.trim(),
        categoryId ? parseInt(categoryId) : null,
        subcategoryId ? parseInt(subcategoryId) : null,
        type === 'campaign' ? parseInt(campaignId) : null,
        'pending',
        staffId.toString(),
        type
      ]
    );

    const token = result.rows[0];

    if (type === 'normal') {
      io.to(`centre_${finalCentreId}`).emit('newToken', {
        token_id: token.token_id,
        centre_id: token.centre_id,
        message: `New token ${token.token_id} created for ${token.customer_name}`,
      });
    }

    await client.query('COMMIT');
    console.log('servicemanagement.js: Token created:', JSON.stringify(token, null, 2));

    // Send WhatsApp Notification (Non-blocking)
    sendTokenNotification({
      customerName: token.customer_name,
      phone: token.phone,
      tokenNumber: token.token_id,
      status: token.status,
      assignedStaff: 'Waiting for Assignment',
      centreId: token.centre_id
    }).catch(err => console.error('WhatsApp notification failed:', err));

    res.status(201).json({ message: 'Token created successfully', token });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('servicemanagement.js: Error creating token:', err);
    res.status(500).json({ error: 'Failed to create token: ' + err.message });
  } finally {
    client.release();
  }
});

// POST /api/servicemanagement/campaigns
router.post('/campaigns', authenticateToken, async (req, res) => {
  const { name, description, service_id, start_date, end_date, centre_id, target_tokens } = req.body;

  const client = await pool.connect();
  try {
    if (!name || !service_id || !start_date || !end_date || !centre_id || target_tokens == null) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    await client.query('BEGIN');

    const serviceQuery = `SELECT id FROM services WHERE id = $1`;
    const serviceResult = await client.query(serviceQuery, [service_id]);
    if (serviceResult.rows.length === 0) {
      return res.status(404).json({ error: 'Service not found' });
    }

    let finalCentreId = centre_id;
    if (req.user.role !== 'superadmin') {
      finalCentreId = req.user.centre_id;
    } else {
      const centreQuery = `SELECT id FROM centres WHERE id = $1`;
      const centreResult = await client.query(centreQuery, [centre_id]);
      if (centreResult.rows.length === 0) {
        return res.status(404).json({ error: 'Centre not found' });
      }
    }

    const campaignQuery = `
      INSERT INTO campaigns (name, description, service_id, start_date, end_date, centre_id, target_tokens, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
      RETURNING *
    `;
    const campaignResult = await client.query(campaignQuery, [
      name,
      description || null,
      service_id,
      start_date,
      end_date,
      finalCentreId,
      target_tokens
    ]);

    await client.query('COMMIT');
    res.status(201).json(campaignResult.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error creating campaign:', err);
    res.status(500).json({ error: 'Failed to create campaign: ' + err.message });
  } finally {
    client.release();
  }
});

// PUT /api/servicemanagement/tokens/:tokenId/cancel
router.put('/tokens/:tokenId/cancel', authenticateToken, async (req, res) => {
  const { tokenId } = req.params;
  const { reason } = req.body;
  const client = await pool.connect();

  try {
    // Get token details
    const tokenRes = await client.query(
      `SELECT * FROM tokens WHERE token_id = $1`,
      [tokenId]
    );
    if (tokenRes.rows.length === 0) {
      return res.status(404).json({ error: 'Token not found' });
    }
    const token = tokenRes.rows[0];
    const centreId = token.centre_id;

    // Authorization check
    const user = req.user;
    let isAuthorised = false;
    if (user.role === 'superadmin') isAuthorised = true;
    else if (user.role === 'admin' && centreId === user.centre_id) isAuthorised = true;
    else if (isStaffLike(user.role) && centreId === user.centre_id) isAuthorised = true;

    if (!isAuthorised) {
      return res.status(403).json({ error: 'Not authorised to cancel this token' });
    }

    // Prevent cancelling completed or already cancelled tokens
    if (token.status === 'completed') {
      return res.status(400).json({ error: 'Cannot cancel a completed token' });
    }
    if (token.status === 'cancelled') {
      return res.status(400).json({ error: 'Token already cancelled' });
    }

    await client.query('BEGIN');

    // Update token status
    await client.query(
      `UPDATE tokens SET status = 'cancelled', cancelled_reason = $1, updated_at = NOW() WHERE token_id = $2`,
      [reason || null, tokenId]
    );

    // Optionally cancel associated service entry
    await client.query(
      `UPDATE service_entries 
       SET status = 'cancelled', updated_at = NOW() 
       WHERE token_id = $1 AND status NOT IN ('completed', 'cancelled')`,
      [tokenId]
    );

    // Audit log
    await client.query(
      `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      ['Token Cancelled', user.username, `Token ${tokenId} cancelled. Reason: ${reason || 'Not provided'}`, centreId]
    );

    await client.query('COMMIT');

    // Emit socket event if available
    const io = req.app.get('io');
    if (io) {
      io.to(`centre_${centreId}`).emit('tokenCancelled', { tokenId, reason });
    }

    // 🔥 CRM NOTIFICATION ENGINE (Notify the assigned staff member)
    try {
      // If the token was assigned to a staff member, and that staff member isn't the one cancelling it
      if (token.staff_id && parseInt(token.staff_id) !== req.user.id) {
        await notificationService.createBulkNotifications({
          recipientStaffIds: [token.staff_id],
          senderStaffId: req.user.id,
          centreId: centreId,
          relatedEntityType: 'token',
          relatedEntityId: token.id,
          type: 'system',
          category: 'operations',
          title: '❌ Token Cancelled',
          message: `Token ${tokenId} assigned to you has been cancelled.`,
          priority: 'normal',
          metadata: {
            'Token': tokenId,
            'Customer': token.customer_name,
            'Reason': reason || 'No reason provided'
          }
        });
      }
    } catch (notifErr) {
      console.error("Non-fatal: Failed to send token cancellation notification:", notifErr);
    }
    // =================================================================

    res.json({ success: true, message: 'Token cancelled successfully' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error cancelling token:', err);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// Assign or Reassign Staff to Token
router.put('/token/:tokenId/assign', authenticateToken, async (req, res) => {
  const { tokenId } = req.params;
  const { staffId } = req.body;
  const userRole = req.user.role;
  const userId = req.user.id;

  console.log('servicemanagement.js: Received token assignment request:', { tokenId, staffId });

  const errors = [];
  if (!staffId || isNaN(parseInt(staffId))) {
    errors.push('Valid staff ID is required');
  }

  if (errors.length > 0) {
    console.log('servicemanagement.js: Validation errors:', errors);
    return res.status(400).json({ error: 'Invalid input', details: errors });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const tokenResult = await client.query(
      'SELECT * FROM tokens WHERE token_id = $1',
      [tokenId]
    );
    
    if (tokenResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: `Token ${tokenId} not found` });
    }

    const token = tokenResult.rows[0];

    // NEW: Ensure staff can only assign tokens from their own centre
    if (userRole === 'staff' && token.centre_id !== req.user.centre_id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'You can only assign tokens within your own centre' });
    }
    
    if (token.status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Token is not in pending status' });
    }

    if (userRole === 'admin') {
      const centreResult = await client.query(
        `SELECT c.id 
         FROM centres c
         WHERE c.id = $1 AND c.admin_id = $2`,
        [token.centre_id, parseInt(userId)]
      );
      if (centreResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'You do not have access to this centre' });
      }
    }

    const staffResult = await client.query(
      'SELECT id, name FROM staff WHERE id = $1 AND centre_id = $2',
      [parseInt(staffId), token.centre_id]
    );
    if (staffResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Assigned staff does not belong to this centre' });
    }

    await client.query(
      'UPDATE tokens SET staff_id = $1, updated_at = CURRENT_TIMESTAMP WHERE token_id = $2',
      [staffId.toString(), tokenId]
    );

    await client.query('COMMIT');
    console.log('servicemanagement.js: Token assigned/reassigned:', { tokenId, staffId });

    const staffName = staffResult.rows[0].name || 'Staff';
    io.to(`centre_${token.centre_id}`).emit('tokenReassigned', {
      token_id: tokenId,
      staff_id: staffId,
      staff_name: staffName,
      message: `Token ${tokenId} reassigned to ${staffName}`,
    });

    // 🔥 CRM NOTIFICATION ENGINE (Notify the assigned staff member)
    try {
      // Don't notify the staff if they are assigning it to themselves
      if (parseInt(staffId) !== req.user.id) {
        await notificationService.createBulkNotifications({
          recipientStaffIds: [staffId], // Ping the specific staff member
          senderStaffId: req.user.id,
          centreId: token.centre_id,
          relatedEntityType: 'token',
          relatedEntityId: token.id, // The numeric DB id
          type: 'service_assigned',
          category: 'operations',
          title: '🎟️ Token Assigned',
          message: `You have been assigned Token ${tokenId} for ${token.customer_name}.`,
          priority: 'high',
          metadata: {
            'Token': tokenId,
            'Customer': token.customer_name,
            'Phone': token.phone || 'N/A'
          }
        });
      }
    } catch (notifErr) {
      console.error("Non-fatal: Failed to send token assignment notification:", notifErr);
    }
    // =================================================================

    // Send WhatsApp Notification for Assignment (Non-blocking)
    sendTokenNotification({
      customerName: token.customer_name,
      phone: token.phone,
      tokenNumber: tokenId,
      status: token.status,
      assignedStaff: staffName,
      centreId: token.centre_id
    }).catch(err => console.error('WhatsApp assignment notification failed:', err));

    res.json({ message: 'Token assigned successfully' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('servicemanagement.js: Error assigning token:', err);
    res.status(500).json({ error: 'Failed to assign token: ' + err.message });
  } finally {
    client.release();
  }
});

// PUT /api/servicemanagement/token/:tokenId/status
router.put('/token/:tokenId/status', authenticateToken, async (req, res) => {
  const { tokenId } = req.params;
  const { status } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const validStatuses = ['pending', 'in-progress', 'processed', 'completed'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    
    // Updated query to fetch data needed for WhatsApp
    const tokenCheck = await client.query(`
      SELECT t.centre_id, t.customer_name, t.phone, s.name AS staff_name
      FROM tokens t
      LEFT JOIN staff s ON t.staff_id::integer = s.id
      WHERE t.token_id = $1
    `, [tokenId]);

    if (tokenCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Token not found' });
    }
    
    const tokenData = tokenCheck.rows[0];

    if (req.user.role !== 'superadmin' && tokenData.centre_id !== req.user.centre_id) {
      return res.status(403).json({ error: 'Unauthorized to update this token' });
    }
    
    await client.query('UPDATE tokens SET status = $1, updated_at = NOW() WHERE token_id = $2', [status, tokenId]);
    
    await client.query(
      'INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at) VALUES ($1, $2, $3, $4, NOW())',
      ['Token Status Updated', req.user.username, `Updated token ${tokenId} to ${status}`, tokenData.centre_id]
    );
    
    io.to(`centre_${tokenData.centre_id}`).emit(`tokenUpdate:${tokenData.centre_id}`, { tokenId, status });
    console.log('servicemanagement.js: Emitted tokenUpdate:', { tokenId, status, centreId: tokenData.centre_id });
    
    await client.query('COMMIT');

    // Send WhatsApp Notification for Status Update (Non-blocking)
    sendTokenNotification({
      customerName: tokenData.customer_name,
      phone: tokenData.phone,
      tokenNumber: tokenId,
      status: status,
      assignedStaff: tokenData.staff_name || 'Waiting for Assignment',
      centreId: tokenData.centre_id
    }).catch(err => console.error('WhatsApp status notification failed:', err));

    res.json({ message: 'Token status updated successfully' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('servicemanagement.js: Error updating token status:', err);
    res.status(500).json({ error: 'Failed to update token status: ' + err.message });
  } finally {
    client.release();
  }
});

// PUT /api/servicemanagement/campaigns/:id
router.put('/campaigns/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { name, description, service_id, start_date, end_date, centre_id, target_tokens } = req.body;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const campaignQuery = `SELECT id, centre_id FROM campaigns WHERE id = $1`;
    const campaignResult = await client.query(campaignQuery, [id]);
    if (campaignResult.rows.length === 0) {
      return res.status(404).json({ error: 'Campaign not found' });
    }

    if (req.user.role !== 'superadmin' && campaignResult.rows[0].centre_id !== req.user.centre_id) {
      return res.status(403).json({ error: 'Campaign does not belong to your centre' });
    }

    const serviceQuery = `SELECT id FROM services WHERE id = $1`;
    const serviceResult = await client.query(serviceQuery, [service_id]);
    if (serviceResult.rows.length === 0) {
      return res.status(404).json({ error: 'Service not found' });
    }

    let finalCentreId = centre_id;
    if (req.user.role !== 'superadmin') {
      finalCentreId = req.user.centre_id;
    } else {
      const centreQuery = `SELECT id FROM centres WHERE id = $1`;
      const centreResult = await client.query(centreQuery, [centre_id]);
      if (centreResult.rows.length === 0) {
        return res.status(404).json({ error: 'Centre not found' });
      }
    }

    const updateQuery = `
      UPDATE campaigns
      SET name = COALESCE($1, name),
          description = $2,
          service_id = COALESCE($3, service_id),
          start_date = COALESCE($4, start_date),
          end_date = COALESCE($5, end_date),
          centre_id = COALESCE($6, centre_id),
          target_tokens = COALESCE($7, target_tokens),
          updated_at = NOW()
      WHERE id = $8
      RETURNING *
    `;
    const updateResult = await client.query(updateQuery, [
      name,
      description,
      service_id,
      start_date,
      end_date,
      finalCentreId,
      target_tokens,
      id
    ]);

    await client.query('COMMIT');
    res.status(200).json(updateResult.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error updating campaign:', err);
    res.status(500).json({ error: 'Failed to update campaign: ' + err.message });
  } finally {
    client.release();
  }
});

// DELETE /api/servicemanagement/campaigns/:id
router.delete('/campaigns/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const campaignQuery = `SELECT id, centre_id FROM campaigns WHERE id = $1`;
    const campaignResult = await client.query(campaignQuery, [id]);
    if (campaignResult.rows.length === 0) {
      return res.status(404).json({ error: 'Campaign not found' });
    }

    if (req.user.role !== 'superadmin' && campaignResult.rows[0].centre_id !== req.user.centre_id) {
      return res.status(403).json({ error: 'Campaign does not belong to your centre' });
    }

    await client.query(`DELETE FROM tokens WHERE campaign_id = $1`, [id]);
    await client.query(`DELETE FROM campaigns WHERE id = $1`, [id]);

    await client.query('COMMIT');
    res.status(200).json({ message: 'Campaign deleted successfully' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error deleting campaign:', err);
    res.status(500).json({ error: 'Failed to delete campaign: ' + err.message });
  } finally {
    client.release();
  }
});

// DELETE /api/servicemanagement/tokens/:tokenId
router.delete('/tokens/:tokenId', authenticateToken, async (req, res) => {
  const { tokenId } = req.params;
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');
    
    const tokenCheck = await client.query(
      'SELECT type FROM tokens WHERE token_id = $1',
      [tokenId]
    );
    
    if (tokenCheck.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Token not found' });
    }
    
    if (tokenCheck.rows[0].type === 'campaign') {
      await client.query('ROLLBACK');
      return res.status(400).json({ 
        error: 'Campaign tokens cannot be deleted as they serve as booking records' 
      });
    }
    
    await client.query('DELETE FROM tokens WHERE token_id = $1', [tokenId]);
    
    await client.query('COMMIT');
    res.json({ message: 'Token deleted successfully' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error deleting token:', err);
    res.status(500).json({ error: 'Failed to delete token: ' + err.message });
  } finally {
    client.release();
  }
});

// ========== PENDING PAYMENTS ==========

// GET /api/servicemanagement/pending-payments
router.get("/pending-payments", authenticateToken, async (req, res) => {
  const { from, to } = req.query;
  const client = await pool.connect();

  try {
    const { role, id: userId, centre_id } = req.user;
    const { centreId: queryCentreId } = req.query;

    let CentreId = centre_id;

    if (role === "superadmin" && queryCentreId) {
      CentreId = Number(queryCentreId);
    }

    if ((role === "admin" || role === "superadmin") && !CentreId) {
      return res.status(400).json({ error: "centreId is required" });
    }

    let conditions = [];
    let values = [];
    let idx = 1;

    // ?scope=centre: a supervisor's Accounts view lists the whole centre;
    // their own Pending Payments page (no scope) still lists only theirs
    const centreWide = role === "supervisor" && req.query.scope === "centre";

    if (isStaffLike(role) && !centreWide) {
      conditions.push(`se.staff_id = $${idx++}`);
      values.push(userId);
    }

    if (role === "admin" || role === "superadmin" || centreWide) {
      conditions.push(`st.centre_id = $${idx++}`);
      values.push(CentreId);
    }

    if (from) {
      conditions.push(`se.created_at >= $${idx++}`);
      values.push(`${from} 00:00:00`);
    }

    if (to) {
      conditions.push(`se.created_at <= $${idx++}`);
      values.push(`${to} 23:59:59`);
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const query = `
      SELECT
        se.id AS service_entry_id,
        se.customer_name,
        se.phone AS customer_phone,
        se.total_charges,
        se.created_at,
        st.id AS staff_id,         -- 🔥 Guaranteed Staff ID
        st.name AS staff_name,     -- 🔥 Guaranteed Staff Name
        s.name AS service_name,
        sc.name AS subcategory_name,

        COALESCE(
          SUM(CASE WHEN p.status = 'received' THEN p.amount ELSE 0 END),
          0
        ) AS paid_amount,

        se.total_charges -
        COALESCE(
          SUM(CASE WHEN p.status = 'received' THEN p.amount ELSE 0 END),
          0
        ) AS pending_amount,

        COALESCE(
          json_agg(
            json_build_object(
              'id', p.id,
              'wallet_id', p.wallet_id,
              'wallet_name', w.name,
              'amount', p.amount,
              'status', p.status,
              'created_at', p.created_at
            )
            ORDER BY p.created_at DESC NULLS LAST
          ) FILTER (WHERE p.id IS NOT NULL AND p.status = 'received'),  -- 🔥 STATUS CHECK ADDED HERE
          '[]'
        ) AS payment_history

      FROM service_entries se
      JOIN staff st ON st.id = se.staff_id
      LEFT JOIN services s ON s.id = se.category_id
      LEFT JOIN subcategories sc ON sc.id = se.subcategory_id

      LEFT JOIN payments p 
        ON p.service_entry_id = se.id
        AND COALESCE(p.is_reversal, FALSE) = FALSE
        AND NOT EXISTS (
          SELECT 1 FROM wallet_transactions wt 
          WHERE wt.reference_payment_id = p.id AND COALESCE(wt.is_reversal, FALSE) = TRUE
        )

      LEFT JOIN wallets w 
        ON w.id = p.wallet_id

      ${whereClause}

      GROUP BY
        se.id,
        se.customer_name,
        se.phone,
        se.total_charges,
        se.created_at,
        st.id,                     -- 🔥 Group by Staff ID
        st.name,                   -- 🔥 Group by Staff Name
        s.name,
        sc.name

      HAVING
        se.total_charges >
        COALESCE(
          SUM(CASE WHEN p.status = 'received' THEN p.amount ELSE 0 END),
          0
        )

      ORDER BY pending_amount DESC
    `;

    const { rows } = await client.query(query, values);
    res.json(rows);

  } catch (err) {
    console.error("❌ Pending payments error:", err);
    res.status(500).json({ error: err.message || "Failed to fetch pending payments" });
  } finally {
    client.release();
  }
});

// Receive pending payment (CREDIT ONLY)
router.post("/pending-payments/:id/receive-payment", authenticateToken, async (req, res) => {
  const client = await pool.connect();

  try {
    const serviceEntryId = req.params.id;
    const { wallet_id, amount } = req.body;

    if (!wallet_id || !amount || Number(amount) <= 0) {
      return res.status(400).json({
        error: "wallet_id and valid amount are required"
      });
    }

    await client.query("BEGIN");

    // lock the entry: a double tap waits here, then finds nothing pending
    const serviceRes = await client.query(
      `SELECT se.id, se.total_charges, se.staff_id, st.centre_id
       FROM service_entries se
       JOIN staff st ON st.id = se.staff_id
       WHERE se.id = $1
       FOR UPDATE OF se`,
      [serviceEntryId]
    );
    if (serviceRes.rows.length === 0) throw httpErr(404, "Service entry not found");
    // Staff collect only their own customers' payments; admin, superadmin and
    // supervisor collect any in their centre (the money still counts for that staff member)
    if (req.user.role === "staff" && Number(serviceRes.rows[0].staff_id) !== Number(req.user.id)) {
      throw httpErr(403, "You can only collect payments for your own service entries");
    }

    const entryCentreId = serviceRes.rows[0].centre_id;
    if (req.user.role !== "superadmin" && Number(entryCentreId) !== Number(req.user.centre_id)) {
      throw httpErr(403, "This service entry belongs to another centre");
    }
    await assertOwnWallets(client, [wallet_id], entryCentreId);

    const paidRes = await client.query(
      `SELECT COALESCE(SUM(amount), 0) AS paid
       FROM payments
       WHERE service_entry_id = $1
         AND status = 'received'
         AND COALESCE(is_reversal, FALSE) = FALSE
         AND NOT EXISTS (
           SELECT 1 FROM wallet_transactions wt
           WHERE wt.reference_payment_id = payments.id AND COALESCE(wt.is_reversal, FALSE) = TRUE
         )`,
      [serviceEntryId]
    );
    const pendingNow =
      Math.round((Number(serviceRes.rows[0].total_charges) - Number(paidRes.rows[0].paid)) * 100) / 100;
    if (pendingNow <= 0) throw httpErr(409, "This payment has already been collected");
    if (Number(amount) > pendingNow + 0.009) {
      throw httpErr(400, `Only ₹${pendingNow} is pending on this service`);
    }

    const groupId = crypto.randomUUID();

    const paymentRes = await client.query(
      `
      INSERT INTO payments (
        service_entry_id,
        wallet_id,
        amount,
        status,
        correction_group_id,
        original_payment_id,
        created_at
      )
      VALUES ($1, $2, $3, 'received', $4, NULL, NOW())
      RETURNING id
      `,
      [serviceEntryId, wallet_id, amount, groupId]
    );

    const paymentId = paymentRes.rows[0].id;

    // 🔥 FIXED: Fetch token_id, total_charges, and centre_id to evaluate completion
    const serviceEntryResult = await client.query(`
      SELECT se.team_id, se.staff_id, se.token_id, se.total_charges, st.centre_id
      FROM service_entries se
      LEFT JOIN staff st ON se.staff_id = st.id
      WHERE se.id = $1
    `, [serviceEntryId]);

    const serviceEntry = serviceEntryResult.rows[0];
    const resolvedTeamId = serviceEntry.team_id;
    // The money counts for the staff member who did the service, whoever collects it
    const ownerStaffId = serviceEntry.staff_id || req.user.id;
    const collectedForOther = Number(ownerStaffId) !== Number(req.user.id);
    let collectorName = null;
    if (collectedForOther) {
      const c = await client.query("SELECT name FROM staff WHERE id = $1", [req.user.id]);
      collectorName = c.rows[0]?.name || null;
    }

    await client.query(
      `UPDATE payments SET original_payment_id = $1 WHERE id = $1`,
      [paymentId]
    );

    // Who collected it (payments.collected_by, migration 2026-11-26). Inside a
    // savepoint so a database without that column yet still saves the payment.
    await client.query("SAVEPOINT collected_by");
    try {
      await client.query("UPDATE payments SET collected_by = $1 WHERE id = $2", [req.user.id, paymentId]);
      await client.query("RELEASE SAVEPOINT collected_by");
    } catch (e) {
      await client.query("ROLLBACK TO SAVEPOINT collected_by");
      console.warn("payments.collected_by not saved (run migrations/2026-11-26-payment-collected-by.sql):", e.message);
    }

    await client.query(
      `UPDATE wallets SET balance = balance + $1 WHERE id = $2`,
      [amount, wallet_id]
    );

    await client.query(
      `
      INSERT INTO wallet_transactions (
        wallet_id,
        staff_id,
        type,
        amount,
        description,
        category,
        reference_id,
        reference_type,
        correction_group_id,
        reference_payment_id,
        team_id,
        created_at
      )
      VALUES ($1, $2, 'credit', $3, $4, 'Service Payment', $5, 'payment', $6, $7, $8, NOW())
      `,
      [
        wallet_id,
        ownerStaffId,
        amount,
        `Pending payment collected for service #${serviceEntryId}${collectorName ? ` (collected by ${collectorName})` : ""}`,
        serviceEntryId,
        groupId,
        paymentId,
        resolvedTeamId
      ]
    );

    // ====================================================================
    // 🔥 NEW: CHECK IF FULLY PAID AND CLOSE THE LOOP
    // ====================================================================
    
    // 1. Calculate total received payments for this entry
    const paymentsRes = await client.query(`
      SELECT SUM(amount) as total_paid
      FROM payments
      WHERE service_entry_id = $1
        AND status = 'received'
        AND COALESCE(is_reversal, FALSE) = FALSE
        AND NOT EXISTS (
          SELECT 1 FROM wallet_transactions wt 
          WHERE wt.reference_payment_id = payments.id AND COALESCE(wt.is_reversal, FALSE) = TRUE
        )
    `, [serviceEntryId]);
    
    const totalPaid = parseFloat(paymentsRes.rows[0].total_paid || 0);
    const totalCharges = parseFloat(serviceEntry.total_charges || 0);

    // 2. If fully paid, mark everything as completed
    if (totalPaid >= totalCharges && totalCharges > 0) {
      
      // Update Service Entry
      await client.query(`UPDATE service_entries SET status = 'completed', updated_at = NOW() WHERE id = $1`, [serviceEntryId]);

      // Update Token & Emit WebSocket events
      if (serviceEntry.token_id) {
        await client.query(`UPDATE tokens SET status = 'completed', updated_at = NOW() WHERE token_id = $1`, [serviceEntry.token_id]);
        
        // Notify the frontend instantly
        io.emit('tokenUpdate', { tokenId: serviceEntry.token_id, status: 'completed' });
        if (serviceEntry.centre_id) {
          io.to(`centre_${serviceEntry.centre_id}`).emit(`tokenUpdate:${serviceEntry.centre_id}`, { tokenId: serviceEntry.token_id, status: 'completed' });
        }
      }
    }
    // ====================================================================
    await client.query("COMMIT");
    scheduleUpiMatch(); // link UPI payments to this save (receive-payment)

    // 🔥 NOTIFICATION ENGINE TRIGGER (Notify Admins of collected payment)
    try {
      // Admins and supervisors of this centre, plus the staff member whose
      // customer paid; never the person who collected it
      const adminsRes = await client.query(
        `SELECT id FROM staff
         WHERE centre_id = $1 AND role IN ('admin', 'superadmin', 'supervisor')
           AND LOWER(COALESCE(status, 'active')) = 'active'`,
        [serviceEntry.centre_id] // Uses the centre_id we grabbed earlier
      );
      const adminIds = [...new Set([...adminsRes.rows.map(r => r.id), Number(ownerStaffId)])]
        .filter((id) => Number(id) !== Number(req.user.id));

      // Only notify if someone other than the admin is collecting it, or if you just want general alerts
      if (adminIds.length > 0) {
        // Fetch the service name to make the notification look nice
        const sNameRes = await client.query(`SELECT s.name FROM services s JOIN service_entries se ON se.category_id = s.id WHERE se.id = $1`, [serviceEntryId]);
        const serviceName = sNameRes.rows[0]?.name || 'a service';

        await notificationService.createBulkNotifications({
          recipientStaffIds: adminIds,
          senderStaffId: req.user.id, // The staff member who collected the money

          relatedEntityType: 'payment',
          relatedEntityId: paymentId,

          type: 'payment',
          category: 'finance',
          title: '💰 Payment Collected',
          message: `A pending payment was successfully collected.`,
          priority: 'normal',
          metadata: {
            'Amount': `₹${amount}`,
            'Service': serviceName,
            'Status': (totalPaid >= totalCharges && totalCharges > 0) ? 'Fully Paid' : 'Partially Paid'
          }
        });
      }
    } catch (notifErr) {
      console.error("Non-fatal: Failed to send payment collection notification:", notifErr);
    }
    // ====================================================================

    res.json({
      success: true,
      message: "Pending payment collected successfully"
    });

  } catch (err) {
    await client.query("ROLLBACK");
    console.error("❌ Receive payment error:", err);
    res.status(err.status || 500).json({
      error: err.message || "Failed to receive payment"
    });
  } finally {
    client.release();
  }
});

// GET /api/servicemanagement/payment-receipt/:paymentId - for admin or superadmin to view in the notification panel
router.get("/payment-receipt/:paymentId", authenticateToken, async (req, res) => {
  const client = await pool.connect();
  
  try {
    const { paymentId } = req.params;
    
    const query = `
      SELECT 
        p.id AS payment_id,
        p.amount AS amount_collected,
        p.status AS payment_status,
        p.created_at AS payment_date,
        se.id AS service_entry_id,
        se.customer_name,
        se.phone AS customer_phone,
        se.total_charges AS total_bill,
        s.name AS service_name,
        w.name AS wallet_name,
        COALESCE(cb.name, st.name) AS collected_by_name,
        COALESCE(cb.role, st.role) AS collected_by_role,
        COALESCE(
          (
            SELECT SUM(amount) 
            FROM payments p2 
            WHERE p2.service_entry_id = se.id 
              AND p2.created_at < p.created_at 
              AND p2.status = 'received' 
              AND COALESCE(p2.is_reversal, FALSE) = FALSE
          ), 0
        ) AS previously_paid
      FROM payments p
      JOIN service_entries se ON p.service_entry_id = se.id
      LEFT JOIN services s ON se.category_id = s.id  -- ✅ Removed ::integer cast for safety
      LEFT JOIN wallets w ON p.wallet_id = w.id
      LEFT JOIN wallet_transactions wt ON wt.reference_payment_id = p.id AND wt.type = 'credit'
      LEFT JOIN staff st ON wt.staff_id = st.id
      -- collected_by read through to_jsonb so this works before its migration has run
      LEFT JOIN staff cb ON cb.id = (to_jsonb(p) ->> 'collected_by')::int
      WHERE p.id = $1
      LIMIT 1
    `;
    
    const { rows } = await client.query(query, [paymentId]);
    
    if (rows.length === 0) {
      return res.status(404).json({ error: "Receipt not found in database" });
    }
    
    const data = rows[0];
    const previouslyPaid = parseFloat(data.previously_paid || 0);
    const amountCollected = parseFloat(data.amount_collected || 0);
    const totalBill = parseFloat(data.total_bill || 0);
    const remainingBalance = Math.max(0, totalBill - previouslyPaid - amountCollected);
    
    res.json({
      id: data.payment_id,
      status: remainingBalance <= 0 ? 'fully_paid' : 'partially_paid',
      amountCollected,
      totalBill,
      previouslyPaid,
      remainingBalance,
      date: data.payment_date,
      customer: { name: data.customer_name || 'Walk-in', phone: data.customer_phone || 'N/A' },
      service: { name: data.service_name || 'Service', trackingId: `SRV-${data.service_entry_id}` },
      audit: { 
        collectedBy: data.collected_by_name || 'Unknown', 
        role: data.collected_by_role || 'Staff', 
        wallet: data.wallet_name || 'Unknown Wallet' 
      }
    });

  } catch (err) {
    console.error("❌ Fetch receipt error:", err);
    res.status(500).json({ error: "Failed to fetch payment receipt" });
  } finally {
    client.release();
  }
});

// GET /api/servicemanagement/pending-payments/history
router.get("/pending-payments/history", authenticateToken, async (req, res) => {
  const client = await pool.connect();

  try {
    const { role, id: userId, centre_id: userCentreId } = req.user;
    const { centreId: queryCentreId, from, to } = req.query;

    let CentreId;

    if (role === "superadmin") {
      if (!queryCentreId) {
        return res.status(400).json({ error: "centreId is required for superadmin" });
      }
      CentreId = Number(queryCentreId);
    } else if (role === "admin" || (role === "supervisor" && req.query.scope === "centre")) {
      CentreId = userCentreId;
    } else {
      CentreId = null;
    }
    const centreWide = role === "supervisor" && req.query.scope === "centre";

    let conditions = [];
    let values = [];
    let idx = 1;

    if (isStaffLike(role) && !centreWide) {
      conditions.push(`se.staff_id = $${idx++}`);
      values.push(userId);
    }

    if (role === "admin" || role === "superadmin" || centreWide) {
      conditions.push(`st.centre_id = $${idx++}`);
      values.push(CentreId);
    }

    if (from) {
      conditions.push(`se.created_at::date >= $${idx++}`);
      values.push(from);
    }

    if (to) {
      conditions.push(`se.created_at::date <= $${idx++}`);
      values.push(to);
    }

    // Year archive: cleared payments of the chosen year (utils/dates.js)
    const scopeYear = parseYear(req.query.year);
    if (scopeYear) {
      const { start, end } = yearBounds(scopeYear);
      conditions.push(`se.created_at >= $${idx++}::timestamp AND se.created_at < $${idx++}::timestamp`);
      values.push(start, end);
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const query = `
      SELECT
        se.id AS service_entry_id,
        se.customer_name,
        se.phone AS customer_phone,
        se.total_charges,
        se.created_at,
        se.updated_at,
        st.id AS staff_id,         -- 🔥 Guaranteed Staff ID
        st.name AS staff_name,     -- 🔥 Guaranteed Staff Name
        s.name AS service_name,
        sc.name AS subcategory_name,

        COALESCE(
          SUM(CASE WHEN p.status = 'received' THEN p.amount ELSE 0 END),
          0
        ) AS paid_amount,

        se.total_charges -
        COALESCE(
          SUM(CASE WHEN p.status = 'received' THEN p.amount ELSE 0 END),
          0
        ) AS pending_amount,

        COUNT(p.id) AS payment_count,

        COALESCE(
          json_agg(
            json_build_object(
              'id', p.id,
              'wallet_name', w.name,
              'amount', p.amount,
              'status', p.status,
              'created_at', p.created_at
            )
            ORDER BY p.created_at DESC NULLS LAST
          ) FILTER (WHERE p.id IS NOT NULL AND p.status = 'received'),  -- 🔥 STATUS CHECK ADDED HERE
          '[]'
        ) AS payment_history

      FROM service_entries se
      JOIN staff st ON st.id = se.staff_id
      LEFT JOIN services s ON s.id = se.category_id
      LEFT JOIN subcategories sc ON sc.id = se.subcategory_id

      LEFT JOIN payments p 
        ON p.service_entry_id = se.id
        AND COALESCE(p.is_reversal, FALSE) = FALSE
        AND NOT EXISTS (
          SELECT 1 FROM wallet_transactions wt 
          WHERE wt.reference_payment_id = p.id AND COALESCE(wt.is_reversal, FALSE) = TRUE
        )

      LEFT JOIN wallets w 
        ON w.id = p.wallet_id

      ${whereClause}

      GROUP BY
        se.id,
        se.customer_name,
        se.phone,
        se.total_charges,
        se.created_at,
        se.updated_at,
        st.id,                     -- 🔥 Group by Staff ID
        st.name,                   -- 🔥 Group by Staff Name
        s.name,
        sc.name

      HAVING
        -- fully paid
        se.total_charges <= COALESCE(
          SUM(CASE WHEN p.status = 'received' THEN p.amount ELSE 0 END),
          0
        )
        -- AND had multiple payments (was pending before)
        AND COUNT(p.id) > 1

      ORDER BY se.updated_at DESC
    `;

    const { rows } = await client.query(query, values);
    res.json(rows);

  } catch (err) {
    console.error("❌ Pending payments history error:", err);
    res.status(500).json({
      error: err.message || "Failed to fetch pending payments history"
    });
  } finally {
    client.release();
  }
});

router.post("/pending-payments/:id/send-whatsapp",
  authenticateToken,
  async (req, res) => {
    const { id } = req.params;

    const client = await pool.connect();

    try {
      /* =====================================================
         1️⃣ ACCESS VALIDATION
      ===================================================== */
      const accessCheck = await client.query(
        `
        SELECT 
          st.centre_id,
          se.staff_id
        FROM service_entries se
        JOIN staff st
          ON st.id = se.staff_id
        WHERE se.id = $1
        `,
        [id]
      );

      if (accessCheck.rows.length === 0) {
        return res.status(404).json({
          error: "Service entry not found",
        });
      }

      const access = accessCheck.rows[0];

      // Staff → only own entries
      if (
        isStaffLike(req.user.role) &&
        Number(access.staff_id) !== Number(req.user.id)
      ) {
        return res.status(403).json({
          error: "Unauthorized",
        });
      }

      // Admin → only own centre
      if (
        req.user.role === "admin" &&
        Number(access.centre_id) !== Number(req.user.centre_id)
      ) {
        return res.status(403).json({
          error: "Unauthorized",
        });
      }

      /* =====================================================
         2️⃣ FETCH PAYMENT DETAILS
      ===================================================== */
      const result = await client.query(
        `
        SELECT 
          se.id,
          se.customer_name,
          se.phone,
          se.total_charges,

          s.name AS service_name,
          sc.name AS subcategory_name,

          COALESCE(
            SUM(
              CASE 
                WHEN p.status = 'received'
                THEN p.amount
                ELSE 0
              END
            ),
            0
          ) AS paid_amount

        FROM service_entries se

        LEFT JOIN services s
          ON se.category_id::integer = s.id

        LEFT JOIN subcategories sc
          ON se.subcategory_id::integer = sc.id

        LEFT JOIN payments p 
          ON p.service_entry_id = se.id
          AND COALESCE(p.is_reversal, FALSE) = FALSE
          AND NOT EXISTS (
            SELECT 1
            FROM wallet_transactions wt
            WHERE wt.reference_payment_id = p.id
              AND COALESCE(wt.is_reversal, FALSE) = TRUE
          )

        WHERE se.id = $1

        GROUP BY
          se.id,
          s.name,
          sc.name
        `,
        [id]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          error: "Service entry not found",
        });
      }

      const entry = result.rows[0];

      /* =====================================================
         3️⃣ CALCULATE PENDING
      ===================================================== */
      const pendingAmount =
        Number(entry.total_charges) - Number(entry.paid_amount);

      if (pendingAmount <= 0) {
        return res.status(400).json({
          error: "No pending payment",
        });
      }

      /* =====================================================
         4️⃣ SEND WHATSAPP
      ===================================================== */
      const whatsappResult =
        await sendPendingPaymentWhatsApp({
          customerName: entry.customer_name,
          serviceName: entry.service_name,
          subcategoryName: entry.subcategory_name,
          pendingAmount,
          dueDate: new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }),
          phone: entry.phone,
          centreId: access.centre_id
        });

      if (!whatsappResult.success) {
        return res.status(500).json({
          error: whatsappResult.error || "Failed to send WhatsApp",
        });
      }

      /* =====================================================
         5️⃣ AUDIT LOG
      ===================================================== */
      await client.query(
        `
        INSERT INTO audit_logs (
          action,
          performed_by,
          details,
          centre_id,
          created_at
        )
        VALUES ($1, $2, $3, $4, NOW())
        `,
        [
          "Pending Payment WhatsApp",
          req.user.username,
          `Sent pending payment WhatsApp to ${entry.customer_name}`,
          access.centre_id || null,
        ]
      );

      /* =====================================================
         6️⃣ RESPONSE
      ===================================================== */
      res.json({
        success: true,
        message: "WhatsApp message sent successfully",
        data: whatsappResult.data,
      });

    } catch (err) {
      console.error("❌ Pending payment WhatsApp error:", err);

      res.status(500).json({
        error: err.message || "Failed to send WhatsApp message",
      });

    } finally {
      client.release();
    }
  }
);

// ========== CUSTOMER ONLINE WORK BOOKING ==========

// GET /api/servicemanagement/customer-services/:id
router.get('/customer-services/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;

  try {
    const result = await pool.query(
      `SELECT cs.*, 
              c.name AS customer_name, 
              c.primary_phone AS phone,
              c.email AS email
       FROM customer_services cs
       JOIN customers c ON cs.customer_id = c.id
       WHERE cs.id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Customer service not found' });
    }

    res.json(result.rows[0]);

  } catch (err) {
    console.error('Error fetching customer service:', err);
    res.status(500).json({ error: 'Failed to fetch customer service' });
  }
});

// GET /api/servicemanagement/customer-services
router.get('/customer-services', authenticateToken, async (req, res) => {
  const { status, staff_id } = req.query;

  try {
    let query = `
      SELECT cs.*, 
             c.name AS customer_name, 
             c.primary_phone AS phone,
             c.email AS email,
             rc.name AS requested_centre_name,
             hc.name AS handling_centre_name
      FROM customer_services cs
      JOIN customers c ON cs.customer_id = c.id
      LEFT JOIN centres rc ON rc.id = cs.requested_centre_id
      LEFT JOIN centres hc ON hc.id = cs.handling_centre_id
      WHERE 1=1
    `;

    const values = [];
    let paramIndex = 1;

    // Strict booking mode: staff only see bookings for their centre or "any centre".
    if (req.user.role !== 'superadmin' && req.user.centre_id && (await getBookingMode()) === BOOKING_MODES.STRICT) {
      query += ` AND (cs.requested_centre_id IS NULL OR cs.requested_centre_id = $${paramIndex++})`;
      values.push(req.user.centre_id);
    }

    if (status) {
      query += ` AND cs.status = $${paramIndex++}`;
      values.push(status);
    }

    if (staff_id) {
      query += ` AND cs.assigned_staff_id = $${paramIndex++}`;
      values.push(staff_id);
    }

    query += ` ORDER BY cs.applied_at DESC`;

    const result = await pool.query(query, values);
    res.json(result.rows);

  } catch (err) {
    console.error('Error fetching customer services:', err);
    res.status(500).json({ error: 'Failed to fetch customer services' });
  }
});

// PUT /api/servicemanagement/customer-services/:id/take
// Body: { confirm_other_centre?: boolean }
// A booking can be made for one centre (requested_centre_id). Depending on the
// organization's booking mode (superadmin setting):
//   shared: staff of another centre get 409 OTHER_CENTRE first and must confirm;
//           the takeover is recorded and the booked centre's admin is notified.
//   strict: only the booked centre's staff can take it (403 CENTRE_ONLY).
// "Any centre" bookings (no requested centre) can be taken by anyone.
router.put('/customer-services/:id/take', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const confirmOtherCentre = req.body?.confirm_other_centre === true;
  const client = await pool.connect();

  try {
    const mode = await getBookingMode();
    const meRes = await client.query(
      `SELECT s.name, s.centre_id, c.name AS centre_name
         FROM staff s LEFT JOIN centres c ON c.id = s.centre_id
        WHERE s.id = $1`,
      [req.user.id]
    );
    const me = meRes.rows[0] || {};
    const myCentreId = me.centre_id ?? null;

    await client.query('BEGIN');

    const bookingRes = await client.query(
      `SELECT cs.id, cs.application_number, cs.requested_centre_id,
              c.name AS requested_centre_name, c.admin_id AS requested_centre_admin_id
         FROM customer_services cs
         LEFT JOIN centres c ON c.id = cs.requested_centre_id
        WHERE cs.id = $1
        FOR UPDATE OF cs`,
      [id]
    );
    const booking = bookingRes.rows[0];
    if (!booking) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Booking not found' });
    }

    const otherCentre =
      booking.requested_centre_id != null && myCentreId != null && Number(booking.requested_centre_id) !== Number(myCentreId);

    if (otherCentre && mode === BOOKING_MODES.STRICT) {
      await client.query('ROLLBACK');
      return res.status(403).json({
        code: 'CENTRE_ONLY',
        requested_centre_name: booking.requested_centre_name,
        error: `This booking is for ${booking.requested_centre_name}. Only that centre can take it.`,
      });
    }
    if (otherCentre && !confirmOtherCentre) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        code: 'OTHER_CENTRE',
        requested_centre_name: booking.requested_centre_name,
        error: `This booking was made for ${booking.requested_centre_name}.`,
      });
    }

    const result = await client.query(
      `UPDATE customer_services
       SET status = 'processing',
           assigned_staff_id = $1,
           taken_at = NOW(),
           handling_centre_id = $3,
           taken_from_other_centre = $4
       WHERE id = $2
       AND status = 'under_review'
       AND assigned_staff_id IS NULL
       RETURNING *`,
      [req.user.id, id, myCentreId, otherCentre]
    );

    if (result.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Already taken by another staff' });
    }

    await client.query('COMMIT');
    // the customer now has business with this centre (used when the portal is per-centre)
    await linkCustomerToCentre(result.rows[0].customer_id, myCentreId, 'booking').catch((e) => console.error('link customer to centre:', e.message));

    if (otherCentre && booking.requested_centre_admin_id) {
      notificationService.createNotification({
        recipientStaffId: booking.requested_centre_admin_id,
        senderStaffId: req.user.id,
        centreId: booking.requested_centre_id,
        relatedEntityType: 'customer_service',
        relatedEntityId: booking.id,
        type: 'booking_taken_by_other_centre',
        category: 'service',
        title: 'Booking taken by another centre',
        message: `${me.name || 'A staff member'} (${me.centre_name || 'another centre'}) took booking ${booking.application_number || '#' + booking.id}, which was made for ${booking.requested_centre_name}.`,
        priority: 'normal',
      }).catch((e) => console.error('Takeover notification failed:', e.message));
    }

    res.json({ message: 'Work assigned successfully', data: result.rows[0] });

  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Error taking customer service:', err);
    res.status(500).json({ error: 'Failed to take work' });
  } finally {
    client.release();
  }
});

export default router;