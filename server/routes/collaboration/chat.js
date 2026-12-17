import express from "express";
import jwt from "jsonwebtoken";
import pool from "../../db.js";
import multer from "multer";
import path from "path";
import fs from "fs";
import { fileURLToPath } from 'url';
import { resolveConversation } from '../../utils/conversationService.js';
import { sendMessage, getUnreadCount, sendSystemMessage } from '../../utils/messageRouter.js';
import notificationService from "../../utils/notificationService.js";
import { notificationTemplates } from "../../utils/notificationTemplates.js";

import Communication from '../../services/communication/communicationEngine.js';
import { orgUploadPath } from '../../tenancy/uploads.js';
import { isStaffLike } from '../../utils/roles.js';

const router = express.Router();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/* ================================
   MULTER CONFIGURATION FOR FILE UPLOADS
================================ */

// Ensure upload directory exists
const uploadDir = "uploads/chat";
const fullUploadPath = path.join(__dirname, '..', '..', uploadDir);
if (!fs.existsSync(fullUploadPath)) {
  fs.mkdirSync(fullUploadPath, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, orgUploadPath('chat').dir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname);
    cb(null, uniqueSuffix + ext);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: (req, file, cb) => {
    const allowedTypes = /jpeg|jpg|png|gif|pdf|doc|docx|xls|xlsx|txt|ppt|pptx/;
    const extname = allowedTypes.test(
      path.extname(file.originalname).toLowerCase()
    );
    const mimetype = allowedTypes.test(file.mimetype.split('/')[1]?.toLowerCase() || '');
    
    if (extname || mimetype) {
      return cb(null, true);
    }
    cb(new Error("File type not allowed. Allowed types: images, PDF, DOC, DOCX, XLS, XLSX, TXT, PPT"));
  },
});

/* ================================
   AUTH MIDDLEWARE
================================ */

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

/* ================================
   HELPER FUNCTIONS
================================ */

const checkConversationAccess = async (conversationId, userId) => {
  const result = await pool.query(
    `SELECT 1 FROM chat_participants 
     WHERE conversation_id = $1 AND staff_id = $2`,
    [conversationId, userId]
  );
  return result.rows.length > 0;
};

const canReplyToWhatsApp = async (conversationId, userId, userRole) => {
  if (userRole === 'admin' || userRole === 'superadmin') return true;
  
  const result = await pool.query(
    `SELECT assigned_staff_id FROM chat_conversations WHERE id = $1`,
    [conversationId]
  );
  
  return result.rows[0]?.assigned_staff_id === userId;
};

const getAvatarColor = (id) => {
  const colors = [
    "bg-navy-700",
    "bg-blue-600",
    "bg-pink-500",
    "bg-purple-600",
    "bg-orange-500",
    "bg-green-600",
    "bg-red-500",
    "bg-indigo-600",
  ];
  return colors[(id || 0) % colors.length];
};

const checkTableColumns = async () => {
  try {
    const result = await pool.query(`
      SELECT column_name 
      FROM information_schema.columns 
      WHERE table_name = 'chat_messages' 
      AND column_name IN ('file_name', 'file_size')
    `);
    return result.rows.map(row => row.column_name);
  } catch (err) {
    console.error("Error checking table columns:", err);
    return [];
  }
};

/* ================================
   GET CONVERSATIONS (Alias phone_number → context_identifier, name → context_name)
================================ */
router.get("/conversations", authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const centreId = req.user.centre_id;
    const role = req.user.role;
    const { status = 'active' } = req.query;

    const idsRes = await pool.query(
      `SELECT conversation_id FROM chat_participants WHERE staff_id=$1`,
      [userId]
    );

    const ids = idsRes.rows.map(r => r.conversation_id);
    if (!ids.length) return res.json([]);

    const result = await pool.query(
      `
      SELECT 
        c.id,
        c.name,
        c.is_group,
        c.channel,
        c.context_type,
        c.context_id,
        c.phone_number AS context_identifier,
        c.name AS context_name,
        c.status,
        c.archived_at,
        c.assigned_staff_id,
        c.customer_id,
        c.centre_id,
        c.last_message_at,
        (
          SELECT m.message
          FROM chat_messages m
          WHERE m.conversation_id = c.id AND m.is_deleted = false
          ORDER BY m.created_at DESC LIMIT 1
        ) as last_message,
        (
          SELECT COALESCE(s.name, cu.name)
          FROM chat_messages m
          LEFT JOIN staff s ON m.sender_type = 'staff' AND m.sender_id = s.id
          LEFT JOIN customers cu ON m.sender_type = 'customer' AND m.sender_id = cu.id
          WHERE m.conversation_id = c.id AND m.is_deleted = false
          ORDER BY m.created_at DESC LIMIT 1
        ) as last_message_sender,
        (
          SELECT m.sender_id
          FROM chat_messages m
          WHERE m.conversation_id = c.id AND m.is_deleted = false
          ORDER BY m.created_at DESC LIMIT 1
        ) as last_message_sender_id,
        (
          SELECT m.sender_type
          FROM chat_messages m
          WHERE m.conversation_id = c.id AND m.is_deleted = false
          ORDER BY m.created_at DESC LIMIT 1
        ) as last_message_sender_type,
        (
          SELECT COALESCE(m.is_internal, false)
          FROM chat_messages m
          WHERE m.conversation_id = c.id AND m.is_deleted = false
          ORDER BY m.created_at DESC LIMIT 1
        ) as last_message_is_internal,
        -- Customer chats: when the customer's oldest unanswered message came in
        CASE WHEN c.channel IN ('whatsapp', 'portal') THEN (
          SELECT MIN(m.created_at)
          FROM chat_messages m
          WHERE m.conversation_id = c.id AND m.is_deleted = false AND m.sender_type = 'customer'
            AND m.created_at > COALESCE((
              SELECT MAX(r.created_at) FROM chat_messages r
              WHERE r.conversation_id = c.id AND r.is_deleted = false
                AND COALESCE(r.is_internal, false) = false -- a staff note is not a reply
                AND (r.sender_type = 'staff' OR r.direction = 'outgoing')
            ), 'epoch'::timestamp)
        ) END as waiting_since,
        my.pinned_at,
        c.contact_name,
        c.wa_profile_name,
        -- WhatsApp: the customer this number belongs to (linked, or matched on the number)
        CASE WHEN c.channel = 'whatsapp' THEN (
          SELECT cu.name FROM customers cu
           WHERE cu.id = c.customer_id
              OR cu.primary_phone IN (
                   RIGHT(regexp_replace(c.phone_number, '\\D', '', 'g'), 10),
                   '91' || RIGHT(regexp_replace(c.phone_number, '\\D', '', 'g'), 10),
                   '+91' || RIGHT(regexp_replace(c.phone_number, '\\D', '', 'g'), 10))
           ORDER BY (cu.id = c.customer_id) DESC NULLS LAST, cu.id
           LIMIT 1
        ) END AS customer_name,
        (
          SELECT COALESCE(
            json_agg(
              json_build_object(
                'staff_id', p.staff_id,
                'name', s.name,
                'role', s.role,
                'photo', s.photo, 'member_role', p.role,
                'centre_name', c_staff.name
              )
            ),
            '[]'::json
          )
          FROM chat_participants p
          LEFT JOIN staff s ON p.staff_id = s.id
          LEFT JOIN centres c_staff ON s.centre_id = c_staff.id
          WHERE p.conversation_id = c.id AND p.participant_type = 'staff'
        ) as participants
      FROM chat_conversations c
      INNER JOIN chat_participants my ON c.id = my.conversation_id
      WHERE my.staff_id = $1
        AND ${status === 'all'
          // Inbox + "Done": active chats, and chats closed in the last 30 days
          // (older closed chats come back on their own when the customer writes)
          ? "(c.status = 'active' OR (c.status = 'archived' AND c.channel IN ('whatsapp', 'portal') AND c.archived_at > NOW() - INTERVAL '30 days' AND $2 = 'all'))"
          : "c.status = $2"}
        ${role !== "superadmin" ? "AND (c.centre_id = $3 OR c.centre_id IS NULL)" : ""}
      ORDER BY c.last_message_at DESC NULLS LAST
      `,
      role !== "superadmin" ? [userId, status, centreId] : [userId, status]
    );

    res.json(result.rows);
  } catch (err) {
    console.error("Error fetching conversations:", err);
    res.status(500).json({ error: err.message });
  }
});

/* ================================
   CREATE CONVERSATION 
================================ */

router.post("/conversation", authenticateToken, async (req, res) => {
  try {
    const {
      participants = [],
      conversationType = "internal",
      customerId,
      phoneNumber,
      context_type,
      context_id,
      channel,
      name,
      is_group = false,
      context_identifier,
      context_name
    } = req.body;

    const centreId = req.user.centre_id;
    const userId = req.user.id;

    let finalContextType = context_type;
    let finalCustomerId = customerId;
    let finalPhoneNumber = phoneNumber || context_identifier;
    let finalName = name || context_name;
    let participantIds = null;
    let finalIsGroup = is_group;
    let commAccountId = null; // 🔥 NEW: Variable to hold the tenant ID

    // Determine if this is a WhatsApp conversation
    const isWhatsApp = channel === 'whatsapp';

    if (isWhatsApp) {
      finalContextType = 'customer';
      const phone = finalPhoneNumber;
      if (!phone) {
        return res.status(400).json({ error: "Phone number is required for WhatsApp conversation" });
      }

      // 🔥 NEW: Fetch the specific Communication Account ID for this Centre
      const accountRes = await pool.query(
        `SELECT communication_account_id FROM centres WHERE id = $1`,
        [centreId]
      );
      commAccountId = accountRes.rows[0]?.communication_account_id;

      if (!commAccountId) {
        return res.status(400).json({ error: "No WhatsApp account is linked to your centre." });
      }

      // ⭐ Do NOT create a customer record. Link an existing one when the chat is
      // started from that customer's profile.
      finalCustomerId = null;
      if (customerId) {
        const cust = await pool.query(`SELECT id FROM customers WHERE id = $1`, [customerId]);
        finalCustomerId = cust.rows[0]?.id || null;
      }
      finalPhoneNumber = phone;
      finalName = finalName || `WhatsApp ${phone}`;

      participantIds = [userId];
      finalIsGroup = false;
    } else {
      // Internal conversation
      const shouldBeGroup = is_group || (participants.length > 1) || (name && participants.length > 0);
      finalIsGroup = shouldBeGroup;
      
      if (!shouldBeGroup && participants.length === 1) {
        finalContextType = null;
        finalCustomerId = null;
        participantIds = [userId, participants[0]];
      } else if (shouldBeGroup && participants.length > 0) {
        participantIds = [userId, ...participants];
      }
    }

    // Call resolveConversation (this function will handle creation based on phone_number)
    const conversation = await resolveConversation({
      channel: isWhatsApp ? "whatsapp" : "internal",
      context_type: finalContextType,
      context_id: finalCustomerId,
      customer_id: finalCustomerId,
      phone_number: finalPhoneNumber,
      // 🔥 NEW: Only assign a centre_id to WhatsApp or Service chats. Internal chats get NULL.
      centre_id: (isWhatsApp || finalContextType === 'service_entry') ? centreId : null,
      created_by: userId,
      name: finalName,
      is_group: finalIsGroup,
      participant_ids: participantIds,
      communication_account_id: commAccountId 
    });

    // Fetch the complete conversation with participants
    const fullConversation = await pool.query(
      `
      SELECT 
        c.id,
        c.name,
        c.is_group,
        c.channel,
        c.context_type,
        c.context_id,
        c.phone_number AS context_identifier,
        c.name AS context_name,
        c.status,
        c.assigned_staff_id,
        c.last_message_at,
        (
          SELECT COALESCE(
            json_agg(
              json_build_object(
                'staff_id', p.staff_id,
                'name', s.name,
                'role', s.role,
                'photo', s.photo, 'member_role', p.role,
                'joined_at', p.joined_at,
                'centre_name', c_staff.name
              )
            ),
            '[]'::json
          )
          FROM chat_participants p
          JOIN staff s ON p.staff_id = s.id
          LEFT JOIN centres c_staff ON s.centre_id = c_staff.id
          WHERE p.conversation_id = c.id
        ) as participants
      FROM chat_conversations c
      WHERE c.id = $1
      `,
      [conversation.id]
    );

    const result = fullConversation.rows[0] || conversation;
    
    // Emit new conversation via socket
    const io = req.io;
    if (io && result && result.participants) {
      for (const participant of result.participants) {
        io.to(`user:${participant.staff_id}`).emit("new_conversation", result);
      }
    }

    res.json(result);
  } catch (err) {
    console.error("Error creating conversation:", err);
    res.status(500).json({ error: err.message });
  }
});

