// routes/events.js

import express from "express";
import pool from "../db.js";
import jwt from "jsonwebtoken";
import { isStaffLike } from "../utils/roles.js";
import { billDays, canWorkBills } from "../utils/bills.js";

const router = express.Router();

/* ======================================================
   AUTH MIDDLEWARE
====================================================== */

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1];

  if (!token) {
    return res.status(401).json({
      error: "Unauthorized",
    });
  }

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({
        error: "Invalid token",
      });
    }

    req.user = user;
    next();
  });
};

router.use(authenticateToken);

/* ======================================================
   ROLE FILTER (CORRECTED)
====================================================== */

// 1. Update the function to accept requestedCentreId
const buildRoleFilter = (user, requestedCentreId) => {
  if (user.role === "superadmin") {
    // FIX: Apply centre filter for superadmin if provided
    if (requestedCentreId) {
      return { 
        query: "AND (e.centre_id = $1 OR e.visibility = 'global')", 
        values: [requestedCentreId] 
      };
    }
    return { query: "", values: [] };
  }

  if (user.role === "admin") {
    return {
      query: `AND (e.visibility = 'global' OR (e.visibility = 'centre' AND e.centre_id = $1))`,
      values: [user.centre_id],
    };
  }

  if (isStaffLike(user.role)) {
    return {
      query: `AND (e.visibility = 'global' OR (e.visibility = 'centre' AND e.centre_id = $1 AND (e.assigned_to IS NULL OR e.assigned_to = $2)))`,
      values: [user.centre_id, user.id],
    };
  }
};

/* ======================================================
   GET EVENTS (UNIFIED FEED)
====================================================== */

