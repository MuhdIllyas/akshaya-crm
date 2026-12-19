import { dateLabelSql } from "../../utils/bills.js";
import express from 'express';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import pool from '../../db.js';
import { sendSystemMessage } from '../../utils/messageRouter.js';
import { AUTO_TASKS, settleTaskCards, moveAutoTaskCard } from '../../utils/autoTaskChat.js';
import { logActivity } from '../../utils/activityLogger.js';
import { createTask } from '../../services/taskService.js';
import { orgUploadPath } from '../../tenancy/uploads.js';

const router = express.Router();

// Multer setup for document uploads
const uploadDir = 'uploads/service_documents';
const fullUploadPath = path.join(process.cwd(), uploadDir);
if (!fs.existsSync(fullUploadPath)) {
  fs.mkdirSync(fullUploadPath, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, orgUploadPath('service_documents').dir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname);
    cb(null, uniqueSuffix + ext);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|gif|pdf|doc|docx|xls|xlsx|txt/;
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.test(ext)) {
      cb(null, true);
    } else {
      cb(new Error('File type not allowed'));
    }
  },
});

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1];

  if (!token) {
    return res.status(401).json({ error: "Unauthorized - No token provided" });
  }

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) {
      console.error("Token verification error:", err);
      return res.status(403).json({ error: "Invalid or expired token" });
    }

    req.user = user;
    next();
  });
};

// ==================== HELPER FUNCTIONS ====================

// Get conversation for a service entry (creates if missing)
async function getOrCreateServiceConversation(serviceEntryId, serviceName, customerName, createdBy) {
  // Get centre_id from staff associated with the service entry
  const centreRes = await pool.query(
    `SELECT staff.centre_id
     FROM service_entries se
     JOIN staff ON se.staff_id = staff.id
     WHERE se.id = $1`,
    [serviceEntryId]
  );
  const centreId = centreRes.rows[0]?.centre_id;
  if (!centreId) throw new Error('Centre not found for service entry');

  const convRes = await pool.query(
    `SELECT * FROM chat_conversations
     WHERE context_type = 'service_entry' AND context_id = $1`,
    [serviceEntryId]
  );
  if (convRes.rows.length) {
    // Ensure current user is a participant
    await addStaffToConversation(convRes.rows[0].id, createdBy);
    return convRes.rows[0];
  }

  const name = `${serviceName} – ${customerName}`;
  const result = await pool.query(
    `INSERT INTO chat_conversations
     (name, is_group, channel, context_type, context_id, centre_id, created_by, status, created_at)
     VALUES ($1, true, 'internal', 'service_entry', $2, $3, $4, 'active', NOW())
     RETURNING *`,
    [name, serviceEntryId, centreId, createdBy]
  );
  const conversation = result.rows[0];

  // Add the creator as a participant
  await addStaffToConversation(conversation.id, createdBy);

  return conversation;
}

// Add staff to service conversation
async function addStaffToConversation(conversationId, staffId) {
  await pool.query(
    `INSERT INTO chat_participants (conversation_id, staff_id, participant_type, role, joined_at)
     VALUES ($1, $2, 'staff', 'member', NOW())
     ON CONFLICT (conversation_id, staff_id) DO NOTHING`,
    [conversationId, staffId]
  );
}

// Check if user has permission for service action
async function canAccessService(serviceEntryId, userId, userRole) {
  if (userRole === 'superadmin') return true;

  // 1. Anyone (staff OR admin) who is the owner or an added participant can access
  const memberRes = await pool.query(
    `SELECT 1
       FROM service_entries se
      WHERE se.id = $1
        AND (
          se.staff_id = $2
          OR EXISTS (
            SELECT 1 FROM service_participants sp
             WHERE sp.service_entry_id = se.id AND sp.staff_id = $2
          )
        )`,
    [serviceEntryId, userId]
  );
  if (memberRes.rows.length) return true;

  // 2. Admins can access every service belonging to their own centre
  if (userRole === 'admin') {
    const centreRes = await pool.query(
      `SELECT 1
         FROM service_entries se
         JOIN staff owner ON se.staff_id = owner.id
         JOIN staff me    ON me.id = $2
        WHERE se.id = $1
          AND owner.centre_id = me.centre_id`,
      [serviceEntryId, userId]
    );
    if (centreRes.rows.length) return true;
  }

  return false;
}