/* ================================
   GET MESSAGES
================================ */
// "Automatic tasks" chats: tasks closed over 30 days ago are left out, or the chat only grows
const HIDE_OLD_AUTO_TASKS = `AND NOT EXISTS (
            SELECT 1 FROM tasks ot JOIN chat_conversations oc ON oc.id = ot.conversation_id AND oc.context_type = 'auto_tasks'
             WHERE ot.conversation_id = m.conversation_id AND m.message_type = 'task' AND ot.id::text = m.message
               AND ot.status NOT IN ('pending', 'in_progress') AND ot.updated_at < NOW() - INTERVAL '30 days')`;

router.get("/messages/:conversationId", authenticateToken, async (req, res) => {
  try {
    const { conversationId } = req.params;
    const userId = req.user.id;

    if (!conversationId || isNaN(parseInt(conversationId))) {
      return res.status(400).json({ error: "Invalid conversation ID" });
    }

    const hasAccess = await checkConversationAccess(conversationId, userId);
    if (!hasAccess) {
      return res.status(403).json({ error: "Not a participant in this conversation" });
    }

    const existingColumns = await checkTableColumns();
    const hasFileColumns = existingColumns.includes('file_name') && existingColumns.includes('file_size');

    let query;
    if (hasFileColumns) {
      query = `
        SELECT
          m.id,
          m.message as text,
          m.sender_id,
          m.sender_type,
          m.direction,
          m.message_type as type,
          m.file_url,
          m.file_name,
          m.file_size,
          m.created_at,
          m.is_deleted,
          COALESCE(m.is_internal, false) AS is_internal,
          COALESCE(s.name, cu.name, CASE WHEN m.sender_type = 'customer' THEN 'Customer' ELSE 'Unknown User' END) as sender_name,
          CASE 
            WHEN m.message_type = 'task' THEN (
              SELECT row_to_json(t) FROM tasks t WHERE t.id::text = m.message
            )
            ELSE NULL 
          END as live_task_data,
          (
            SELECT COALESCE(
              json_agg(
                json_build_object(
                  'id', mn.id,
                  'mention_type', mn.mention_type,
                  'entity_id', mn.entity_id,
                  'display_text', mn.display_text,
                  'start_index', mn.start_index,
                  'end_index', mn.end_index
                )
              ), '[]'::json
            ) 
            FROM chat_mentions mn 
            WHERE mn.message_id = m.id
          ) as mentions,
          (
            SELECT COUNT(*)
            FROM chat_message_reads r
            WHERE r.message_id = m.id
          ) as read_count,
          EXISTS(
            SELECT 1
            FROM chat_message_reads r
            WHERE r.message_id = m.id AND r.staff_id = $2
          ) as is_read_by_me
        FROM chat_messages m
        LEFT JOIN staff s ON m.sender_type = 'staff' AND m.sender_id = s.id
        LEFT JOIN customers cu ON m.sender_type = 'customer' AND m.sender_id = cu.id
        WHERE m.conversation_id = $1 AND m.is_deleted = false
          ${HIDE_OLD_AUTO_TASKS}
        ORDER BY m.created_at ASC
      `;
    } else {
      query = `
        SELECT
          m.id,
          m.message as text,
          m.sender_id,
          m.sender_type,
          m.direction,
          m.message_type as type,
          m.file_url,
          '' as file_name,
          0 as file_size,
          m.created_at,
          m.is_deleted,
          COALESCE(m.is_internal, false) AS is_internal,
          COALESCE(s.name, cu.name, CASE WHEN m.sender_type = 'customer' THEN 'Customer' ELSE 'Unknown User' END) as sender_name,
          CASE 
            WHEN m.message_type = 'task' THEN (
              SELECT row_to_json(t) FROM tasks t WHERE t.id::text = m.message
            )
            ELSE NULL 
          END as live_task_data,
          (
            SELECT COALESCE(
              json_agg(
                json_build_object(
                  'id', mn.id,
                  'mention_type', mn.mention_type,
                  'entity_id', mn.entity_id,
                  'display_text', mn.display_text,
                  'start_index', mn.start_index,
                  'end_index', mn.end_index
                )
              ), '[]'::json
            ) 
            FROM chat_mentions mn 
            WHERE mn.message_id = m.id
          ) as mentions,
          (
            SELECT COUNT(*)
            FROM chat_message_reads r
            WHERE r.message_id = m.id
          ) as read_count,
          EXISTS(
            SELECT 1
            FROM chat_message_reads r
            WHERE r.message_id = m.id AND r.staff_id = $2
          ) as is_read_by_me
        FROM chat_messages m
        LEFT JOIN staff s ON m.sender_type = 'staff' AND m.sender_id = s.id
        LEFT JOIN customers cu ON m.sender_type = 'customer' AND m.sender_id = cu.id
        WHERE m.conversation_id = $1 AND m.is_deleted = false
          ${HIDE_OLD_AUTO_TASKS}
        ORDER BY m.created_at ASC
      `;
    }

    const result = await pool.query(query, [conversationId, userId]);

    // Mark messages as read
    const unreadMessages = result.rows
      .filter(msg => !(msg.sender_type === 'staff' && msg.sender_id === userId) && !msg.is_read_by_me)
      .map(msg => msg.id);

    if (unreadMessages.length > 0) {
      const existingReads = await pool.query(
        `SELECT message_id FROM chat_message_reads 
         WHERE message_id = ANY($1::int[]) AND staff_id = $2`,
        [unreadMessages, userId]
      );
      
      const existingReadIds = existingReads.rows.map(row => row.message_id);
      const newUnreadMessages = unreadMessages.filter(id => !existingReadIds.includes(id));
      
      if (newUnreadMessages.length > 0) {
        const values = newUnreadMessages.map((_, index) => `($${index + 1}, $${newUnreadMessages.length + 1}, NOW())`).join(',');
        const allParams = [...newUnreadMessages, userId];
        
        await pool.query(
          `INSERT INTO chat_message_reads (message_id, staff_id, read_at) VALUES ${values}`,
          allParams
        );

        const io = req.io;
        if (io) {
          const messageSenders = await pool.query(
            `SELECT DISTINCT sender_id, sender_type FROM chat_messages WHERE id = ANY($1::int[])`,
            [newUnreadMessages]
          );

          for (const row of messageSenders.rows) {
            if (row.sender_type === 'staff' && row.sender_id !== userId) {
              io.to(`user:${row.sender_id}`).emit("messages_read", {
                conversationId: parseInt(conversationId),
                readerId: userId,
                messageIds: newUnreadMessages
              });
            }
          }

          const unreadCount = await pool.query(
            `SELECT COUNT(*) as count
             FROM chat_messages m
             LEFT JOIN chat_message_reads r ON m.id = r.message_id AND r.staff_id = $1
             WHERE m.conversation_id = $2 
               AND NOT (m.sender_type = 'staff' AND m.sender_id = $1)
               AND r.id IS NULL
               AND m.is_deleted = false`,
            [userId, conversationId]
          );

          io.to(`user:${userId}`).emit("unread_update", {
            conversationId: parseInt(conversationId),
            unread: parseInt(unreadCount.rows[0].count)
          });
        }
      }
    }

    // Format the messages before sending to the frontend
    const formatted = result.rows.map(m => ({
      ...m,
      // Since we don't care about historical JSON data, we just pass the live data straight through.
      // If it's a regular message, live_task_data will naturally be null based on our SQL query.
      time: new Date(m.created_at).toLocaleTimeString([], {
        timeZone: 'Asia/Kolkata',
        hour: "2-digit",
        minute: "2-digit"
      }),
      isCurrentUser: m.sender_type === 'staff' && m.sender_id === userId,
      messageType: m.type,
      isFile: m.type !== "text"
      // Note: 'mentions' is automatically carried over via the spread operator (...m)
    }));
    
    res.json(formatted);

  } catch (err) {
    console.error("Fetch messages error:", err);
    res.status(500).json({ error: "Failed to fetch messages", details: err.message });
  }
});

/* ================================
   SEND MESSAGE (Smart Auto-Join & Dual-Ownership)
================================ */