router.get("/", async (req, res) => {
  const client = await pool.connect();
  try {
    const {
      start, end, type, event_type, priority, visibility, 
      centre_id, centreId // <-- catch both formats
    } = req.query;

    // Standardize the target centre
    const targetCentre = centre_id || centreId;

    const roleFilter = buildRoleFilter(req.user, targetCentre);

    let conditions = [];
    let values = [...roleFilter.values];
    let idx = values.length + 1;

    /* ======================================================
       DATE FILTER
    ====================================================== */

    if (start && end) {
      conditions.push(`
        (
          e.date BETWEEN $${idx} AND $${idx + 1}
          OR e.start_datetime BETWEEN $${idx} AND $${idx + 1}
        )
      `);

      values.push(start, end);
      idx += 2;
    }

    /* ======================================================
       TYPE FILTER
    ====================================================== */

    if (type) {
      conditions.push(`e.type = $${idx}`);
      values.push(type);
      idx++;
    }

    if (event_type) {
      conditions.push(`e.event_type = $${idx}`);
      values.push(event_type);
      idx++;
    }

    if (priority) {
      conditions.push(`e.priority = $${idx}`);
      values.push(priority);
      idx++;
    }

    if (visibility) {
      conditions.push(`e.visibility = $${idx}`);
      values.push(visibility);
      idx++;
    }

    const whereClause =
      conditions.length > 0
        ? `AND ${conditions.join(" AND ")}`
        : "";

    /* ======================================================
       1. MANUAL EVENTS
    ====================================================== */

    const manualEventsQuery = `
      SELECT
        e.id,
        e.title,
        e.description,
        e.date,
        e.start_datetime,
        e.end_datetime,
        e.type,
        e.event_type,
        e.priority,
        e.status,
        e.visibility,
        e.created_at,
        e.centre_id,
        e.related_service_id,
        e.related_task_id,
        s.name AS service_name,
        st.name AS assigned_staff_name,
        'calendar_event' AS source
      FROM calendar_events e
      LEFT JOIN services s
        ON s.id = e.related_service_id
      LEFT JOIN staff st
        ON st.id = e.assigned_to

      -- FIX 1: Filter out the mirrored duplicate tasks
      WHERE e.related_task_id IS NULL
      ${roleFilter.query}
      ${whereClause}

      ORDER BY
        COALESCE(e.start_datetime, e.date) ASC
    `;

    const manualEventsRes = await client.query(
      manualEventsQuery,
      values
    );

    /* ======================================================
       2. TASK EVENTS
    ====================================================== */

    let taskFilter = "";
    let taskValues = [];

    if (isStaffLike(req.user.role)) {
      taskFilter = `AND t.assigned_to = $1`;
      taskValues.push(req.user.id);
    } else if (req.user.role === "admin") {
      taskFilter = `AND t.centre_id = $1`;
      taskValues.push(req.user.centre_id);
    } else if (req.user.role === "superadmin" && targetCentre) {
      // FIX: Apply to superadmin
      taskFilter = `AND t.centre_id = $1`;
      taskValues.push(targetCentre);
    }

    const tasksQuery = `
      SELECT
        t.id,
        t.title,
        t.description,
        t.due_date AS date,
        NULL AS start_datetime,
        NULL AS end_datetime,
        'task' AS type,

        -- FIX 2: Stop forcing tasks to look like deadlines
        'task' AS event_type,

        t.priority,
        t.status,
        'centre' AS visibility,
        t.created_at,
        t.centre_id,
        t.related_service_id,
        t.related_service_entry_id,
        t.assigned_to,
        CASE
          WHEN sub.name IS NOT NULL THEN COALESCE(es.name, s.name) || ' - ' || sub.name
          ELSE COALESCE(es.name, s.name)
        END AS service_name,
        se.customer_name,
        trk.id AS tracking_id,
        st.name AS assigned_staff_name,
        'task' AS source

      FROM tasks t
      LEFT JOIN services s
        ON s.id = t.related_service_id
      LEFT JOIN service_entries se
        ON se.id = t.related_service_entry_id
      LEFT JOIN services es
        ON es.id = se.category_id
      LEFT JOIN subcategories sub
        ON sub.id = se.subcategory_id
      LEFT JOIN LATERAL (
        SELECT tr.id
        FROM service_tracking tr
        WHERE tr.service_entry_id = se.id
        ORDER BY tr.updated_at DESC NULLS LAST, tr.id DESC
        LIMIT 1
      ) trk ON true
      LEFT JOIN staff st
        ON st.id = t.assigned_to

      WHERE t.due_date IS NOT NULL
        AND t.status <> 'cancelled'
      ${taskFilter}
    `;

    const taskRes = await client.query(
      tasksQuery,
      taskValues
    );

    /* ======================================================
      3A. EXPIRY EVENTS
    ====================================================== */

    // Once the expiry date has passed the reminder is no longer useful: the entry stays,
    // its calendar event goes. "Today" is India's date, not the server's.
    const EXPIRY_TODAY = "(NOW() AT TIME ZONE 'Asia/Kolkata')::date";
    const DELIVERY_GRACE_DAYS = 30;
    let expiryFilter = "";
    let expiryValues = [];

    if (isStaffLike(req.user.role)) {
      expiryFilter = `WHERE se.staff_id = $1 AND se.expiry_date IS NOT NULL AND se.is_expiry_dismissed = FALSE AND se.expiry_date >= ${EXPIRY_TODAY}`;
      expiryValues.push(req.user.id);
    } else if (req.user.role === "admin") {
      expiryFilter = `WHERE sf.centre_id = $1 AND se.expiry_date IS NOT NULL AND se.is_expiry_dismissed = FALSE AND se.expiry_date >= ${EXPIRY_TODAY}`;
      expiryValues.push(req.user.centre_id);
    } else {
      // FIX: Apply to superadmin
      if (targetCentre) {
        expiryFilter = `WHERE sf.centre_id = $1 AND se.expiry_date IS NOT NULL AND se.is_expiry_dismissed = FALSE AND se.expiry_date >= ${EXPIRY_TODAY}`;
        expiryValues.push(targetCentre);
      } else {
        expiryFilter = `WHERE se.expiry_date IS NOT NULL AND se.is_expiry_dismissed = FALSE AND se.expiry_date >= ${EXPIRY_TODAY}`;
      }
    }

    const expiryQuery = `
      SELECT
        se.id,
        se.customer_name,
        sv.name AS service_name,
        sc.name AS subcategory_name,
        se.expiry_date,
        se.staff_id AS assigned_to,
        sf.name AS staff_name,
        sf.centre_id, -- 🔥 FIX: Added missing centre_id so frontend can filter it!
        (SELECT id FROM service_tracking WHERE service_entry_id = se.id ORDER BY updated_at DESC LIMIT 1) AS tracking_id
      FROM service_entries se
      LEFT JOIN services sv ON sv.id = se.category_id
      LEFT JOIN subcategories sc ON sc.id = se.subcategory_id
      LEFT JOIN staff sf ON sf.id = se.staff_id
      ${expiryFilter} AND sv.service_kind IS DISTINCT FROM 'bill' -- a bill comes back, it doesn't expire: see 3A-2
    `;

    const expiryRes = await client.query(
      expiryQuery,
      expiryValues
    );

    /* ======================================================
      BUILD EXPIRY EVENTS
    ====================================================== */

    const expiryEvents = [];

    expiryRes.rows.forEach((row) => {

      if (!row.expiry_date) return;

      const fullServiceName = row.subcategory_name
        ? `${row.service_name} - ${row.subcategory_name}`
        : row.service_name;

      expiryEvents.push({
        id: `expiry-${row.id}`,
        title: `${fullServiceName} Expiry`,
        description: row.customer_name ? `Customer: ${row.customer_name}` : null,
        date: row.expiry_date,
        start_datetime: null,
        end_datetime: null,
        type: "service",
        event_type: "expiry",
        priority: "high",
        status: "active",
        visibility: "centre",
        created_at: null,
        centre_id: row.centre_id,
        related_service_id: row.id,
        
        // 🔥 FIX 1: Send the tracking ID to the frontend!
        tracking_id: row.tracking_id, 

        service_name: fullServiceName,
        assigned_to: row.assigned_to,
        assigned_staff_name: row.staff_name,
        source: "service_expiry",
      });
    });

    /* ======================================================
      3A-2. BILLS & RENEWALS: one line a day for those who work them
    ====================================================== */

    const manager = req.user.role === "superadmin";
    const billRows = !manager && !(await canWorkBills(req.user)) ? []
      : await billDays(manager ? (targetCentre ? [parseInt(targetCentre, 10) || 0] : null) : [parseInt(req.user.centre_id, 10)]);
    const billEvents = billRows.map((r) => ({
      id: `bills-${r.centre_id}-${r.date}`,
      title: [r.look_up && `${r.look_up} to look up`, r.due && `${r.due} due`].filter(Boolean).join(", "),
      description: manager ? r.centre_name : null,
      date: r.date,
      start_datetime: null,
      end_datetime: null,
      type: "service",
      event_type: "bills",
      priority: "medium",
      status: "active",
      visibility: "centre",
      created_at: null,
      centre_id: r.centre_id,
      source: "bills",
    }));

    /* ======================================================
      3B. DELIVERY EVENTS
    ====================================================== */

      // 🔥 Added status filter to exclude completed/paid from flooding the calendar
      // A late delivery stays on the calendar for 30 days after its expected date (still work to do);
      // after that it's almost always a status nobody updated, so it drops off. It stays on the tracking page.
      // rejected applications won't be delivered, so they leave the calendar straight away
      let deliveryFilter = `WHERE tr.status NOT IN ('completed', 'paid', 'delivered', 'rejected')
        AND tr.estimated_delivery >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ${DELIVERY_GRACE_DAYS}`;
      let deliveryValues = [];

      if (isStaffLike(req.user.role)) {
        deliveryFilter += ` AND tr.assigned_to = $1`;
        deliveryValues.push(req.user.id);
      } else if (req.user.role === "admin") {
        deliveryFilter += ` AND sf.centre_id = $1`;
        deliveryValues.push(req.user.centre_id);
      } else if (req.user.role === "superadmin" && targetCentre) {
        // FIX: Apply to superadmin
        deliveryFilter += ` AND sf.centre_id = $1`;
        deliveryValues.push(targetCentre);
      }

      const deliveryQuery = `
        SELECT
          tr.id,
          tr.service_entry_id,
          se.customer_name,
          sv.name AS service_name,
          sc.name AS subcategory_name,
          tr.assigned_to,
          sf.name AS staff_name,
          sf.centre_id,
          tr.estimated_delivery
        FROM service_tracking tr
        LEFT JOIN service_entries se
          ON se.id = tr.service_entry_id
        LEFT JOIN services sv
          ON sv.id = se.category_id
        LEFT JOIN subcategories sc
          ON sc.id = se.subcategory_id
        LEFT JOIN staff sf
          ON sf.id = tr.assigned_to
        ${deliveryFilter}
      `;

      const deliveryRes = await client.query(
        deliveryQuery,
        deliveryValues
      );

    /* ======================================================
      BUILD DELIVERY EVENTS
    ====================================================== */

    const deliveryEvents = [];

    deliveryRes.rows.forEach((row) => {

      if (!row.estimated_delivery) return;

      const fullServiceName = row.subcategory_name
        ? `${row.service_name} - ${row.subcategory_name}`
        : row.service_name;

      deliveryEvents.push({
        id: `delivery-${row.id}`,
        title: `${fullServiceName} Delivery`,
        description: row.customer_name ? `Customer: ${row.customer_name}` : null,
        date: row.estimated_delivery,
        start_datetime: null,
        end_datetime: null,
        type: "service",
        event_type: "deadline",
        priority: "medium",
        status: "active",
        visibility: "centre",
        created_at: null,
        centre_id: row.centre_id,
        
        // 🔥 FIX 2: Explicitly pass the IDs
        related_service_id: row.service_entry_id,
        tracking_id: row.id, 

        service_name: fullServiceName,
        assigned_to: row.assigned_to,
        assigned_staff_name: row.staff_name,
        source: "service_delivery",
      });
    });

    /* ======================================================
      COMBINE SERVICE EVENTS
    ====================================================== */

    const serviceTrackingEvents = [
      ...expiryEvents,
      ...billEvents,
      ...deliveryEvents,
    ];

    /* ======================================================
      4. KNOWLEDGE HUB ANNOUNCEMENTS (NEW!)
    ====================================================== */
    
    const announcementQuery = `
      SELECT
        a.id,
        a.title,
        a.content,
        a.priority,
        a.category,
        a.created_at,
        s.name AS author_name
      FROM knowledge_announcements a
      LEFT JOIN staff s ON a.created_by = s.id
      ORDER BY a.created_at DESC
      LIMIT 100
    `;
    
    const announcementRes = await client.query(announcementQuery);
    
    const announcementEvents = announcementRes.rows.map(row => ({
      id: `announcement-${row.id}`,
      title: `📢 ${row.title}`,
      description: row.content,
      date: row.created_at,
      start_datetime: null,
      end_datetime: null,
      type: "system",
      event_type: "announcement",
      priority: row.priority || "high",
      status: "active",
      visibility: "global",
      created_at: row.created_at,
      centre_id: null,
      related_service_id: null,
      service_name: row.category || "Announcement",
      assigned_to: null,
      assigned_staff_name: row.author_name || "System",
      source: "announcement",
    }));

    /* ======================================================
      COMBINE ALL EVENTS
    ====================================================== */

    const combinedEvents = [
      ...manualEventsRes.rows,
      ...taskRes.rows,
      ...serviceTrackingEvents,
      ...announcementEvents
    ];

    /* ======================================================
       SORT
    ====================================================== */

    combinedEvents.sort((a, b) => {
      const aDate = new Date(
        a.start_datetime || a.date || 0
      );

      const bDate = new Date(
        b.start_datetime || b.date || 0
      );

      return aDate - bDate;
    });

    /* ======================================================
       RESPONSE
    ====================================================== */

    res.json(combinedEvents);

  } catch (err) {
    console.error("GET EVENTS ERROR:", err);

    res.status(500).json({
      message: "Failed to fetch events",
    });

  } finally {
    client.release();
  }
});

