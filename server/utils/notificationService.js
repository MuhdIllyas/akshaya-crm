import pool from '../db.js';
import socketNotifications from '../utils/socketNotifications.js';
import { NOTIFICATION_TYPES } from '../utils/notificationTemplates.js';
import { pushNotification } from '../utils/push.js';
import { deviceParam, shownOnSql } from '../utils/notificationDevices.js';

// Unread in all, and as a computer and a phone show it (see notificationDevices.js)
const unreadCounts = async (staffId) => {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS unread,
            (COUNT(*) FILTER (WHERE ${shownOnSql('desk')}))::int AS unread_desk,
            (COUNT(*) FILTER (WHERE ${shownOnSql('phone')}))::int AS unread_phone
       FROM notifications n WHERE n.recipient_staff_id = $1 AND n.is_read = false`,
    [staffId]
  );
  return rows[0];
};

// 🔥 UPDATED: Uses 'pool' instead of 'client' so it reads committed data outside the transaction
const syncUnreadCount = async (staffId) => {
  const counts = await unreadCounts(staffId);
  socketNotifications.emitUnreadCount(staffId, counts);
  return counts.unread;
};

const notificationService = {

  /** { unread, unread_desk, unread_phone } */
  getUnreadCounts: unreadCounts,  

  async getPaginatedNotifications(staffId, queryParams) {
    const { page = 1, limit = 50, unread, type, category, device } = queryParams;
    const offset = (page - 1) * limit;

    // 🔥 ADDED LEFT JOINS TO GRAB NAMES
    let baseQuery = `
      FROM notifications n
      LEFT JOIN staff s ON n.sender_staff_id = s.id
      LEFT JOIN centres c ON n.centre_id = c.id
      WHERE n.recipient_staff_id = $1
    `;
    const params = [staffId];
    let paramIdx = 2;

    if (unread === 'true') baseQuery += ` AND n.is_read = false`;
    if (deviceParam(device)) baseQuery += ` AND ${shownOnSql(device)}`;
    if (type) { baseQuery += ` AND n.type = $${paramIdx++}`; params.push(type); }
    if (category) { baseQuery += ` AND n.category = $${paramIdx++}`; params.push(category); }

    const countRes = await pool.query(`SELECT COUNT(*) ${baseQuery}`, params);
    const total = parseInt(countRes.rows[0].count, 10);

    // 🔥 SELECT THE NEW FIELDS
    const dataQuery = `
      SELECT n.*, 
             s.name AS sender_name, 
             s.role AS sender_role, 
             c.name AS centre_name 
      ${baseQuery} 
      ORDER BY 
        n.is_pinned DESC, 
        n.created_at DESC 
      LIMIT $${paramIdx++} OFFSET $${paramIdx}
    `;
    params.push(limit, offset);
    const dataRes = await pool.query(dataQuery, params);

    return {
      notifications: dataRes.rows,
      pagination: {
        page: parseInt(page, 10), limit: parseInt(limit, 10),
        total, pages: Math.ceil(total / limit)
      }
    };
  },

  async createNotification({
    recipientStaffId,
    senderStaffId = null,
    centreId = null,
    relatedEntityType = null,
    relatedEntityId = null,
    conversationId = null,
    // The following come spread from the template factory
    type,
    category,
    title,
    message,
    priority,
    metadata = {}
  }) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let notification;
      let isUpdate = false; // Track if we are updating or creating

      // 1. DEDUPLICATION LOGIC (WhatsApp / Messages)
      if (type === NOTIFICATION_TYPES.WHATSAPP_MESSAGE && conversationId) {
        const existingRes = await client.query(
          `SELECT id, metadata FROM notifications 
           WHERE recipient_staff_id = $1 AND type = $2 AND conversation_id = $3 AND is_read = false LIMIT 1`,
          [recipientStaffId, type, conversationId]
        );

        if (existingRes.rows.length > 0) {
          const existingId = existingRes.rows[0].id;
          const oldMetadata = existingRes.rows[0].metadata || {};
          const msgCount = (oldMetadata.messageCount || 1) + 1;
          
          notification = (await client.query(
            `UPDATE notifications SET title = $1, message = $2, metadata = $3, created_at = NOW() WHERE id = $4 RETURNING *`,
            [`New WhatsApp Messages (${msgCount})`, message, { ...oldMetadata, ...metadata, messageCount: msgCount }, existingId]
          )).rows[0];
          
          isUpdate = true;
        }
      }

      // 2. INSERT LOGIC (If no deduplication occurred)
      if (!notification) {
        notification = (await client.query(
          `INSERT INTO notifications (
            recipient_staff_id, sender_staff_id, centre_id, type, category, title, 
            message, priority, related_entity_type, related_entity_id, 
            conversation_id, metadata, is_read, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, false, NOW()) RETURNING *`,
          [recipientStaffId, senderStaffId, centreId, type, category, title, message, priority, relatedEntityType, relatedEntityId, conversationId, metadata]
        )).rows[0];
      }

      // 🔥 3. ENRICH THE NOTIFICATION (Join names before emitting)
      const enrichedRes = await client.query(`
        SELECT n.*, 
               s.name AS sender_name, 
               s.role AS sender_role, 
               c.name AS centre_name 
        FROM notifications n
        LEFT JOIN staff s ON n.sender_staff_id = s.id
        LEFT JOIN centres c ON n.centre_id = c.id
        WHERE n.id = $1
      `, [notification.id]);
      
      const enrichedNotification = enrichedRes.rows[0];

      // 4. 🔥 COMMIT THE TRANSACTION FIRST
      await client.query('COMMIT');

      // 5. EMIT SOCKETS SECURELY AFTER COMMIT
      if (isUpdate) {
        socketNotifications.emitNotificationUpdated(recipientStaffId, enrichedNotification);
      } else {
        socketNotifications.emitNotification(recipientStaffId, enrichedNotification);
      }
      
      // Phone notification bar (title only, best effort; see utils/push.js)
      pushNotification(enrichedNotification);

      // Update the badge count securely
      await syncUnreadCount(recipientStaffId);

      return enrichedNotification;

    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  },

  async createBulkNotifications({
    recipientStaffIds,
    senderStaffId = null,
    centreId = null,
    relatedEntityType = null,
    relatedEntityId = null,
    conversationId = null,
    // The following come spread from the template factory
    type,
    category,
    title,
    message,
    priority,
    metadata = {}
  }) {
    if (!recipientStaffIds || recipientStaffIds.length === 0) return [];
    
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      
      const insertQuery = `
        INSERT INTO notifications (
          recipient_staff_id, 
          sender_staff_id, 
          centre_id,
          type, 
          category, 
          title, 
          message, 
          priority, 
          related_entity_type,
          related_entity_id,
          conversation_id,
          metadata, 
          is_read, 
          created_at
        )
        SELECT 
          unnest($1::int[]), 
          $2, 
          $3,
          $4, 
          $5, 
          $6, 
          $7, 
          $8, 
          $9,
          $10,
          $11,
          $12::jsonb, 
          false, 
          NOW()
        RETURNING *
      `;
      
      const values = [
        recipientStaffIds, 
        senderStaffId, 
        centreId,
        type, 
        category, 
        title, 
        message, 
        priority, 
        relatedEntityType,
        relatedEntityId,
        conversationId,
        metadata
      ];
      
      const { rows } = await client.query(insertQuery, values);
      
      // 1. Gather all enriched data inside the transaction
      const enrichedNotifications = [];
      for (const row of rows) {
        const enrichedRes = await client.query(`
          SELECT n.*, 
                 s.name AS sender_name, 
                 s.role AS sender_role, 
                 c.name AS centre_name 
          FROM notifications n
          LEFT JOIN staff s ON n.sender_staff_id = s.id
          LEFT JOIN centres c ON n.centre_id = c.id
          WHERE n.id = $1
        `, [row.id]);
        enrichedNotifications.push(enrichedRes.rows[0]);
      }
      
      // 2. 🔥 COMMIT THE TRANSACTION FIRST
      await client.query('COMMIT');

      // 3. EMIT SOCKETS SECURELY AFTER COMMIT
      for (const notif of enrichedNotifications) {
        socketNotifications.emitNotification(notif.recipient_staff_id, notif);
        pushNotification(notif);
        await syncUnreadCount(notif.recipient_staff_id);
      }
      
      return rows;
    } catch (error) {
      await client.query('ROLLBACK');
      console.error("Error creating bulk notifications:", error);
      throw error;
    } finally {
      client.release();
    }
  },

  /**
   * Like createBulkNotifications, but for "update" style notifications
   * (e.g. "Voter ID SOP updated"): if a recipient still has an UNREAD
   * notification of the same type about the same thing, that one is
   * refreshed (new text, moved to the top) instead of adding another.
   * Prevents 5 saves in a row from creating 5 notifications.
   */
  async createOrBumpBulkNotifications(options) {
    // pushUpdates false: phones are told about the first one only, not each refresh
    const { recipientStaffIds, type, relatedEntityType, relatedEntityId, title, message, metadata = {}, pushUpdates = true } = options;
    if (!recipientStaffIds || recipientStaffIds.length === 0) return [];
    if (!relatedEntityType || relatedEntityId === null || relatedEntityId === undefined) {
      return this.createBulkNotifications(options);
    }

    const existingRes = await pool.query(
      `SELECT id, recipient_staff_id FROM notifications
       WHERE recipient_staff_id = ANY($1::int[]) AND type = $2
         AND related_entity_type = $3 AND related_entity_id = $4 AND is_read = false`,
      [recipientStaffIds, type, relatedEntityType, relatedEntityId]
    );
    const bumpIds = existingRes.rows.map(r => r.id);
    const alreadyNotified = new Set(existingRes.rows.map(r => Number(r.recipient_staff_id)));

    if (bumpIds.length) {
      await pool.query(
        `UPDATE notifications SET title = $1, message = $2, metadata = $3::jsonb, created_at = NOW()
         WHERE id = ANY($4::int[])`,
        [title, message, metadata, bumpIds]
      );
      const enriched = await pool.query(`
        SELECT n.*, s.name AS sender_name, s.role AS sender_role, c.name AS centre_name
        FROM notifications n
        LEFT JOIN staff s ON n.sender_staff_id = s.id
        LEFT JOIN centres c ON n.centre_id = c.id
        WHERE n.id = ANY($1::int[])
      `, [bumpIds]);
      for (const notif of enriched.rows) {
        socketNotifications.emitNotificationUpdated(notif.recipient_staff_id, notif);
        if (pushUpdates) pushNotification(notif);
      }
    }

    const fresh = recipientStaffIds.filter(id => !alreadyNotified.has(Number(id)));
    const created = fresh.length ? await this.createBulkNotifications({ ...options, recipientStaffIds: fresh }) : [];
    return created;
  },

  async markAsRead(notificationId, staffId) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `UPDATE notifications SET is_read = true, read_at = NOW() WHERE id = $1 AND recipient_staff_id = $2 RETURNING *`,
        [notificationId, staffId]
      );
      
      if (!res.rows.length) {
        await client.query('ROLLBACK');
        return null; // Signals a 404 to the controller
      }

      // 🔥 COMMIT THE TRANSACTION FIRST
      await client.query('COMMIT');
      
      // Then sync the new badge count
      await syncUnreadCount(staffId);
      
      return res.rows[0];
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  },

  /**
   * Mark all unread notifications as read for a specific user
   * (with a device: only those that device shows)
   */
  async markAllAsRead(staffId, device = null) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      
      const updateQuery = `
        UPDATE notifications n
        SET is_read = true 
        WHERE n.recipient_staff_id = $1 AND n.is_read = false AND ${shownOnSql(deviceParam(device))}
      `;
      
      const result = await client.query(updateQuery, [staffId]);
      
      // 🔥 COMMIT THE TRANSACTION FIRST
      await client.query('COMMIT');
      
      // Instantly sync the new badge count (which will be 0) via Socket.IO
      await syncUnreadCount(staffId);
      
      return result.rowCount; // Returns how many notifications were updated
    } catch (error) {
      await client.query('ROLLBACK');
      console.error("Error marking all notifications as read:", error);
      throw error;
    } finally {
      client.release();
    }
  },

  async togglePin(notificationId, staffId) {
    try {
      // Toggle the boolean. Since this is a single query, we can just use pool.query
      const res = await pool.query(
        `UPDATE notifications 
         SET is_pinned = NOT coalesce(is_pinned, false) 
         WHERE id = $1 AND recipient_staff_id = $2 
         RETURNING *`,
        [notificationId, staffId]
      );
      
      if (!res.rows.length) return null;

      const updatedNotification = res.rows[0];

      // Emit the update so if the user has multiple tabs open, they all sync!
      socketNotifications.emitNotificationUpdated(staffId, updatedNotification);
      
      return updatedNotification;
    } catch (err) {
      console.error("Error toggling pin:", err);
      throw err;
    }
  },
  
  // (deleteNotification remains the same, assuming it's in your controller or you can add it here)
};

export default notificationService;