router.post("/message", authenticateToken, upload.single("file"), async (req, res) => {
  const client = await pool.connect(); // Use a dedicated client for transactions
  try {
    const { conversation_id, message, message_type, mentions } = req.body;
    // Internal note: staff-only, inside a customer chat (sent as "true" in form data)
    const isInternal = req.body.is_internal === true || req.body.is_internal === 'true';
    const userId = req.user.id;
    const userRole = req.user.role;
    const userCentreId = req.user.centre_id;

    // 1. Get the conversation details
    const convRes = await client.query(
      `SELECT centre_id, channel, name, context_type FROM chat_conversations WHERE id = $1`,
      [conversation_id]
    );

    if (convRes.rows.length === 0) {
      return res.status(404).json({ error: "Conversation not found" });
    }

    const conversation = convRes.rows[0];

    if (conversation.context_type === 'auto_tasks') {
      return res.status(400).json({ error: "Messages can't be sent here. Open the service chat to discuss a task." });
    }

    if (isInternal && !['whatsapp', 'portal'].includes(conversation.channel)) {
      return res.status(400).json({ error: "Internal notes are only for customer chats." });
    }

    // 2. 🔥 NEW: DUAL-OWNERSHIP SECURITY CHECK
    let isAuthorized = false;
    
    if (userRole === 'superadmin') {
      isAuthorized = true;
    } else if (conversation.centre_id === null) {
      // Participant-Owned (Internal Chat)
      const participantCheck = await client.query(
        `SELECT 1 FROM chat_participants WHERE conversation_id = $1 AND staff_id = $2`,
        [conversation_id, userId]
      );
      isAuthorized = participantCheck.rows.length > 0;
    } else if (isPrivateBookingChat(conversation) && userRole !== 'admin') {
      // A customer's chat about a booking: only the staff in it (and admins)
      const participantCheck = await client.query(
        `SELECT 1 FROM chat_participants WHERE conversation_id = $1 AND staff_id = $2`,
        [conversation_id, userId]
      );
      isAuthorized = participantCheck.rows.length > 0;
    } else {
      // Tenant-Owned (WhatsApp/External Chat)
      isAuthorized = (String(conversation.centre_id) === String(userCentreId));
    }

    if (!isAuthorized) {
       return res.status(403).json({ error: "Not authorized to message in this conversation." });
    }

    // 3. Participant Check & Auto-Join 
    if (userRole === 'staff' || userRole === 'admin' || userRole === 'superadmin') {
      const participantCheck = await client.query(
        `SELECT 1 FROM chat_participants WHERE conversation_id = $1 AND staff_id = $2`,
        [conversation_id, userId]
      );

      // If the staff member isn't in the DB yet, auto-enroll them so they can reply!
      if (participantCheck.rows.length === 0) {
        await client.query(
          `INSERT INTO chat_participants (conversation_id, staff_id, participant_type, role, joined_at)
           VALUES ($1, $2, 'staff', 'member', NOW())
           ON CONFLICT DO NOTHING`,
          [conversation_id, userId]
        );
      }
    }

    await client.query('BEGIN'); // Start transaction 

    const parsedMentionList = mentions ? (typeof mentions === 'string' ? JSON.parse(mentions) : mentions) : [];

    // 4. 🔥 SEND THROUGH THE COMMUNICATION ENGINE (Replaces sendMessage)
    // An internal note is only saved: it never goes through the WhatsApp or
    // portal adapters, so the customer can't receive it.
    const result = isInternal
      ? {
          message: await sendMessage({
            conversation_id,
            sender_id: userId,
            sender_type: 'staff',
            message,
            message_type: message_type || (req.file ? (req.file.mimetype?.startsWith('image/') ? 'image' : 'file') : 'text'),
            file: req.file || null,
            mentions: parsedMentionList,
            is_internal: true,
            io: req.io
          })
        }
      : await Communication.send({
      channel: conversation.channel || 'internal', 
      conversation_id: conversation_id,
      sender: { type: "staff", id: userId },
      message: {
        text: message,
        type: message_type,
        file: req.file,
        mentions: mentions ? (typeof mentions === 'string' ? JSON.parse(mentions) : mentions) : []
      },
      io: req.io
    });

    const savedMessage = result.message;

    // 🔥 Fetch the sender's real name from the database for notifications
    const senderRes = await client.query(`SELECT name FROM staff WHERE id = $1`, [userId]);
    const senderName = senderRes.rows[0]?.name || 'Admin';

    // 5. Insert Mentions safely
    if (mentions) {
      const parsedMentions = typeof mentions === 'string' ? JSON.parse(mentions) : mentions;
      
      for (const m of parsedMentions) {
        await client.query(
          `INSERT INTO chat_mentions (message_id, mention_type, entity_id, display_text, start_index, end_index)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [savedMessage.id, m.mention_type, m.entity_id, m.display_text, m.start_index, m.end_index]
        );

        // AUTO-ADD NON-PARTICIPANTS (The "Slack" Way)
        if (m.mention_type === 'staff') {
          const participantCheck = await client.query(
            `SELECT 1 FROM chat_participants WHERE conversation_id = $1 AND staff_id = $2`,
            [conversation_id, m.entity_id]
          );

          if (participantCheck.rows.length === 0) {
            await client.query(
              `INSERT INTO chat_participants (conversation_id, staff_id, participant_type, role, joined_at)
               VALUES ($1, $2, 'staff', 'member', NOW())`,
              [conversation_id, m.entity_id]
            );

            const newConvRes = await client.query(
              `SELECT id, name, is_group, channel, context_type, context_id, phone_number AS context_identifier, name AS context_name, status 
               FROM chat_conversations WHERE id = $1`,
              [conversation_id]
            );

            if (req.io) {
              req.io.to(`user:${m.entity_id}`).emit("added_to_conversation", {
                ...newConvRes.rows[0],
                last_message: message,
                last_message_at: new Date().toISOString()
              });
            }
          }
        }
        
        // 6. Centralized Notification Engine
        if (m.mention_type === 'staff') {
          try {
            // 1. Use your centralized template factory
            const template = notificationTemplates.mention({
              senderName: senderName,
              metadata: {
                'Chat Room': conversation.name || 'Internal Chat',
                ...(isInternal ? { 'Type': 'Internal note (staff only)' } : {})
              }
            });

            // 2. Create the notification in the database
            // (This service will automatically emit the 'notification' and 'notification_count' sockets!)
            await notificationService.createBulkNotifications({
              recipientStaffIds: [m.entity_id], 
              senderStaffId: userId,            
              centreId: userCentreId,           
              relatedEntityType: 'message',
              relatedEntityId: savedMessage.id,
              conversationId: conversation_id,  
              ...template 
            });

          } catch (notifErr) {
            console.error("Non-fatal: Failed to trigger mention notification", notifErr);
          }
        }
      }
    }

    await client.query('COMMIT'); 
    res.json(savedMessage);
  } catch (err) {
    await client.query('ROLLBACK'); 
    console.error("Message send error:", err);
    res.status(500).json({ error: "Failed to send message" });
  } finally {
    client.release(); 
  }
});

/* ================================
   MARK MESSAGES READ
================================ */

router.post("/read", authenticateToken, async (req, res) => {
  try {
    const { message_ids } = req.body;
    const userId = req.user.id;

    if (!message_ids || !Array.isArray(message_ids) || message_ids.length === 0) {
      return res.status(400).json({ error: "Invalid message_ids" });
    }

    const existingReads = await pool.query(
      `SELECT message_id FROM chat_message_reads 
       WHERE message_id = ANY($1::int[]) AND staff_id = $2`,
      [message_ids, userId]
    );
    
    const existingReadIds = existingReads.rows.map(row => row.message_id);
    const newMessages = message_ids.filter(id => !existingReadIds.includes(id));
    
    if (newMessages.length > 0) {
      const values = newMessages.map((_, index) => `($${index + 1}, $${newMessages.length + 1}, NOW())`).join(',');
      const allParams = [...newMessages, userId];
      
      await pool.query(
        `INSERT INTO chat_message_reads (message_id, staff_id, read_at) VALUES ${values}`,
        allParams
      );

      const convInfo = await pool.query(
        `SELECT DISTINCT conversation_id FROM chat_messages WHERE id = ANY($1::int[])`,
        [newMessages]
      );

      if (convInfo.rows.length > 0) {
        const conversationId = convInfo.rows[0].conversation_id;

        const messageSenders = await pool.query(
          `SELECT DISTINCT sender_id, sender_type FROM chat_messages WHERE id = ANY($1::int[])`,
          [newMessages]
        );

        const io = req.io;
        if (io) {
          for (const row of messageSenders.rows) {
            if (row.sender_type === 'staff' && row.sender_id !== userId) {
              io.to(`user:${row.sender_id}`).emit("messages_read", {
                conversationId,
                readerId: userId,
                messageIds: newMessages
              });
            }
          }

          const unreadCount = await pool.query(
            `SELECT COUNT(*) as count
             FROM chat_messages m
             LEFT JOIN chat_message_reads r ON m.id = r.message_id AND r.staff_id = $1
             WHERE m.conversation_id = $2 
               AND NOT (m.sender_type = 'staff' AND m.sender_id = $1)
               AND r.id IS NULL
               AND m.is_deleted = false`,
            [userId, conversationId]
          );

          io.to(`user:${userId}`).emit("unread_update", {
            conversationId,
            unread: parseInt(unreadCount.rows[0].count)
          });
        }
      }
    }

    res.json({ success: true, count: newMessages.length });
  } catch (err) {
    console.error("Read message error:", err);
    res.status(500).json({ error: "Failed to mark read", details: err.message });
  }
});

/* ================================
   TYPING INDICATOR
================================ */

router.post("/typing", authenticateToken, async (req, res) => {
  const client = await pool.connect();
  try {
    const { conversation_id, isTyping } = req.body;
    const userId = req.user.id;

    if (!conversation_id) {
      return res.status(400).json({ error: "Conversation ID is required" });
    }

    const hasAccess = await checkConversationAccess(conversation_id, userId);
    if (!hasAccess) {
      return res.status(403).json({ error: "Not a participant" });
    }

    const userInfo = await client.query(`SELECT name FROM staff WHERE id = $1`, [userId]);

    await client.query(
      `INSERT INTO chat_typing_status (conversation_id, staff_id, typing, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (conversation_id, staff_id) 
       DO UPDATE SET typing = $3, updated_at = NOW()`,
      [conversation_id, userId, isTyping]
    );

    const io = req.io;
    if (io) {
      io.to(`conversation:${conversation_id}`).emit("typing", {
        conversationId: parseInt(conversation_id),
        userId,
        userName: userInfo.rows[0]?.name || 'Unknown',
        isTyping
      });
    }

    res.json({ success: true });
  } catch (err) {
    console.error("Typing status error:", err);
    res.status(500).json({ error: "Failed to update typing status", details: err.message });
  } finally {
    client.release();
  }
});

/* ================================
   DELETE MESSAGE
================================ */

router.delete("/message/:messageId", authenticateToken, async (req, res) => {
  try {
    const { messageId } = req.params;
    const userId = req.user.id;

    const message = await pool.query(
      `SELECT sender_id, sender_type, file_url, conversation_id FROM chat_messages WHERE id = $1`,
      [messageId]
    );

    if (message.rows.length === 0) {
      return res.status(404).json({ error: "Message not found" });
    }

    if (!(message.rows[0].sender_type === 'staff' && message.rows[0].sender_id === userId)) {
      return res.status(403).json({ error: "Can only delete your own messages" });
    }

    await pool.query(`UPDATE chat_messages SET is_deleted = true WHERE id = $1`, [messageId]);

    const fileUrl = message.rows[0].file_url;
    if (fileUrl) {
      const fileName = path.basename(fileUrl);
      const filePath = path.join(orgUploadPath('chat').dir, fileName);
      
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch (fileErr) {
        console.error("Error deleting file:", fileErr);
      }
    }

    const io = req.io;
    if (io) {
      io.to(`conversation:${message.rows[0].conversation_id}`).emit("message_deleted", {
        messageId: parseInt(messageId),
        conversationId: message.rows[0].conversation_id,
        deletedBy: userId
      });
    }

    res.json({ success: true });
  } catch (err) {
    console.error("Delete message error:", err);
    res.status(500).json({ error: "Failed to delete message", details: err.message });
  }
});

/* ================================
   GET STAFF FOR NEW CHAT (Cross-Centre)
================================ */

router.get("/staff", authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;

    // 🔥 Fetch all active staff across ALL centres, including their centre name
    const query = `
      SELECT 
        s.id,
        s.name,
        s.role,
        s.email,
        s.phone,
        s.photo,
        s.centre_id,
        c.name as centre_name,
        COALESCE(s.status, 'active') as status
      FROM staff s
      LEFT JOIN centres c ON s.centre_id = c.id
      WHERE s.id != $1 AND s.status = 'Active'
      ORDER BY c.name ASC, s.name ASC
    `;

    const result = await pool.query(query, [userId]);
    res.json(result.rows);
  } catch (err) {
    console.error("Fetch staff error:", err);
    res.status(500).json({ error: "Failed to fetch staff", details: err.message });
  }
});

/* ================================
   SAVE A NAME FOR A WHATSAPP NUMBER (optional)
================================ */

// Body: { name } — an empty name clears it (the chat falls back to the customer's or WhatsApp name)
router.patch("/conversation/:conversationId/contact-name", authenticateToken, async (req, res) => {
  try {
    const conversationId = Number(req.params.conversationId);
    if (!Number.isInteger(conversationId)) return res.status(400).json({ error: "Invalid chat" });
    const isAdmin = req.user.role === "admin" || req.user.role === "superadmin";
    if (!(await checkConversationAccess(conversationId, req.user.id)) && !isAdmin) {
      return res.status(403).json({ error: "Not a participant in this conversation" });
    }
    const { rows: convRows } = await pool.query(`SELECT channel, centre_id FROM chat_conversations WHERE id = $1`, [conversationId]);
    const conv = convRows[0];
    if (!conv) return res.status(404).json({ error: "Conversation not found" });
    if (conv.channel !== "whatsapp") return res.status(400).json({ error: "Only WhatsApp chats can be named this way" });
    if (req.user.role === "admin" && conv.centre_id && Number(conv.centre_id) !== Number(req.user.centre_id)) {
      return res.status(403).json({ error: "Not allowed" });
    }

    const name = String(req.body?.name || "").replace(/\s+/g, " ").trim().slice(0, 80) || null;
    const { rows } = await pool.query(
      `UPDATE chat_conversations SET contact_name = $1, updated_at = NOW() WHERE id = $2
       RETURNING id, contact_name, wa_profile_name`,
      [name, conversationId]
    );

    // Everyone in the chat sees the new name
    if (req.io) {
      const { rows: people } = await pool.query(
        `SELECT staff_id FROM chat_participants WHERE conversation_id = $1 AND participant_type = 'staff'`,
        [conversationId]
      );
      for (const p of people) {
        req.io.to(`user:${p.staff_id}`).emit("conversation_contact_named", { conversationId, contact_name: name });
      }
    }
    res.json(rows[0]);
  } catch (err) {
    console.error("Save contact name error:", err);
    res.status(500).json({ error: "Couldn't save the name" });
  }
});

/* ================================
   CHAT BUBBLES (each person's own settings)
================================ */

const BUBBLE_DEFAULTS = {
  on: true,
  preview: true,
  sound: true,
  kinds: { staff: true, group: true, whatsapp: true, portal: false },
};
const BUBBLE_KINDS = Object.keys(BUBBLE_DEFAULTS.kinds);

// Saved settings over the defaults, keeping only the keys we know
const cleanBubbleSettings = (raw) => {
  const s = raw && typeof raw === "object" ? raw : {};
  const out = { ...BUBBLE_DEFAULTS, kinds: { ...BUBBLE_DEFAULTS.kinds } };
  ["on", "preview", "sound"].forEach((k) => { if (typeof s[k] === "boolean") out[k] = s[k]; });
  BUBBLE_KINDS.forEach((k) => { if (typeof s.kinds?.[k] === "boolean") out.kinds[k] = s.kinds[k]; });
  return out;
};

router.get("/bubble-settings", authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT chat_bubble_settings FROM staff WHERE id = $1`, [req.user.id]);
    res.json(cleanBubbleSettings(rows[0]?.chat_bubble_settings));
  } catch (err) {
    console.error("Bubble settings error:", err);
    res.json(cleanBubbleSettings(null)); // never block chat over this
  }
});

router.put("/bubble-settings", authenticateToken, async (req, res) => {
  try {
    const settings = cleanBubbleSettings(req.body);
    await pool.query(`UPDATE staff SET chat_bubble_settings = $1 WHERE id = $2`, [JSON.stringify(settings), req.user.id]);
    // Other tabs and devices of the same person follow along
    req.io?.to(`user:${req.user.id}`).emit("bubble_settings_updated", settings);
    res.json(settings);
  } catch (err) {
    console.error("Save bubble settings error:", err);
    res.status(500).json({ error: "Couldn't save your bubble settings" });
  }
});

/* ================================
   QUICK REPLIES (chips above the message box)
================================ */

// Your centre's replies plus the ones for every centre
router.get("/quick-replies", authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, centre_id, title, body, created_by FROM chat_quick_replies
        WHERE centre_id IS NULL OR centre_id = $1
        ORDER BY title`,
      [req.user.centre_id || null]
    );
    res.json(rows);
  } catch (err) {
    console.error("Quick replies error:", err);
    res.status(500).json({ error: "Couldn't load quick replies" });
  }
});

router.post("/quick-replies", authenticateToken, async (req, res) => {
  try {
    const title = String(req.body?.title || "").replace(/\s+/g, " ").trim().slice(0, 40);
    const body = String(req.body?.body || "").trim().slice(0, 2000);
    if (!title || !body) return res.status(400).json({ error: "Give the reply a name and a message" });
    // A superadmin without a centre makes replies for every centre
    const centreId = req.user.centre_id || null;
    const { rows } = await pool.query(
      `INSERT INTO chat_quick_replies (centre_id, title, body, created_by) VALUES ($1, $2, $3, $4)
       RETURNING id, centre_id, title, body, created_by`,
      [centreId, title, body, req.user.id]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error("Add quick reply error:", err);
    res.status(500).json({ error: "Couldn't save the quick reply" });
  }
});

router.delete("/quick-replies/:id", authenticateToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await pool.query(`SELECT * FROM chat_quick_replies WHERE id = $1`, [id]);
    const reply = rows[0];
    if (!reply) return res.status(404).json({ error: "Quick reply not found" });
    const isAdmin = req.user.role === "superadmin" ||
      (req.user.role === "admin" && Number(reply.centre_id) === Number(req.user.centre_id));
    if (!isAdmin && Number(reply.created_by) !== Number(req.user.id)) {
      return res.status(403).json({ error: "Only the person who made it or an admin can delete it" });
    }
    await pool.query(`DELETE FROM chat_quick_replies WHERE id = $1`, [id]);
    res.json({ success: true });
  } catch (err) {
    console.error("Delete quick reply error:", err);
    res.status(500).json({ error: "Couldn't delete the quick reply" });
  }
});

/* ================================
   CUSTOMER SUMMARY (Details panel of a customer chat)
================================ */

router.get("/conversation/:conversationId/customer-summary", authenticateToken, async (req, res) => {
  try {
    const conversationId = Number(req.params.conversationId);
    if (!Number.isInteger(conversationId)) return res.status(400).json({ error: "Invalid chat" });
    if (!(await checkConversationAccess(conversationId, req.user.id)) && req.user.role !== "superadmin") {
      return res.status(403).json({ error: "Not a participant in this conversation" });
    }
    const { rows: convRows } = await pool.query(
      `SELECT c.customer_id, c.phone_number, c.centre_id, st.name AS assigned_staff_name
         FROM chat_conversations c LEFT JOIN staff st ON st.id = c.assigned_staff_id
        WHERE c.id = $1`,
      [conversationId]
    );
    const conv = convRows[0];
    if (!conv) return res.status(404).json({ error: "Conversation not found" });

    const last10 = String(conv.phone_number || "").replace(/\D/g, "").slice(-10);
    let customer = null;
    if (conv.customer_id || last10) {
      const { rows } = await pool.query(
        `SELECT id, name, created_at FROM customers
          WHERE ($1::int IS NOT NULL AND id = $1) OR ($2 <> '' AND RIGHT(regexp_replace(primary_phone, '\\D', '', 'g'), 10) = $2)
          ORDER BY (id = $1) DESC NULLS LAST, id LIMIT 1`,
        [conv.customer_id || null, last10]
      );
      customer = rows[0] || null;
    }

    const params = [customer?.id || null, last10];
    let centreFilter = "";
    if (req.user.role !== "superadmin") {
      params.push(req.user.centre_id);
      centreFilter = `AND sf.centre_id = $${params.length}`;
    }
    const { rows: services } = await pool.query(
      `SELECT DISTINCT ON (se.id)
              se.id, se.created_at, s.name AS service_name, sc.name AS subcategory_name,
              st.id AS tracking_id, st.application_number, st.status AS tracking_status,
              sf.name AS staff_name
         FROM service_entries se
         JOIN staff sf ON sf.id = se.staff_id
         LEFT JOIN services s ON s.id = se.category_id
         LEFT JOIN subcategories sc ON sc.id = se.subcategory_id
         LEFT JOIN service_tracking st ON st.service_entry_id = se.id
        WHERE (($1::int IS NOT NULL AND se.customer_id = $1)
               OR ($2 <> '' AND RIGHT(regexp_replace(COALESCE(se.phone, ''), '\\D', '', 'g'), 10) = $2))
          ${centreFilter}
        ORDER BY se.id DESC, st.id DESC`,
      params
    );
    services.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    res.json({
      customer_since: customer?.created_at || null,
      customer_id: customer?.id || null,
      assigned_staff_name: conv.assigned_staff_name || null,
      service_count: services.length,
      services: services.slice(0, 5),
    });
  } catch (err) {
    console.error("Customer summary error:", err);
    res.status(500).json({ error: "Couldn't load the customer's details" });
  }
});

/* ================================
   PIN / UNPIN A CHAT (for yourself)
================================ */

const MAX_PINNED = 5;

router.patch("/conversation/:conversationId/pin", authenticateToken, async (req, res) => {
  try {
    const conversationId = Number(req.params.conversationId);
    if (!Number.isInteger(conversationId)) return res.status(400).json({ error: "Invalid chat" });
    const pinned = req.body?.pinned !== false;

    if (pinned) {
      const { rows } = await pool.query(
        `SELECT COUNT(*)::int AS n FROM chat_participants p
           JOIN chat_conversations c ON c.id = p.conversation_id AND c.status <> 'deleted'
          WHERE p.staff_id = $1 AND p.pinned_at IS NOT NULL AND p.conversation_id <> $2`,
        [req.user.id, conversationId]
      );
      if (rows[0].n >= MAX_PINNED) {
        return res.status(400).json({ error: `You can pin up to ${MAX_PINNED} chats. Unpin one first.` });
      }
    }

    const { rows } = await pool.query(
      `UPDATE chat_participants SET pinned_at = ${pinned ? "COALESCE(pinned_at, NOW())" : "NULL"}
        WHERE conversation_id = $1 AND staff_id = $2
        RETURNING pinned_at`,
      [conversationId, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: "You're not in this chat" });
    res.json({ conversation_id: conversationId, pinned_at: rows[0].pinned_at });
  } catch (err) {
    console.error("Pin chat error:", err);
    res.status(500).json({ error: "Couldn't pin this chat" });
  }
});

/* ================================
   MARK A CUSTOMER CHAT DONE / REOPEN IT
   Done = status 'archived'. Admins: any chat in their centre. Staff and
   supervisors: chats assigned to them (or unassigned chats they're in).
   A new message from either side reopens it (see messageRouter).
================================ */

router.patch("/conversation/:conversationId/done", authenticateToken, async (req, res) => {
  try {
    const conversationId = Number(req.params.conversationId);
    const done = req.body?.done !== false;
    const { id: userId, role, centre_id: centreId } = req.user;

    const { rows } = await pool.query(
      `SELECT id, channel, centre_id, assigned_staff_id, status,
              EXISTS (SELECT 1 FROM chat_participants p WHERE p.conversation_id = c.id AND p.staff_id = $2) AS is_member
         FROM chat_conversations c WHERE id = $1 AND status <> 'deleted'`,
      [conversationId, userId]
    );
    const conv = rows[0];
    if (!conv) return res.status(404).json({ error: "Chat not found" });
    if (!['whatsapp', 'portal'].includes(conv.channel)) {
      return res.status(400).json({ error: "Only customer chats can be marked done" });
    }

    const isAdmin = role === 'superadmin' || (role === 'admin' && String(conv.centre_id) === String(centreId));
    const isOwn = String(conv.assigned_staff_id) === String(userId) || (!conv.assigned_staff_id && conv.is_member);
    if (!isAdmin && !(isStaffLike(role) && isOwn)) {
      return res.status(403).json({ error: "You can only mark your own chats done" });
    }

    const { rows: upd } = await pool.query(
      done
        ? `UPDATE chat_conversations SET status = 'archived', archived_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING status, archived_at`
        : `UPDATE chat_conversations SET status = 'active', archived_at = NULL, updated_at = NOW() WHERE id = $1 RETURNING status, archived_at`,
      [conversationId]
    );

    if (req.io) {
      const { rows: members } = await pool.query(
        `SELECT staff_id FROM chat_participants WHERE conversation_id = $1 AND participant_type = 'staff'`,
        [conversationId]
      );
      for (const m of members) {
        req.io.to(`user:${m.staff_id}`).emit("conversation_updated", {
          conversationId, status: upd[0].status, archived_at: upd[0].archived_at,
        });
      }
    }
    res.json({ conversation_id: conversationId, ...upd[0] });
  } catch (err) {
    console.error("Mark chat done error:", err);
    res.status(500).json({ error: "Couldn't update this chat" });
  }
});

/* ================================
   ARCHIVE CONVERSATION
================================ */

router.patch("/conversation/:conversationId/archive", authenticateToken, async (req, res) => {
  try {
    const { conversationId } = req.params;
    const role = req.user.role;
    
    if (role !== 'admin' && role !== 'superadmin') {
      return res.status(403).json({ error: "Only admins can archive conversations" });
    }
    
    await pool.query(
      `UPDATE chat_conversations SET status = 'archived', archived_at = NOW() WHERE id = $1`,
      [conversationId]
    );
    
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ================================
   GET ALL UNREAD COUNTS
================================ */

router.get("/unread/all", authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;

    const result = await pool.query(
      `
      SELECT c.id as conversation_id, COUNT(m.id) as unread_count
      FROM chat_conversations c
      JOIN chat_participants p ON c.id = p.conversation_id
      JOIN chat_messages m ON c.id = m.conversation_id
        AND NOT (m.sender_type = 'staff' AND m.sender_id = $1) -- a customer's id can equal a staff id
        AND m.is_deleted = false
        AND NOT EXISTS (
          SELECT 1 FROM chat_message_reads r
          WHERE r.message_id = m.id AND r.staff_id = $1
        )
      WHERE p.staff_id = $1
        AND c.status <> 'deleted' -- a deleted chat can't be opened, so its messages can't be read
      GROUP BY c.id
      `,
      [userId]
    );

    const unreadMap = {};
    result.rows.forEach(row => {
      unreadMap[row.conversation_id] = parseInt(row.unread_count);
    });

    res.json(unreadMap);
  } catch (err) {
    console.error("Fetch all unread error:", err);
    res.status(500).json({ error: "Failed to fetch unread counts", details: err.message });
  }
});

/* ================================
   GET CONVERSATION UNREAD COUNT
================================ */

router.get("/unread/:conversationId", authenticateToken, async (req, res) => {
  try {
    const { conversationId } = req.params;
    const userId = req.user.id;

    // 🔥 Use the central helper!
    const unreadCount = await getUnreadCount(userId, conversationId);

    res.json({ unread: unreadCount });
  } catch (err) {
    console.error("Fetch unread error:", err);
    res.status(500).json({ error: "Failed to fetch unread count" });
  }
});

/* ================================
   DELETE ENTIRE CONVERSATION
================================ */

router.delete("/conversation/:conversationId", authenticateToken, async (req, res) => {
  try {
    const { conversationId } = req.params;
    const userId = req.user.id;
    const userRole = req.user.role;

    // Security check: Only participants or admins can delete
    const hasAccess = await checkConversationAccess(conversationId, userId);
    if (!hasAccess && userRole !== 'superadmin' && userRole !== 'admin') {
      return res.status(403).json({ error: "Not authorized to delete this conversation" });
    }

    // Team chats follow their team: only admins can delete them (staff would wipe it for the whole team)
    const kind = await pool.query(`SELECT context_type FROM chat_conversations WHERE id = $1`, [conversationId]);
    if (kind.rows[0]?.context_type === 'team' && userRole !== 'superadmin' && userRole !== 'admin') {
      return res.status(403).json({ error: "Team chats can't be deleted. They follow the team." });
    }

    // The next automatic task would bring it back, without the open ones
    if (kind.rows[0]?.context_type === 'auto_tasks') {
      return res.status(400).json({ error: "This chat can't be deleted. Finished tasks leave it by themselves." });
    }

    // 🔥 Soft Delete: Update status to 'deleted' so it vanishes from the GET /conversations query
    await pool.query(
      `UPDATE chat_conversations SET status = 'deleted', updated_at = NOW() WHERE id = $1`,
      [conversationId]
    );

    // Tell all connected staff participants to instantly remove it from their UI
    const io = req.io;
    if (io) {
       const participantsRes = await pool.query(
        `SELECT staff_id FROM chat_participants WHERE conversation_id = $1 AND participant_type = 'staff'`,
        [conversationId]
      );
      for (const p of participantsRes.rows) {
        io.to(`user:${p.staff_id}`).emit('conversation_deleted', { 
          conversationId: parseInt(conversationId) 
        });
      }
    }

    res.json({ success: true });
  } catch (err) {
    console.error("Delete conversation error:", err);
    res.status(500).json({ error: "Failed to delete conversation", details: err.message });
  }
});

/* ================================
   MENTIONS API (Search & Tracking)
================================ */

// Search staff for autocomplete
router.get("/mentions/search-staff", authenticateToken, async (req, res) => {
  console.log("Mention search called");
  console.log(req.query);

  try {
    const { q } = req.query;
    const { centre_id, role } = req.user; // Extract centre_id and role
    
    if (!q) return res.json([]);

    let queryStr = `SELECT id, name, role FROM staff WHERE name ILIKE $1 AND status = 'Active'`;
    const params = [`%${q}%`];

    // FIX: Restrict to the same centre unless the user is a superadmin
    if (role !== 'superadmin') {
      queryStr += ` AND centre_id = $2`;
      params.push(centre_id);
    }
    
    queryStr += ` LIMIT 5`;

    const result = await pool.query(queryStr, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Fast lookup for Tracking ID OR Application Number
router.get("/mentions/tracking/:id", authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    
    // Removed isNaN check in case your app numbers have letters later (e.g. APP-10936)
    if (!id) return res.status(400).json({ error: 'Invalid ID' });

    const result = await pool.query(
      `SELECT
          st.id AS tracking_id,
          st.application_number,
          st.status,
          st.current_step,
          st.priority,
          st.average_time AS estimated_delivery,
          
          se.customer_name,
          srv.name AS service_name,
          sub.name AS subcategory_name,
          
          COALESCE(staff.name, st.assigned_to::text) AS assigned_to

      FROM service_tracking st
      
      -- Join directly to service_entries
      LEFT JOIN service_entries se 
          ON st.service_entry_id = se.id
          
      -- Grab the service and subcategory names directly from service_entries
      LEFT JOIN services srv 
          ON se.category_id = srv.id
      LEFT JOIN subcategories sub 
          ON se.subcategory_id = sub.id

      -- Grab the staff name
      LEFT JOIN staff 
          ON staff.id = st.assigned_to

      -- 🔥 CRITICAL FIX: Search both the primary key AND the application number
      WHERE st.id::text = $1 OR st.application_number = $1`, 
      [id]
    );
    
    if (result.rows.length === 0) return res.status(404).json({ error: 'Tracking not found' });
    
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Tracking lookup error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Calendar event card (an "event" mention in a chat message). Uses the same
// visibility rules as the calendar (routes/events.js), so a card never shows
// an event to someone who couldn't see it on their own calendar.
router.get("/mentions/event/:id", authenticateToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid event id" });

    const result = await pool.query(
      `SELECT e.id, e.title, e.description, e.date, e.start_datetime, e.end_datetime,
              e.type, e.event_type, e.priority, e.status, e.visibility,
              e.centre_id, e.assigned_to,
              st.name AS assigned_staff_name,
              c.name  AS centre_name
         FROM calendar_events e
         LEFT JOIN staff st  ON st.id = e.assigned_to
         LEFT JOIN centres c ON c.id = e.centre_id
        WHERE e.id = $1 AND e.related_task_id IS NULL`,
      [id]
    );
    const ev = result.rows[0];
    if (!ev) return res.status(404).json({ error: "Event not found" });

    const { role, centre_id: userCentre, id: userId } = req.user;
    const centreEvent = ev.visibility === "centre" && String(ev.centre_id) === String(userCentre);
    const canSee =
      role === "superadmin" ||
      ev.visibility === "global" ||
      (role === "admin" && centreEvent) ||
      (centreEvent && (ev.assigned_to == null || String(ev.assigned_to) === String(userId)));
    if (!canSee) return res.status(403).json({ code: "NO_ACCESS", error: "You can't see this event" });

    res.json(ev);
  } catch (err) {
    console.error("Event mention lookup error:", err);
    res.status(500).json({ error: "Failed to load event" });
  }
});

// Note card (a "note" mention in a chat message). Same rule as the notes list
// (GET /api/notes/all): the note's creator must be in your centre (unless you're
// a superadmin), and it must be global/centre, yours, or a non-private note that
// mentions you. Anyone else gets a locked card, so a chat can't leak a note.
router.get("/mentions/note/:id", authenticateToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid note id" });
    const { id: userId, role, centre_id: userCentre } = req.user;

    const result = await pool.query(
      `SELECT n.id, n.title, n.content, n.visibility, n.color, n.created_at, n.created_by,
              s.name AS creator_name, s.centre_id AS creator_centre_id,
              srv.name AS linked_service_name,
              EXISTS (SELECT 1 FROM note_mentions nm WHERE nm.note_id = n.id AND nm.staff_id = $2) AS mentions_me
         FROM notes n
         LEFT JOIN staff s      ON s.id = n.created_by
         LEFT JOIN services srv ON srv.id = n.related_service_id
        WHERE n.id = $1`,
      [id, userId]
    );
    const note = result.rows[0];
    if (!note) return res.status(404).json({ error: "Note not found" });

    const mine = String(note.created_by) === String(userId);
    const sameCentre = role === "superadmin" || String(note.creator_centre_id) === String(userCentre);
    const canSee =
      sameCentre &&
      (note.visibility === "global" ||
        note.visibility === "centre" ||
        mine ||
        (note.visibility !== "private" && note.mentions_me));
    if (!canSee) return res.status(403).json({ code: "NO_ACCESS", error: "You can't see this note" });

    // Only what the card shows: a short plain-text preview, not the whole note
    const preview = String(note.content || "")
      .replace(/@\[([^\]]+)\]\(\d+\)/g, "@$1")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    res.json({
      id: note.id,
      title: note.title,
      preview: preview.length > 160 ? `${preview.slice(0, 157)}…` : preview,
      visibility: note.visibility,
      color: note.color,
      created_at: note.created_at,
      created_by: note.created_by,
      creator_name: note.creator_name,
      linked_service_name: note.linked_service_name,
    });
  } catch (err) {
    console.error("Note mention lookup error:", err);
    res.status(500).json({ error: "Failed to load note" });
  }
});

// Lead card (a "lead" mention in a chat message). Same rule as the leads list
// (GET /api/leads): a superadmin sees every lead, everyone else only leads with
// no centre or their own centre, regardless of who it's assigned to.
router.get("/mentions/lead/:id", authenticateToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid lead id" });

    const result = await pool.query(
      `SELECT l.id, l.customer_details, l.whatsapp_name, l.phone, l.service_needed, l.status, l.centre_id,
              l.assigned_to, a.name AS assigned_to_name, c.name AS centre_name
         FROM leads l
         LEFT JOIN staff a   ON a.id = l.assigned_to
         LEFT JOIN centres c ON c.id = l.centre_id
        WHERE l.id = $1`,
      [id]
    );
    const lead = result.rows[0];
    if (!lead) return res.status(404).json({ error: "Lead not found" });

    const { role, centre_id: userCentre } = req.user;
    const canSee = role === "superadmin" || lead.centre_id === null || String(lead.centre_id) === String(userCentre);
    if (!canSee) return res.status(403).json({ code: "NO_ACCESS", error: "You can't see this lead" });

    res.json(lead);
  } catch (err) {
    console.error("Lead mention lookup error:", err);
    res.status(500).json({ error: "Failed to load lead" });
  }
});

// Expense card (an "expense" mention in a chat message). Same centre rule as
// the expense list (GET /api/expenses), plus the expense's own staff member
// can always see their own, same as GET /api/expenses/my.
router.get("/mentions/expense/:id", authenticateToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid expense id" });

    const result = await pool.query(
      `SELECT e.id, e.description, e.category, e.category_id, e.amount, e.status, e.centre_id,
              e.staff_id, e.requires_approval, e.receipt_number,
              TO_CHAR(e.expense_date, 'YYYY-MM-DD') AS expense_date,
              s.name AS staff_name, w.name AS wallet_name, t.name AS team_name
         FROM expenses e
         JOIN staff s        ON s.id = e.staff_id
         LEFT JOIN wallets w ON w.id = e.wallet_id
         LEFT JOIN teams t   ON t.id = e.team_id
        WHERE e.id = $1 AND COALESCE(e.is_reversal, FALSE) = FALSE`,
      [id]
    );
    const exp = result.rows[0];
    if (!exp) return res.status(404).json({ error: "Expense not found" });

    const { role, centre_id: userCentre, id: userId } = req.user;
    const isManager = ["admin", "superadmin", "supervisor"].includes(role);
    const sameCentre = role === "superadmin" || String(exp.centre_id) === String(userCentre);
    const canSee = sameCentre && (isManager || String(exp.staff_id) === String(userId));
    if (!canSee) return res.status(403).json({ code: "NO_ACCESS", error: "You can't see this expense" });

    res.json(exp);
  } catch (err) {
    console.error("Expense mention lookup error:", err);
    res.status(500).json({ error: "Failed to load expense" });
  }
});

// Wallet transaction card (a "transaction" mention in a chat message). Same
// shape as GET /api/transaction/transactions, trimmed to one row — a transfer's
// two legs are grouped the same way, so the id either leg was shown with resolves here.
router.get("/mentions/transaction/:id", authenticateToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid transaction id" });

    const result = await pool.query(
      `WITH
       normal_transactions AS (
         SELECT
           wt.id::INTEGER,
           wt.wallet_id::INTEGER       AS from_wallet_id,
           NULL::INTEGER               AS to_wallet_id,
           wt.amount::NUMERIC,
           wt.type::TEXT               AS transaction_type,
           wt.category::TEXT,
           wt.reference_id::INTEGER,
           wt.description::TEXT,
           wt.created_at,
           wt.staff_id::INTEGER,
           se.customer_name::TEXT
         FROM wallet_transactions wt
         LEFT JOIN service_entries se
           ON se.id = wt.reference_id
           AND wt.category = 'Service Payment'
         WHERE wt.category <> 'Transfer'
       ),
       grouped_transfers AS (
         SELECT
           COALESCE(LEAST(wt.id, wt.reference_id), wt.id)::INTEGER AS id,
           MAX(CASE WHEN wt.type = 'debit'  THEN wt.wallet_id END)::INTEGER AS from_wallet_id,
           MAX(CASE WHEN wt.type = 'credit' THEN wt.wallet_id END)::INTEGER AS to_wallet_id,
           MAX(wt.amount)::NUMERIC     AS amount,
           'transfer'::TEXT            AS transaction_type,
           'Transfer'::TEXT            AS category,
           COALESCE(LEAST(wt.id, wt.reference_id), wt.id)::INTEGER AS reference_id,
           'Wallet Transfer'::TEXT     AS description,
           MAX(wt.created_at)          AS created_at,
           MAX(wt.staff_id)::INTEGER   AS staff_id,
           NULL::TEXT                  AS customer_name
         FROM wallet_transactions wt
         WHERE wt.category = 'Transfer'
         GROUP BY COALESCE(LEAST(wt.id, wt.reference_id), wt.id)
       ),
       combined AS (
         SELECT * FROM normal_transactions
         UNION ALL
         SELECT * FROM grouped_transfers
       )
       SELECT
         c.*,
         COALESCE(w1.centre_id, w2.centre_id) AS centre_id,
         s.name  AS staff_name,
         w1.name AS from_wallet_name,
         w2.name AS to_wallet_name
       FROM combined c
       LEFT JOIN staff s    ON c.staff_id = s.id
       LEFT JOIN wallets w1 ON c.from_wallet_id = w1.id
       LEFT JOIN wallets w2 ON c.to_wallet_id = w2.id
       WHERE c.id = $1`,
      [id]
    );
    const tx = result.rows[0];
    if (!tx) return res.status(404).json({ error: "Transaction not found" });

    const { role, centre_id: userCentre } = req.user;
    const isManager = ["admin", "superadmin", "supervisor"].includes(role);
    const sameCentre = role === "superadmin" || String(tx.centre_id) === String(userCentre);
    if (!isManager || !sameCentre) return res.status(403).json({ code: "NO_ACCESS", error: "You can't see this transaction" });

    res.json(tx);
  } catch (err) {
    console.error("Transaction mention lookup error:", err);
    res.status(500).json({ error: "Failed to load transaction" });
  }
});

// Pending-payment card (a "payment" mention in a chat message): the balance
// still due on a service entry. Same rule as GET /api/servicemanagement/pending-payments:
// staff/supervisor see their own, admin/superadmin/supervisor see their centre.
router.get("/mentions/payment/:id", authenticateToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid payment id" });

    const result = await pool.query(
      `SELECT se.id, se.customer_name, se.phone AS customer_phone, se.total_charges, st.centre_id,
              se.staff_id, st.name AS staff_name, s.name AS service_name, sc.name AS subcategory_name,
              COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'received'), 0) AS paid_amount,
              se.total_charges - COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'received'), 0) AS pending_amount
         FROM service_entries se
         JOIN staff st ON st.id = se.staff_id
         LEFT JOIN services s       ON s.id = se.category_id
         LEFT JOIN subcategories sc ON sc.id = se.subcategory_id
         LEFT JOIN payments p       ON p.service_entry_id = se.id AND COALESCE(p.is_reversal, FALSE) = FALSE
        WHERE se.id = $1
        GROUP BY se.id, se.customer_name, se.phone, se.total_charges, st.centre_id,
                 se.staff_id, st.name, s.name, sc.name`,
      [id]
    );
    const entry = result.rows[0];
    if (!entry) return res.status(404).json({ error: "Payment not found" });

    const { role, centre_id: userCentre, id: userId } = req.user;
    const isManager = ["admin", "superadmin", "supervisor"].includes(role);
    const sameCentre = role === "superadmin" || String(entry.centre_id) === String(userCentre);
    const canSee = sameCentre && (isManager || String(entry.staff_id) === String(userId));
    if (!canSee) return res.status(403).json({ code: "NO_ACCESS", error: "You can't see this payment" });

    res.json(entry);
  } catch (err) {
    console.error("Payment mention lookup error:", err);
    res.status(500).json({ error: "Failed to load payment" });
  }
});

// Token card (a "token" mention in a chat message). Same centre rule as the
// tokens list (GET /api/servicemanagement/tokens): anyone at the token's own
// centre can see it, a superadmin can see any.
router.get("/mentions/token/:id", authenticateToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid token id" });

    const result = await pool.query(
      `SELECT t.id, t.token_id, t.centre_id, t.customer_name, t.phone, t.status, t.type,
              t.staff_id, t.created_at, c.name AS centre_name, s.name AS service_name,
              sc.name AS subcategory_name, cmp.name AS campaign_name, st.name AS staff_name,
              st_track.id AS tracking_id
         FROM tokens t
         JOIN centres c ON t.centre_id = c.id
         LEFT JOIN services s       ON t.category_id = s.id
         LEFT JOIN subcategories sc ON t.subcategory_id = sc.id
         LEFT JOIN campaigns cmp    ON t.campaign_id = cmp.id
         LEFT JOIN staff st        ON t.staff_id::integer = st.id
         LEFT JOIN LATERAL (
           SELECT trk.id
             FROM service_entries se
             JOIN service_tracking trk ON trk.service_entry_id = se.id
            WHERE se.token_id = t.token_id
            ORDER BY trk.updated_at DESC
            LIMIT 1
         ) st_track ON TRUE
        WHERE t.id = $1`,
      [id]
    );
    const token = result.rows[0];
    if (!token) return res.status(404).json({ error: "Token not found" });

    const { role, centre_id: userCentre } = req.user;
    const sameCentre = role === "superadmin" || String(token.centre_id) === String(userCentre);
    if (!sameCentre) return res.status(403).json({ code: "NO_ACCESS", error: "You can't see this token" });

    res.json(token);
  } catch (err) {
    console.error("Token mention lookup error:", err);
    res.status(500).json({ error: "Failed to load token" });
  }
});

// Leave request card (a "leave" mention in a chat message). Same rule as
// GET /api/salary/leaves: the leave's own staff member sees it, or an
// admin/superadmin sees any leave in their centre (approval is admin-only,
// so a supervisor sees only their own, same as the leave list itself).
router.get("/mentions/leave/:id", authenticateToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid leave id" });

    const result = await pool.query(
      `SELECT l.id, l.staff_id, l.type, l.from_date, l.to_date, l.reason, l.leave_duration,
              l.leave_time, l.status, l.applied_date,
              s.name AS staff_name, s.department, s.centre_id
         FROM leaves l
         JOIN staff s ON s.id = l.staff_id
        WHERE l.id = $1`,
      [id]
    );
    const leave = result.rows[0];
    if (!leave) return res.status(404).json({ error: "Leave request not found" });

    const { role, centre_id: userCentre, id: userId } = req.user;
    const isManager = role === "admin" || role === "superadmin";
    const sameCentre = role === "superadmin" || String(leave.centre_id) === String(userCentre);
    const canSee = isManager ? sameCentre : String(leave.staff_id) === String(userId);
    if (!canSee) return res.status(403).json({ code: "NO_ACCESS", error: "You can't see this leave request" });

    res.json(leave);
  } catch (err) {
    console.error("Leave mention lookup error:", err);
    res.status(500).json({ error: "Failed to load leave request" });
  }
});

/* ================================
   ASSIGN CONVERSATION (The "Baton Pass")
================================ */
router.patch("/conversation/:conversationId/assign", authenticateToken, async (req, res) => {
  const client = await pool.connect();
  try {
    const { conversationId } = req.params;
    const { staff_id } = req.body;
    const userId = req.user.id;
    const userRole = req.user.role;

    // Verify permission
    const hasAccess = await checkConversationAccess(conversationId, userId);
    if (!hasAccess && userRole !== 'superadmin' && userRole !== 'admin') {
      return res.status(403).json({ error: "Not authorized to assign this conversation" });
    }

    await client.query('BEGIN');

    // 1. Get the CURRENT owner before we change it
    const currentConv = await client.query('SELECT assigned_staff_id FROM chat_conversations WHERE id = $1', [conversationId]);
    const previousOwnerId = currentConv.rows[0]?.assigned_staff_id;

    // 2. Update the conversation record
    const updateRes = await client.query(
      `UPDATE chat_conversations SET assigned_staff_id = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [staff_id || null, conversationId]
    );

    if (updateRes.rows.length === 0) throw new Error("Conversation not found");

    // 3. REMOVE the previous owner from participants (if they exist and are different from the new owner)
    if (previousOwnerId && String(previousOwnerId) !== String(staff_id)) {
      await client.query(
        `DELETE FROM chat_participants WHERE conversation_id = $1 AND staff_id = $2 AND role = 'owner'`, 
        [conversationId, previousOwnerId]
      );
      
      // Tell the old owner's frontend to remove this chat from their sidebar immediately
      if (req.io) {
        req.io.to(`user:${previousOwnerId}`).emit('conversation_deleted', { conversationId: parseInt(conversationId) });
      }
    }

    // 4. ADD the new owner
    if (staff_id) {
        await client.query(
          `INSERT INTO chat_participants (conversation_id, staff_id, participant_type, role, joined_at)
           VALUES ($1, $2, 'staff', 'owner', NOW())
           ON CONFLICT (conversation_id, staff_id) DO UPDATE SET role = 'owner'`,
          [conversationId, staff_id]
        );
        
        const convRes = await client.query(
          `SELECT c.id, c.name, c.is_group, c.channel, c.context_type, c.context_id, c.phone_number AS context_identifier, c.name AS context_name, c.status, c.assigned_staff_id, c.centre_id,
             (
               SELECT COALESCE(
                 json_agg(
                   json_build_object('staff_id', p.staff_id, 'name', s.name, 'role', s.role, 'photo', s.photo, 'member_role', p.role, 'centre_name', c_staff.name)
                 ), '[]'::json
               )
               FROM chat_participants p
               JOIN staff s ON p.staff_id = s.id
               LEFT JOIN centres c_staff ON s.centre_id = c_staff.id
               WHERE p.conversation_id = c.id
             ) as participants
           FROM chat_conversations c WHERE c.id = $1`, [conversationId]
        );

        const fullConversation = convRes.rows[0];

        if (req.io) {
           req.io.to(`user:${staff_id}`).emit("added_to_conversation", fullConversation);
        }

        // Trigger Notification using the universal template (Ensures category matches perfectly)
        try {
          const chatName = fullConversation.context_name || fullConversation.context_identifier || fullConversation.name || 'a customer';
          
          await notificationService.createBulkNotifications({
            recipientStaffIds: [staff_id], 
            senderStaffId: userId,            
            centreId: fullConversation.centre_id || req.user.centre_id,           
            relatedEntityType: 'conversation',
            relatedEntityId: conversationId,
            conversationId: conversationId,  
            // 🔥 Hardcoded exactly to your system's required format
            type: 'system',
            category: 'communication',
            title: '👤 Chat Assigned to You',
            message: `You have been assigned to handle the chat with ${chatName}.`,
            priority: 'high'
          });
        } catch (notifErr) {
          console.error("Non-fatal: Failed to trigger assignment notification", notifErr);
        }
    }

    // 5. Broadcast general update to the room
    if (req.io) {
       req.io.to(`conversation:${conversationId}`).emit("conversation_updated", {
          conversationId: parseInt(conversationId),
          assigned_staff_id: staff_id || null
       });
    }

    await client.query('COMMIT');
    res.json({ success: true, assigned_staff_id: staff_id || null });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error("Assign error:", err);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});