/* ======================================================
   CREATE EVENT
====================================================== */

router.post("/", async (req, res) => {
  const client = await pool.connect();

  try {
    const {
      title,
      description,

      date,
      start_datetime,
      end_datetime,

      type,
      event_type,

      related_task_id,
      related_service_id,

      visibility = "centre",
      priority = "medium",
      status = "active",

      assigned_to,
    } = req.body;

    /* ======================
       VALIDATION
    ====================== */

    if (!title || !title.trim()) {
      return res.status(400).json({
        message: "Title is required",
      });
    }

    /* ======================
       INSERT
    ====================== */

    const query = `
      INSERT INTO calendar_events (
        title,
        description,

        date,
        start_datetime,
        end_datetime,

        type,
        event_type,

        related_task_id,
        related_service_id,

        created_by,
        centre_id,

        visibility,
        priority,
        status,

        assigned_to,

        created_at
      )
      VALUES (
        $1, $2,
        $3, $4, $5,
        $6, $7,
        $8, $9,
        $10, $11,
        $12, $13, $14,
        $15,
        NOW()
      )
      RETURNING *
    `;

    const values = [
      title,

      description || null,

      date || null,
      start_datetime || null,
      end_datetime || null,

      type || "task",
      event_type || "deadline",

      related_task_id || null,
      related_service_id || null,

      req.user.id,
      req.user.centre_id,

      visibility || "centre",
      priority || "medium",
      status || "active",

      assigned_to || null,
    ];

    const result = await client.query(query, values);

    res.status(201).json(result.rows[0]);

  } catch (err) {
    console.error("CREATE EVENT ERROR:", err);

    res.status(500).json({
      message: "Failed to create event",
    });

  } finally {
    client.release();
  }
});