// Someone an application was assigned to, or who has an open task about it, may look at the
// service and open its chat, also when somebody else made the entry. Nothing more than that.
async function canViewService(serviceEntryId, userId, userRole) {
  if (await canAccessService(serviceEntryId, userId, userRole)) return true;
  const { rows } = await pool.query(
    `SELECT 1 FROM service_tracking WHERE service_entry_id = $1 AND assigned_to = $2
     UNION ALL
     SELECT 1 FROM tasks WHERE related_service_entry_id = $1 AND assigned_to = $2 AND status IN ('pending', 'in_progress')
     LIMIT 1`,
    [serviceEntryId, userId]
  );
  return rows.length > 0;
}

// Roll back an open transaction before sending an early response,
// so the pooled connection is never returned mid-transaction.
async function bail(client, res, status, body) {
  await client.query('ROLLBACK').catch(() => {});
  return res.status(status).json(body);
}

// Errors thrown by createTask() that are the user's fault, not the server's
const TASK_VALIDATION_ERRORS = [
  'Title required',
  'assigned_to required',
  'Assigned staff not found',
  'Staff must belong to the same centre',
  'Permission denied',
];

// ==================== ROUTES ====================

// GET /api/servicecollaboration/:serviceEntryId/participants
router.get('/:serviceEntryId/participants', authenticateToken, async (req, res) => {
  const { serviceEntryId } = req.params;
  try {
    const allowed = await canAccessService(serviceEntryId, req.user.id, req.user.role);
    if (!allowed) {
      return res.status(403).json({ error: 'Not authorized to view participants' });
    }

    const participants = await pool.query(
      `SELECT sp.*, s.name, s.role as staff_role
       FROM service_participants sp
       JOIN staff s ON sp.staff_id = s.id
       WHERE sp.service_entry_id = $1
       ORDER BY sp.role, s.name`,
      [serviceEntryId]
    );

    const ownerRes = await pool.query(
      `SELECT se.staff_id, s.name, s.role
       FROM service_entries se
       JOIN staff s ON se.staff_id = s.id
       WHERE se.id = $1`,
      [serviceEntryId]
    );
    const owner = ownerRes.rows[0];
    const ownerExists = participants.rows.some(p => p.staff_id === owner?.staff_id);
    if (owner && !ownerExists) {
      participants.rows.unshift({
        service_entry_id: parseInt(serviceEntryId),
        staff_id: owner.staff_id,
        role: 'owner',
        added_by: null,
        added_at: null,
        name: owner.name,
        staff_role: owner.role,
      });
    }
    res.json(participants.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch participants' });
  }
});

// POST /api/servicecollaboration/:serviceEntryId/participants
router.post('/:serviceEntryId/participants', authenticateToken, async (req, res) => {
  const { serviceEntryId } = req.params;
  const { staffId, role = 'collaborator' } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Get service owner and centre details
    const ownerRes = await client.query(
      `SELECT se.staff_id, s.centre_id
       FROM service_entries se
       JOIN staff s ON se.staff_id = s.id
       WHERE se.id = $1`,
      [serviceEntryId]
    );
    if (!ownerRes.rows.length) {
      return bail(client, res, 404, { error: 'Service not found' });
    }
    const service = ownerRes.rows[0];
    const isOwner = service.staff_id === req.user.id;
    const isAdmin = req.user.role === 'admin' && service.centre_id === req.user.centre_id;
    const isSuperadmin = req.user.role === 'superadmin';
    if (!isOwner && !isAdmin && !isSuperadmin) {
      return bail(client, res, 403, { error: 'Not authorized to add participants' });
    }

    // Check if staff exists and is in same centre (if not superadmin)
    const staffRes = await client.query(
      `SELECT name, centre_id FROM staff WHERE id = $1`,
      [staffId]
    );
    if (!staffRes.rows.length) {
      return bail(client, res, 400, { error: 'Staff not found' });
    }
    const staff = staffRes.rows[0];
    if (!isSuperadmin && staff.centre_id !== service.centre_id) {
      return bail(client, res, 400, { error: 'Staff must belong to the same centre' });
    }

    // Insert into service_participants
    await client.query(
      `INSERT INTO service_participants (service_entry_id, staff_id, role, added_by, added_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (service_entry_id, staff_id) DO UPDATE SET role = EXCLUDED.role`,
      [serviceEntryId, staffId, role, req.user.id]
    );

    // Get or create conversation for this service
    const serviceInfo = await client.query(
      `SELECT se.id, s.name as service_name, se.customer_name
       FROM service_entries se
       JOIN services s ON se.category_id = s.id
       WHERE se.id = $1`,
      [serviceEntryId]
    );
    const { service_name, customer_name } = serviceInfo.rows[0];
    const conversation = await getOrCreateServiceConversation(
      serviceEntryId,
      service_name,
      customer_name,
      req.user.id
    );

    await addStaffToConversation(conversation.id, staffId);

    await sendSystemMessage(
      conversation.id,
      `${staff.name} added as ${role} to the service.`,
      req.io
    );

    await logActivity({
      centre_id: service.centre_id,
      related_type: 'service_entry',
      related_id: serviceEntryId,
      action: 'Collaborator Added',
      description: `${staff.name} added as ${role} to service ${service_name}`,
      performed_by: req.user.id,
      performed_by_role: req.user.role
    });

    await client.query('COMMIT');
    res.json({ message: 'Participant added successfully' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(err);
    res.status(500).json({ error: 'Failed to add participant' });
  } finally {
    client.release();
  }
});

// DELETE /api/servicecollaboration/:serviceEntryId/participants/:staffId
router.delete('/:serviceEntryId/participants/:staffId', authenticateToken, async (req, res) => {
  const { serviceEntryId, staffId } = req.params;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Get service owner and centre details
    const ownerRes = await client.query(
      `SELECT se.staff_id, s.centre_id
       FROM service_entries se
       JOIN staff s ON se.staff_id = s.id
       WHERE se.id = $1`,
      [serviceEntryId]
    );
    if (!ownerRes.rows.length) return bail(client, res, 404, { error: 'Service not found' });
    const service = ownerRes.rows[0];
    const isOwner = service.staff_id === req.user.id;
    const isAdmin = req.user.role === 'admin' && service.centre_id === req.user.centre_id;
    const isSuperadmin = req.user.role === 'superadmin';
    if (!isOwner && !isAdmin && !isSuperadmin) {
      return bail(client, res, 403, { error: 'Not authorized to remove participants' });
    }

    await client.query(
      `DELETE FROM service_participants WHERE service_entry_id = $1 AND staff_id = $2`,
      [serviceEntryId, staffId]
    );

    const convRes = await client.query(
      `SELECT id FROM chat_conversations WHERE context_type = 'service_entry' AND context_id = $1`,
      [serviceEntryId]
    );
    if (convRes.rows.length) {
      const staffName = await client.query(`SELECT name FROM staff WHERE id = $1`, [staffId]);
      await sendSystemMessage(
        convRes.rows[0].id,
        `${staffName.rows[0]?.name || 'A staff member'} removed from the service.`,
        req.io
      );
    }

    await client.query('COMMIT');
    res.json({ message: 'Participant removed' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(err);
    res.status(500).json({ error: 'Failed to remove participant' });
  } finally {
    client.release();
  }
});

// GET /api/servicecollaboration/:serviceEntryId/documents
router.get('/:serviceEntryId/documents', authenticateToken, async (req, res) => {
  const { serviceEntryId } = req.params;
  try {
    const allowed = await canAccessService(serviceEntryId, req.user.id, req.user.role);
    if (!allowed) {
      return res.status(403).json({ error: 'Not authorized to view documents' });
    }

    const docs = await pool.query(
      `SELECT * FROM customer_documents
       WHERE service_entry_id = $1 AND is_latest = true
       ORDER BY created_at DESC`,
      [serviceEntryId]
    );
    res.json(docs.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch documents' });
  }
});

// POST /api/servicecollaboration/:serviceEntryId/documents
router.post('/:serviceEntryId/documents', authenticateToken, upload.single('file'), async (req, res) => {
  const { serviceEntryId } = req.params;
  const { document_type, document_name, description, expiry_date, document_number } = req.body;

  // Remove an uploaded file we are not going to keep
  const discardUpload = () => {
    if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
  };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const allowed = await canAccessService(serviceEntryId, req.user.id, req.user.role);
    if (!allowed) {
      discardUpload();
      return bail(client, res, 403, { error: 'Not authorized to upload documents' });
    }

    if (!req.file) {
      return bail(client, res, 400, { error: 'No file uploaded' });
    }

    // Get service details
    const serviceRes = await client.query(
      `SELECT se.id, s.name as service_name, se.customer_name, staff.centre_id
       FROM service_entries se
       JOIN services s ON se.category_id = s.id
       JOIN staff ON se.staff_id = staff.id
       WHERE se.id = $1`,
      [serviceEntryId]
    );
    if (!serviceRes.rows.length) {
      discardUpload();
      return bail(client, res, 404, { error: 'Service not found' });
    }
    const service = serviceRes.rows[0];

    // Insert into customer_documents (with service_entry_id, customer_id left NULL)
    const insertRes = await client.query(
      `INSERT INTO customer_documents
       (scope, service_entry_id, customer_id, document_type, document_name,
        file_url, file_size, mime_type, version, is_latest, status,
        uploaded_by, expiry_date, document_number, created_at)
       VALUES ($1, $2, NULL, $3, $4, $5, $6, $7, 1, true, 'pending',
               $8, $9, $10, NOW())
       RETURNING *`,
      [
        'service',
        serviceEntryId,
        document_type || 'other',
        document_name || req.file.originalname,
        req.file.path,
        req.file.size,
        req.file.mimetype,
        req.user.id,
        expiry_date || null,
        document_number || null
      ]
    );
    const newDoc = insertRes.rows[0];

    // Get conversation
    const conversation = await getOrCreateServiceConversation(
      serviceEntryId,
      service.service_name,
      service.customer_name,
      req.user.id
    );

    await sendSystemMessage(
      conversation.id,
      `📎 Document uploaded: ${newDoc.document_name || req.file.originalname} by ${req.user.username || 'Staff'}.`,
      req.io
    );

    await logActivity({
      centre_id: service.centre_id,
      related_type: 'service_entry',
      related_id: serviceEntryId,
      action: 'Document Uploaded',
      description: `Document ${newDoc.document_name} uploaded for service ${service.service_name}`,
      performed_by: req.user.id,
      performed_by_role: req.user.role
    });

    await client.query('COMMIT');
    res.status(201).json(newDoc);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(err);
    discardUpload();
    res.status(500).json({ error: 'Failed to upload document' });
  } finally {
    client.release();
  }
});

// DELETE /api/servicecollaboration/:serviceEntryId/documents/:docId
router.delete('/:serviceEntryId/documents/:docId', authenticateToken, async (req, res) => {
  const { serviceEntryId, docId } = req.params;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const allowed = await canAccessService(serviceEntryId, req.user.id, req.user.role);
    if (!allowed) {
      return bail(client, res, 403, { error: 'Not authorized to delete documents' });
    }

    const docRes = await client.query(
      `SELECT * FROM customer_documents WHERE id = $1 AND service_entry_id = $2`,
      [docId, serviceEntryId]
    );
    if (!docRes.rows.length) {
      return bail(client, res, 404, { error: 'Document not found' });
    }
    const doc = docRes.rows[0];

    await client.query(
      `UPDATE customer_documents SET is_latest = false WHERE id = $1`,
      [docId]
    );

    const serviceInfo = await client.query(
      `SELECT se.id, s.name as service_name, se.customer_name, staff.centre_id
       FROM service_entries se
       JOIN services s ON se.category_id = s.id
       JOIN staff ON se.staff_id = staff.id
       WHERE se.id = $1`,
      [serviceEntryId]
    );
    const conversation = await getOrCreateServiceConversation(
      serviceEntryId,
      serviceInfo.rows[0].service_name,
      serviceInfo.rows[0].customer_name,
      req.user.id
    );
    await sendSystemMessage(
      conversation.id,
      `🗑️ Document deleted: ${doc.document_name || 'File'}.`,
      req.io
    );

    await client.query('COMMIT');

    // Only remove the file from disk once the database change is committed
    if (doc.file_url && fs.existsSync(doc.file_url)) {
      try {
        fs.unlinkSync(doc.file_url);
      } catch (e) {
        console.error('Non-fatal: could not delete document file:', e.message);
      }
    }

    res.json({ message: 'Document deleted' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(err);
    res.status(500).json({ error: 'Failed to delete document' });
  } finally {
    client.release();
  }
});

// GET /api/servicecollaboration/:serviceEntryId/tasks
router.get('/:serviceEntryId/tasks', authenticateToken, async (req, res) => {
  const { serviceEntryId } = req.params;
  try {
    const allowed = await canAccessService(serviceEntryId, req.user.id, req.user.role);
    if (!allowed) {
      return res.status(403).json({ error: 'Not authorized to view tasks' });
    }

    const tasks = await pool.query(
      `SELECT t.*, s.name as assigned_to_name
       FROM tasks t
       LEFT JOIN staff s ON t.assigned_to = s.id
       WHERE t.related_service_entry_id = $1
       ORDER BY t.created_at DESC`,
      [serviceEntryId]
    );
    res.json(tasks.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch tasks' });
  }
});

// POST /api/servicecollaboration/:serviceEntryId/tasks
// Uses the shared createTask() so service tasks get the same chat bubble,
// notification, calendar entry and activity log as every other task.
router.post('/:serviceEntryId/tasks', authenticateToken, async (req, res) => {
  const { serviceEntryId } = req.params;
  const { title, description, assigned_to, due_date, priority = 'medium' } = req.body;

  try {
    const allowed = await canAccessService(serviceEntryId, req.user.id, req.user.role);
    if (!allowed) {
      return res.status(403).json({ error: 'Not authorized to create tasks' });
    }

    // Get service info including centre_id from the owner
    const serviceRes = await pool.query(
      `SELECT se.id, se.category_id, staff.centre_id, s.name as service_name, se.customer_name
       FROM service_entries se
       JOIN services s ON se.category_id = s.id
       JOIN staff ON se.staff_id = staff.id
       WHERE se.id = $1`,
      [serviceEntryId]
    );
    if (!serviceRes.rows.length) {
      return res.status(404).json({ error: 'Service not found' });
    }
    const service = serviceRes.rows[0];

    // Make sure the service chat exists and the creator is in it,
    // so createTask() posts into this same chat.
    await getOrCreateServiceConversation(
      serviceEntryId,
      service.service_name,
      service.customer_name,
      req.user.id
    );

    // The task belongs to the service's centre (superadmin is resolved from the assignee)
    const actor =
      req.user.role === 'superadmin' ? req.user : { ...req.user, centre_id: service.centre_id };

    const { task } = await createTask({
      actor,
      title,
      description: description || null,
      assigned_to: assigned_to || null,
      due_date: due_date || null,
      priority,
      related_service_id: service.category_id || null,
      related_service_entry_id: parseInt(serviceEntryId, 10),
      source: 'manual',
    });

    // Service timeline entry (createTask also logs a task-level activity)
    try {
      await logActivity({
        centre_id: service.centre_id,
        related_type: 'service_entry',
        related_id: serviceEntryId,
        action: 'Task Created',
        description: `Task "${task.title}" created for service ${service.service_name}`,
        performed_by: req.user.id,
        performed_by_role: req.user.role
      });
    } catch (e) {
      console.error('Non-fatal: service activity log failed:', e.message);
    }

    res.status(201).json(task);
  } catch (err) {
    console.error(err);
    if (TASK_VALIDATION_ERRORS.includes(err.message)) {
      return res.status(400).json({ error: err.message });
    }
    res.status(500).json({ error: 'Failed to create task' });
  }
});

// PATCH /api/servicecollaboration/:serviceEntryId/tasks/:taskId
router.patch('/:serviceEntryId/tasks/:taskId', authenticateToken, async (req, res) => {
  const { serviceEntryId, taskId } = req.params;
  const { status, title, description, assigned_to, due_date, priority } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const allowed = await canAccessService(serviceEntryId, req.user.id, req.user.role);

    const taskRes = await client.query(
      `SELECT * FROM tasks WHERE id = $1 AND related_service_entry_id = $2`,
      [taskId, serviceEntryId]
    );
    const task = taskRes.rows[0];

    // A task can be given to someone who isn't in the workspace: they may start, finish or
    // re-open their own task (the tick in the service chat), and change nothing else
    const onlyStatus = ['pending', 'in_progress', 'completed'].includes(status)
      && [title, description, assigned_to, due_date, priority].every((v) => v === undefined);
    const ownTask = task && Number(task.assigned_to) === Number(req.user.id)
      && ['pending', 'in_progress', 'completed'].includes(task.status);
    if (!allowed && !(ownTask && onlyStatus)) {
      return bail(client, res, 403, { error: 'Not authorized to update tasks' });
    }
    if (!task) {
      return bail(client, res, 404, { error: 'Task not found' });
    }

    const updates = [];
    const values = [];
    let idx = 1;
    if (status !== undefined) {
      updates.push(`status = $${idx++}`);
      values.push(status);
      // Keep completed_at in step with status (same as /api/tasks/:id/status)
      updates.push(`completed_at = $${idx++}`);
      values.push(status === 'completed' ? new Date() : null);
    }
    if (title !== undefined) {
      updates.push(`title = $${idx++}`);
      values.push(title);
    }
    if (description !== undefined) {
      updates.push(`description = $${idx++}`);
      values.push(description);
    }
    if (assigned_to !== undefined) {
      updates.push(`assigned_to = $${idx++}`);
      values.push(assigned_to);
    }
    if (due_date !== undefined) {
      updates.push(`due_date = $${idx++}`);
      values.push(due_date);
    }
    if (priority !== undefined) {
      updates.push(`priority = $${idx++}`);
      values.push(priority);
    }
    if (updates.length === 0) {
      return bail(client, res, 400, { error: 'No fields to update' });
    }
    updates.push(`updated_at = NOW()`);
    values.push(taskId);

    await client.query(
      `UPDATE tasks SET ${updates.join(', ')} WHERE id = $${idx}`,
      values
    );

    if (due_date !== undefined) {
      await client.query(
        `UPDATE calendar_events SET date = $1 WHERE related_task_id = $2`,
        [due_date, taskId]
      );
    }

    // A completed task no longer belongs on the calendar
    if (status === 'completed') {
      await client.query(`DELETE FROM calendar_events WHERE related_task_id = $1`, [taskId]);
    }

    const reassigned = assigned_to && String(assigned_to) !== String(task.assigned_to);
    const cardMoved = reassigned ? await moveAutoTaskCard(client, task.id, assigned_to) : null;
    if (status !== undefined) await settleTaskCards(client, [task.id]);

    // An automatic task lives in its owner's "Automatic tasks" chat: finishing it must not open a
    // chat for the service
    const isAuto = (await client.query(
      `SELECT 1 FROM chat_conversations WHERE id = $1 AND context_type = $2`, [task.conversation_id, AUTO_TASKS]
    )).rows.length > 0;

    await client.query('COMMIT');
    await cardMoved?.();

    const needsChat = !isAuto && (
      (status === 'completed' && task.status !== 'completed') ||
      reassigned);

    if (needsChat) {
      const serviceInfo = await pool.query(
        `SELECT se.id, s.name as service_name, se.customer_name
         FROM service_entries se
         JOIN services s ON se.category_id = s.id
         WHERE se.id = $1`,
        [serviceEntryId]
      );
      const conversation = await getOrCreateServiceConversation(
        serviceEntryId,
        serviceInfo.rows[0].service_name,
        serviceInfo.rows[0].customer_name,
        req.user.id
      );

      // A newly assigned staff member must be able to see the service chat
      if (assigned_to && String(assigned_to) !== String(task.assigned_to)) {
        await addStaffToConversation(conversation.id, assigned_to);
      }

      if (status === 'completed' && task.status !== 'completed') {
        await sendSystemMessage(
          conversation.id,
          `✅ Task completed: "${task.title}".`,
          req.io
        );
      }
    }

    res.json({ message: 'Task updated' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(err);
    res.status(500).json({ error: 'Failed to update task' });
  } finally {
    client.release();
  }
});

// GET /api/servicecollaboration/:serviceEntryId/conversation
router.get('/:serviceEntryId/conversation', authenticateToken, async (req, res) => {
  const { serviceEntryId } = req.params;
  try {
    const allowed = await canAccessService(serviceEntryId, req.user.id, req.user.role);
    if (!allowed) {
      return res.status(403).json({ error: 'Not authorized to view conversation' });
    }

    const convRes = await pool.query(
      `SELECT * FROM chat_conversations
       WHERE context_type = 'service_entry' AND context_id = $1`,
      [serviceEntryId]
    );
    if (!convRes.rows.length) {
      const serviceInfo = await pool.query(
        `SELECT se.id, s.name as service_name, se.customer_name
         FROM service_entries se
         JOIN services s ON se.category_id = s.id
         WHERE se.id = $1`,
        [serviceEntryId]
      );
      if (serviceInfo.rows.length) {
        const conv = await getOrCreateServiceConversation(
          serviceEntryId,
          serviceInfo.rows[0].service_name,
          serviceInfo.rows[0].customer_name,
          req.user.id
        );
        return res.json(conv);
      }
      return res.status(404).json({ error: 'Service not found' });
    }
    res.json(convRes.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch conversation' });
  }
});

// POST /api/servicecollaboration/:serviceEntryId/conversation/open
// "Open service chat" on an automatic task: makes the chat, or brings a hidden one back, and adds
// the person to it.
router.post('/:serviceEntryId/conversation/open', authenticateToken, async (req, res) => {
  const { serviceEntryId } = req.params;
  try {
    if (!(await canViewService(serviceEntryId, req.user.id, req.user.role))) {
      return res.status(403).json({ error: 'Not authorized to open this chat' });
    }
    const { rows } = await pool.query(
      `SELECT s.name AS service_name, se.customer_name
         FROM service_entries se LEFT JOIN services s ON se.category_id = s.id WHERE se.id = $1`,
      [serviceEntryId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Service not found' });
    const conv = await getOrCreateServiceConversation(
      serviceEntryId, rows[0].service_name || 'Service', rows[0].customer_name || 'Customer', req.user.id
    );
    if (conv.status !== 'active') {
      await pool.query(
        `UPDATE chat_conversations SET status = 'active', archived_at = NULL, updated_at = NOW() WHERE id = $1`, [conv.id]);
    }
    res.json({ id: conv.id });
  } catch (err) {
    console.error('Open service chat error:', err);
    res.status(500).json({ error: "Couldn't open the service chat" });
  }
});

// GET /api/servicecollaboration/:serviceEntryId/summary - to view service entry details in chat
router.get('/:serviceEntryId/summary', authenticateToken, async (req, res) => {
  const { serviceEntryId } = req.params;
  try {
    // 1. Verify the staff member is allowed to view this service
    const allowed = await canViewService(serviceEntryId, req.user.id, req.user.role);
    if (!allowed) {
      return res.status(403).json({ error: 'Not authorized to view service details' });
    }

    // 2. Fetch all necessary details safely using exact schema mapping
    const query = `
      SELECT
        se.id,
        se.customer_name,
        se.phone,
        se.workspace_closed_at,
        st.application_number,    -- FIXED: Lives in service_tracking
        s.name as service_name,
        s.name as category_name,
        sub.name as subcategory_name,
        COALESCE(asg.id, staff.id) as assigned_staff_id, -- who handles it now, else who made the entry
        COALESCE(asg.name, staff.name) as assigned_staff_name,
        staff.name as staff_name,
        st.id as tracking_id,
        COALESCE(st.status, se.status) as status,
        st.current_step,
        st.priority,
        st.average_time,
        se.expiry_date,           -- FIXED: Lives in service_entries
        ${dateLabelSql("s")} AS date_label,
        st.notes,
        COALESCE(st.updated_at, se.updated_at) as updated_at
      FROM service_entries se
      LEFT JOIN services s ON se.category_id = s.id
      LEFT JOIN subcategories sub ON se.subcategory_id = sub.id
      LEFT JOIN staff ON se.staff_id = staff.id
      LEFT JOIN service_tracking st ON st.service_entry_id = se.id
      LEFT JOIN staff asg ON asg.id = st.assigned_to
      WHERE se.id = $1
      ORDER BY (st.id = $2) DESC NULLS LAST, st.id
      LIMIT 1
    `;
    // ?tracking_id= : the application the task is about
    const result = await pool.query(query, [serviceEntryId, parseInt(req.query.tracking_id, 10) || null]);

    if (!result.rows.length) {
      return res.status(404).json({ error: 'Service not found' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error("Summary fetch error:", err);
    res.status(500).json({ error: 'Failed to fetch service summary' });
  }
});

// Block every workspace route once the workspace is closed (summary still allowed)
router.param('serviceEntryId', async (req, res, next, id) => {
  try {
    const r = await pool.query(
      `SELECT workspace_closed_at FROM service_entries WHERE id = $1`,
      [id]
    );
    const closed = !!r.rows[0]?.workspace_closed_at;
    req.workspaceClosed = closed;
    if (closed && !req.path.endsWith('/summary')) {
      return res.status(410).json({ error: 'This workspace has been closed', closed: true });
    }
    next();
  } catch (err) {
    next(err);
  }
});

// POST /api/servicecollaboration/:serviceEntryId/close
router.post('/:serviceEntryId/close', authenticateToken, async (req, res) => {
  const { serviceEntryId } = req.params;

  // ---- Permission checks happen BEFORE the transaction ----
  const ownerRes = await pool.query(
    `SELECT se.staff_id, s.centre_id, srv.name AS service_name
       FROM service_entries se
       JOIN staff s ON se.staff_id = s.id
       LEFT JOIN services srv ON se.category_id = srv.id
      WHERE se.id = $1`,
    [serviceEntryId]
  );
  if (!ownerRes.rows.length) return res.status(404).json({ error: 'Service not found' });

  const service = ownerRes.rows[0];
  const isOwner = String(service.staff_id) === String(req.user.id);
  const isAdmin = req.user.role === 'admin' && String(service.centre_id) === String(req.user.centre_id);
  const isSuperadmin = req.user.role === 'superadmin';
  if (!isOwner && !isAdmin && !isSuperadmin) {
    return res.status(403).json({ error: 'Only the owner or an admin can close this workspace' });
  }

  const client = await pool.connect();
  let filesToDelete = [];
  let notifyStaffIds = [];
  let convIds = [];
  let cancelledReminders = 0;

  try {
    await client.query('BEGIN');

    // ---- Chat ----
    const convRes = await client.query(
      `SELECT id FROM chat_conversations WHERE context_type = 'service_entry' AND context_id = $1`,
      [serviceEntryId]
    );
    convIds = convRes.rows.map(r => r.id);

    if (convIds.length) {
      const partRes = await client.query(
        `SELECT DISTINCT staff_id FROM chat_participants WHERE conversation_id = ANY($1::int[])`,
        [convIds]
      );
      notifyStaffIds = partRes.rows.map(r => r.staff_id);

      const fileRes = await client.query(
        `SELECT file_url FROM chat_messages
          WHERE conversation_id = ANY($1::int[]) AND file_url IS NOT NULL`,
        [convIds]
      );
      filesToDelete = fileRes.rows.map(r => r.file_url);

      await client.query(
        `DELETE FROM chat_mentions WHERE message_id IN
           (SELECT id FROM chat_messages WHERE conversation_id = ANY($1::int[]))`, [convIds]);
      await client.query(
        `DELETE FROM chat_message_reads WHERE message_id IN
           (SELECT id FROM chat_messages WHERE conversation_id = ANY($1::int[]))`, [convIds]);
      await client.query(`DELETE FROM chat_typing_status WHERE conversation_id = ANY($1::int[])`, [convIds]);

      // Unlink rows in other tables that point at the conversation (keeps the notes, drops the link)
      await client.query(`UPDATE notes SET related_conversation_id = NULL WHERE related_conversation_id = ANY($1::int[])`, [convIds]);
      await client.query(`UPDATE notifications SET conversation_id = NULL WHERE conversation_id = ANY($1::int[])`, [convIds]);

      await client.query(`DELETE FROM chat_messages WHERE conversation_id = ANY($1::int[])`, [convIds]);
      await client.query(`DELETE FROM chat_participants WHERE conversation_id = ANY($1::int[])`, [convIds]);
      await client.query(`DELETE FROM chat_conversations WHERE id = ANY($1::int[])`, [convIds]);
    }

    // ---- Tasks ----
    const taskRes = await client.query(
      `SELECT id FROM tasks WHERE related_service_entry_id = $1`, [serviceEntryId]);
    const taskIds = taskRes.rows.map(r => r.id);
    if (taskIds.length) {
      await client.query(`DELETE FROM calendar_events WHERE related_task_id = ANY($1::int[])`, [taskIds]);
      // Their cards in "Automatic tasks" chats go too
      await client.query(
        `UPDATE chat_messages m SET is_deleted = true
           FROM tasks t JOIN chat_conversations c ON c.id = t.conversation_id AND c.context_type = $2
          WHERE t.id = ANY($1::int[]) AND m.conversation_id = c.id AND m.message_type = 'task' AND m.message = t.id::text`,
        [taskIds, AUTO_TASKS]
      );
      await client.query(`DELETE FROM tasks WHERE id = ANY($1::int[])`, [taskIds]);
    }

    // ---- Scheduled staff reminders ----
    // Staff tasks would re-open a chat for a closed workspace, so cancel them.
    // Customer WhatsApp reminders (e.g. passport appointment) are kept.
    const cancelRes = await client.query(
      `UPDATE scheduled_actions
          SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = $2,
              last_error = 'Workspace closed', updated_at = NOW()
        WHERE service_entry_id = $1
          AND action_type = 'staff_task'
          AND status IN ('pending', 'failed')`,
      [serviceEntryId, req.user.id]
    );
    cancelledReminders = cancelRes.rowCount;

    // ---- Collaborators ----
    await client.query(`DELETE FROM service_participants WHERE service_entry_id = $1`, [serviceEntryId]);

    // ---- Mark closed ----
    await client.query(
      `UPDATE service_entries SET workspace_closed_at = NOW(), workspace_closed_by = $2 WHERE id = $1`,
      [serviceEntryId, req.user.id]
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    console.error('Close workspace error:', err);
    return res.status(500).json({ error: 'Failed to close workspace', details: err.message });
  }
  client.release();

  // ---- After commit: remove files from disk, notify clients, log ----
  for (const url of filesToDelete) {
    try {
      const p = path.join(orgUploadPath('chat').dir, path.basename(url));
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch (e) {
      console.error('File cleanup failed:', url, e.message);
    }
  }

  if (req.io) {
    for (const staffId of notifyStaffIds) {
      for (const convId of convIds) {
        req.io.to(`user:${staffId}`).emit('conversation_deleted', { conversationId: convId });
      }
    }
  }

  try {
    await logActivity({
      centre_id: service.centre_id,
      related_type: 'service_entry',
      related_id: serviceEntryId,
      action: 'Workspace Closed',
      description: `Workspace for ${service.service_name || 'service'} closed; chat and tasks removed${
        cancelledReminders ? `, ${cancelledReminders} scheduled staff reminder(s) cancelled` : ''
      }`,
      performed_by: req.user.id,
      performed_by_role: req.user.role
    });
  } catch (e) {
    console.error('Non-fatal: activity log failed', e.message);
  }

  res.json({ success: true, cancelled_reminders: cancelledReminders });
});

export default router;