/* ================================
   GROUP MEMBERS (add / remove / leave / group admins / rename)
================================ */

// The conversation as the Messenger list expects it (same shape as GET /conversations).
async function loadConversationForClient(conversationId, db = pool) {
  const { rows } = await db.query(
    `SELECT c.id, c.name, c.is_group, c.channel, c.context_type, c.context_id,
            c.phone_number AS context_identifier, c.name AS context_name, c.status,
            c.assigned_staff_id, c.customer_id, c.centre_id, c.created_by, c.last_message_at,
            (SELECT COALESCE(json_agg(json_build_object(
                      'staff_id', p.staff_id, 'name', s.name, 'role', s.role, 'photo', s.photo, 'member_role', p.role,
                      'member_role', p.role, 'joined_at', p.joined_at, 'centre_name', cs.name)
                    ORDER BY (p.role = 'owner') DESC, s.name), '[]'::json)
               FROM chat_participants p
               JOIN staff s ON s.id = p.staff_id
               LEFT JOIN centres cs ON cs.id = s.centre_id
              WHERE p.conversation_id = c.id AND p.participant_type = 'staff') AS participants
       FROM chat_conversations c
      WHERE c.id = $1`,
    [conversationId]
  );
  return rows[0] || null;
}

// Only plain internal group chats have editable members. Team chats follow their team,
// service / customer chats follow the work they belong to;
// WhatsApp / portal chats use "Assigned to".
const hasEditableMembers = (c) =>
  !!c && c.status !== "deleted" && (c.channel || "internal") === "internal" && c.is_group && !c.context_type;