/* ======================================================
   UPDATE EVENT
====================================================== */

router.put("/:id", async (req, res) => {
  const client = await pool.connect();

  try {
    const { id } = req.params;

    const existing = await client.query(
      `
      SELECT * FROM calendar_events
      WHERE id = $1
      `,
      [id]
    );

    if (!existing.rows.length) {
      return res.status(404).json({
        message: "Event not found",
      });
    }

    const event = existing.rows[0];

    /* ======================
       PERMISSION CHECK
    ====================== */

    if (
      req.user.role !== "superadmin" &&
      event.centre_id !== req.user.centre_id
    ) {
      return res.status(403).json({
        message: "Access denied",
      });
    }

    const {
      title,
      description,

      date,
      start_datetime,
      end_datetime,

      type,
      event_type,

      visibility,
      priority,
      status,

      assigned_to,
    } = req.body;

    const query = `
      UPDATE calendar_events
      SET
        title = $1,
        description = $2,

        date = $3,
        start_datetime = $4,
        end_datetime = $5,

        type = $6,
        event_type = $7,

        visibility = $8,
        priority = $9,
        status = $10,

        assigned_to = $11

      WHERE id = $12

      RETURNING *
    `;

    const values = [
        title ?? event.title,
        description ?? event.description,

        date ?? event.date,
        start_datetime ?? event.start_datetime,
        end_datetime ?? event.end_datetime,

        type ?? event.type,
        event_type ?? event.event_type,

        visibility ?? event.visibility,
        priority ?? event.priority,
        status ?? event.status,

        assigned_to ?? event.assigned_to,

        id,
    ];

    const result = await client.query(query, values);

    res.json(result.rows[0]);

  } catch (err) {
    console.error("UPDATE EVENT ERROR:", err);

    res.status(500).json({
      message: "Failed to update event",
    });

  } finally {
    client.release();
  }
});