// Group admins: the chat's owners, plus admins and superadmins who are in the chat.
async function memberAccess(conversationId, user) {
  if (!Number.isInteger(conversationId)) return { conversation: null, isMember: false, canManage: false };
  const { rows: convRows } = await pool.query(`SELECT * FROM chat_conversations WHERE id = $1`, [conversationId]);
  const { rows } = await pool.query(
    `SELECT role FROM chat_participants WHERE conversation_id = $1 AND staff_id = $2`,
    [conversationId, user.id]
  );
  const isMember = rows.length > 0;
  const canManage = isMember && (rows[0].role === "owner" || user.role === "admin" || user.role === "superadmin");
  return { conversation: convRows[0], isMember, canManage };
}

const staffNames = async (ids) => {
  if (!ids.length) return [];
  const { rows } = await pool.query(`SELECT id, name FROM staff WHERE id = ANY($1::int[])`, [ids]);
  return ids.map((id) => rows.find((r) => r.id === id)?.name).filter(Boolean);
};

const actorName = async (req) => (await staffNames([Number(req.user.id)]))[0] || "Someone";

const joinNames = (names) =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

// Tell everyone in the chat (and anyone just removed) about the new member list.
async function broadcastMembers(req, conversationId, { added = [], removed = [], reason = "removed" } = {}) {
  const full = await loadConversationForClient(conversationId);
  if (!req.io || !full) return full;
  for (const p of full.participants) {
    const event = added.includes(p.staff_id) ? "added_to_conversation" : "conversation_members_updated";
    req.io.to(`user:${p.staff_id}`).emit(event, full);
  }
  for (const id of removed) {
    req.io.to(`user:${id}`).emit("conversation_deleted", { conversationId: Number(conversationId), reason });
  }
  return full;
}