/* ======================================================
   DELETE EVENT
====================================================== */

router.delete("/:id", async (req, res) => {
  const client = await pool.connect();

  try {
    const { id } = req.params;

    /* ======================
       TASK ON THE CALENDAR
       The feed shows tasks with their TASK id (source: 'task'), not a
       calendar_events id. Looking that number up in calendar_events gives
       a 404 — or deletes an unrelated event that has the same number.
       So a task is deleted the same way the Tasks page does it
       (same centre check, calendar entry first, then the task).
       Frontend sends ?source=task for these.
    ====================== */
    if (req.query.source === "task") {
      const taskRes = await client.query(`SELECT * FROM tasks WHERE id = $1`, [id]);
      if (!taskRes.rows.length) {
        return res.status(404).json({ message: "Task not found" });
      }
      const task = taskRes.rows[0];

      if (req.user.role !== "superadmin" && task.centre_id !== req.user.centre_id) {
        return res.status(403).json({ message: "Access denied" });
      }

      await client.query("BEGIN");
      await client.query(`DELETE FROM calendar_events WHERE related_task_id = $1`, [id]);
      await client.query(`DELETE FROM tasks WHERE id = $1`, [id]);
      await client.query("COMMIT");

      const io = req.io || req.app.get("io");
      if (io) io.to(`centre_${task.centre_id}`).emit("taskDeleted", { id: Number(id) });

      return res.json({ message: "Task deleted successfully" });
    }

    const existing = await client.query(
      `
      SELECT * FROM calendar_events
      WHERE id = $1
      `,
      [id]
    );

    if (!existing.rows.length) {
      return res.status(404).json({
        message: "Event not found",
      });
    }

    const event = existing.rows[0];

    /* ======================
       PERMISSION CHECK
    ====================== */

    if (
      req.user.role !== "superadmin" &&
      event.centre_id !== req.user.centre_id
    ) {
      return res.status(403).json({
        message: "Access denied",
      });
    }

    await client.query(
      `
      DELETE FROM calendar_events
      WHERE id = $1
      `,
      [id]
    );

    res.json({
      message: "Event deleted successfully",
    });

  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("DELETE EVENT ERROR:", err);

    res.status(500).json({
      message: "Failed to delete event",
    });

  } finally {
    client.release();
  }
});

export default router;