const systemNote = async (req, conversationId, text) => {
  try {
    await sendSystemMessage(conversationId, text, req.io);
    await pool.query(`UPDATE chat_conversations SET last_message_at = NOW() WHERE id = $1`, [conversationId]);
  } catch (err) {
    console.error("Non-fatal: member system message failed", err);
  }
};

// Add staff. Body: { staff_ids: [..] }
router.post("/conversation/:conversationId/participants", authenticateToken, async (req, res) => {
  try {
    const conversationId = Number(req.params.conversationId);
    const { conversation, canManage } = await memberAccess(conversationId, req.user);
    if (!hasEditableMembers(conversation)) return res.status(400).json({ error: "Members of this chat can't be changed" });
    if (!canManage) return res.status(403).json({ error: "Only group admins can add people" });

    const requested = [...new Set((req.body?.staff_ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!requested.length) return res.status(400).json({ error: "Pick at least one person" });

    const { rows: valid } = await pool.query(
      `SELECT s.id FROM staff s
        WHERE s.id = ANY($1::int[]) AND s.status = 'Active'
          AND NOT EXISTS (SELECT 1 FROM chat_participants p WHERE p.conversation_id = $2 AND p.staff_id = s.id)`,
      [requested, conversationId]
    );
    const added = valid.map((r) => r.id);
    if (!added.length) {
      const { rows: inChat } = await pool.query(
        `SELECT 1 FROM chat_participants WHERE conversation_id = $1 AND staff_id = ANY($2::int[]) LIMIT 1`,
        [conversationId, requested]
      );
      return res.status(400).json({ error: inChat.length ? "They are already in this chat" : "Pick active staff members" });
    }

    for (const id of added) {
      await pool.query(
        `INSERT INTO chat_participants (conversation_id, staff_id, participant_type, role, joined_at)
         VALUES ($1, $2, 'staff', 'member', NOW()) ON CONFLICT DO NOTHING`,
        [conversationId, id]
      );
    }

    const actor = await actorName(req);
    await systemNote(req, conversationId, `${actor} added ${joinNames(await staffNames(added))}`);
    const full = await broadcastMembers(req, conversationId, { added });

    try {
      await notificationService.createBulkNotifications({
        recipientStaffIds: added,
        senderStaffId: req.user.id,
        centreId: req.user.centre_id,
        relatedEntityType: "conversation",
        relatedEntityId: conversationId,
        conversationId,
        type: "system",
        category: "communication",
        title: "👥 Added to a group",
        message: `${actor} added you to ${conversation.name || "a group chat"}.`,
        priority: "medium",
      });
    } catch (notifErr) {
      console.error("Non-fatal: add member notification failed", notifErr);
    }

    res.json(full);
  } catch (err) {
    console.error("Add members error:", err);
    res.status(500).json({ error: "Couldn't add people to this chat" });
  }
});

// Remove someone, or leave (your own id).
router.delete("/conversation/:conversationId/participants/:staffId", authenticateToken, async (req, res) => {
  const client = await pool.connect();
  try {
    const conversationId = Number(req.params.conversationId);
    const staffId = Number(req.params.staffId);
    if (!Number.isInteger(staffId)) return res.status(400).json({ error: "Invalid staff member" });
    const leaving = staffId === Number(req.user.id);
    const { conversation, isMember, canManage } = await memberAccess(conversationId, req.user);
    if (!hasEditableMembers(conversation)) return res.status(400).json({ error: "Members of this chat can't be changed" });
    if (leaving ? !isMember : !canManage) return res.status(403).json({ error: "Only group admins can remove people" });

    const actor = await actorName(req);
    const [name] = await staffNames([staffId]);

    await client.query("BEGIN");
    const { rows: gone } = await client.query(
      `DELETE FROM chat_participants WHERE conversation_id = $1 AND staff_id = $2 RETURNING role`,
      [conversationId, staffId]
    );
    if (!gone.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "They are not in this chat" });
    }
    // When the last group admin goes, the longest-standing member takes over.
    const { rows: owners } = await client.query(
      `SELECT 1 FROM chat_participants WHERE conversation_id = $1 AND role = 'owner' AND participant_type = 'staff'`,
      [conversationId]
    );
    if (gone[0].role === "owner" && !owners.length) {
      await client.query(
        `UPDATE chat_participants SET role = 'owner'
          WHERE conversation_id = $1 AND staff_id = (
            SELECT staff_id FROM chat_participants WHERE conversation_id = $1 AND participant_type = 'staff'
             ORDER BY joined_at, staff_id LIMIT 1)`,
        [conversationId]
      );
    }
    // Their own tags shouldn't stay on a chat they can no longer open.
    await client.query(
      `DELETE FROM staff_tag_conversations lc USING staff_tags l
        WHERE lc.tag_id = l.id AND l.staff_id = $1 AND lc.conversation_id = $2`,
      [staffId, conversationId]
    );
    await client.query("COMMIT");

    await systemNote(req, conversationId, leaving ? `${name || "Someone"} left` : `${actor} removed ${name || "a member"}`);
    res.json(await broadcastMembers(req, conversationId, { removed: [staffId], reason: leaving ? "left" : "removed" }));
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Remove member error:", err);
    res.status(500).json({ error: "Couldn't remove them from this chat" });
  } finally {
    client.release();
  }
});

// Make someone a group admin, or a normal member again. Body: { member_role: 'owner' | 'member' }
router.patch("/conversation/:conversationId/participants/:staffId", authenticateToken, async (req, res) => {
  try {
    const conversationId = Number(req.params.conversationId);
    const staffId = Number(req.params.staffId);
    if (!Number.isInteger(staffId)) return res.status(400).json({ error: "Invalid staff member" });
    const role = req.body?.member_role === "owner" ? "owner" : "member";
    const { conversation, canManage } = await memberAccess(conversationId, req.user);
    if (!hasEditableMembers(conversation)) return res.status(400).json({ error: "Members of this chat can't be changed" });
    if (!canManage) return res.status(403).json({ error: "Only group admins can do this" });

    if (role === "member") {
      const { rows } = await pool.query(
        `SELECT COUNT(*)::int AS n FROM chat_participants WHERE conversation_id = $1 AND role = 'owner' AND staff_id <> $2`,
        [conversationId, staffId]
      );
      if (!rows[0].n) return res.status(400).json({ error: "A group needs at least one admin" });
    }

    const { rowCount } = await pool.query(
      `UPDATE chat_participants SET role = $1 WHERE conversation_id = $2 AND staff_id = $3`,
      [role, conversationId, staffId]
    );
    if (!rowCount) return res.status(404).json({ error: "They are not in this chat" });

    res.json(await broadcastMembers(req, conversationId));
  } catch (err) {
    console.error("Member role error:", err);
    res.status(500).json({ error: "Couldn't change their role" });
  }
});

// Rename a group. Body: { name }
router.patch("/conversation/:conversationId/name", authenticateToken, async (req, res) => {
  try {
    const conversationId = Number(req.params.conversationId);
    const name = String(req.body?.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
    if (!name) return res.status(400).json({ error: "Give the group a name" });
    const { conversation, canManage } = await memberAccess(conversationId, req.user);
    if (!hasEditableMembers(conversation)) return res.status(400).json({ error: "This chat can't be renamed" });
    if (!canManage) return res.status(403).json({ error: "Only group admins can rename the group" });

    await pool.query(`UPDATE chat_conversations SET name = $1, updated_at = NOW() WHERE id = $2`, [name, conversationId]);
    await systemNote(req, conversationId, `${await actorName(req)} renamed the group to "${name}"`);
    res.json(await broadcastMembers(req, conversationId));
  } catch (err) {
    console.error("Rename group error:", err);
    res.status(500).json({ error: "Couldn't rename the group" });
  }
});

/* ================================
   CUSTOMER CONVERSATIONS (customer profile → Messages)
================================ */

// A customer's chat about one booking with the staff member handling it is
// private to that staff member (and admins); every other customer chat is
// shared by the staff of its centre.
const isPrivateBookingChat = (c) => c.channel === "portal" && c.context_type === "customer_service";

function canOpenCustomerConversation(user, c, isParticipant) {
  if (user.role === "superadmin") return true;
  if (isParticipant) return true;
  if (String(c.centre_id) !== String(user.centre_id)) return false;
  if (isPrivateBookingChat(c)) return user.role === "admin";
  return true;
}

const phoneVariants = (phone) => {
  const digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return [];
  const last10 = digits.slice(-10);
  return [...new Set([digits, last10, `91${last10}`, `+91${last10}`])];
};

// WhatsApp and portal conversations for one customer, newest first, limited to
// what this staff member may open.
router.get("/customer/:customerId/conversations", authenticateToken, async (req, res) => {
  try {
    const customerId = Number(req.params.customerId);
    if (!Number.isInteger(customerId)) return res.status(400).json({ error: "Invalid customer" });

    const { rows: cust } = await pool.query(`SELECT id, name, primary_phone FROM customers WHERE id = $1`, [customerId]);
    if (!cust[0]) return res.status(404).json({ error: "Customer not found" });

    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.channel, c.context_type, c.context_id, c.centre_id, c.customer_id,
              c.phone_number, c.status, c.last_message_at,
              ce.name AS centre_name,
              cs.application_number,
              sv.name AS service_name,
              st.name AS assigned_staff_name,
              EXISTS (SELECT 1 FROM chat_participants p WHERE p.conversation_id = c.id AND p.staff_id = $2) AS is_participant,
              (SELECT m.message FROM chat_messages m WHERE m.conversation_id = c.id AND m.is_deleted = false
                ORDER BY m.created_at DESC LIMIT 1) AS last_message,
              (SELECT m.sender_type FROM chat_messages m WHERE m.conversation_id = c.id AND m.is_deleted = false
                ORDER BY m.created_at DESC LIMIT 1) AS last_sender_type
         FROM chat_conversations c
         LEFT JOIN centres ce ON ce.id = c.centre_id
         LEFT JOIN customer_services cs ON c.context_type = 'customer_service' AND cs.id = c.context_id
         LEFT JOIN services sv ON sv.id = cs.service_id
         LEFT JOIN staff st ON st.id = cs.assigned_staff_id
        WHERE c.status <> 'deleted'
          AND c.channel IN ('whatsapp', 'portal')
          AND (c.customer_id = $1 OR (c.channel = 'whatsapp' AND c.phone_number = ANY($3::text[])))
        ORDER BY c.last_message_at DESC NULLS LAST, c.id DESC`,
      [customerId, req.user.id, phoneVariants(cust[0].primary_phone)]
    );

    res.json(rows.filter((c) => canOpenCustomerConversation(req.user, c, c.is_participant)));
  } catch (err) {
    console.error("Error fetching customer conversations:", err);
    res.status(500).json({ error: "Couldn't load this customer's conversations" });
  }
});

// Join a customer conversation (so it shows in Messenger), if allowed.
router.post("/conversation/:id/join", authenticateToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await pool.query(`SELECT * FROM chat_conversations WHERE id = $1 AND status <> 'deleted'`, [id]);
    const c = rows[0];
    if (!c) return res.status(404).json({ error: "Conversation not found" });

    const isParticipant = await checkConversationAccess(id, req.user.id);
    if (!canOpenCustomerConversation(req.user, c, isParticipant)) {
      return res.status(403).json({ error: "You can't open this conversation" });
    }
    if (!isParticipant) {
      await pool.query(
        `INSERT INTO chat_participants (conversation_id, staff_id, participant_type, role, joined_at)
         VALUES ($1, $2, 'staff', 'member', NOW()) ON CONFLICT DO NOTHING`,
        [id, req.user.id]
      );
    }
    if (c.status === "archived") {
      await pool.query(`UPDATE chat_conversations SET status = 'active', archived_at = NULL WHERE id = $1`, [id]);
    }
    res.json({ success: true, conversation_id: id });
  } catch (err) {
    console.error("Error joining conversation:", err);
    res.status(500).json({ error: "Couldn't open this conversation" });
  }
});

export default router;