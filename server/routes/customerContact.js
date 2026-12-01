// Contacting a customer from any phone number shown in the staff app
// (the phone popup in the web client).
//
//   GET  /api/customer-contact/lookup?phone=&customer_id=
//        { phone, customer: { id, name } | null, whatsapp_inbox, centre_phone }
//        customer: a portal customer with this number (they sign in with an OTP
//        to it), so they can be messaged in the portal. centre_phone: the
//        centre's companion phone, if one is online to place the call.
//   POST /api/customer-contact/portal-chat   { customer_id }  → { conversation_id }
//        Find or start the customer's portal chat with this centre; the staff
//        member joins it so it opens in Messenger.
//   POST /api/customer-contact/call          { phone, name }  → { ok, device_name }
//        Ask the centre's companion phone to dial the number.

import express from "express";
import pool from "../db.js";
import { authMiddleware } from "./companion.js";
import { addStaffToConversation } from "../utils/conversationService.js";
import { staffCustomerCentre, isCustomerAtCentre } from "../utils/customerCentres.js";

const router = express.Router();
router.use(authMiddleware(["staff", "supervisor", "admin", "superadmin"]));

const wrap = (fn) => (req, res) =>
  fn(req, res).catch((err) => {
    if (!err.status) console.error("[customer-contact]", err);
    res.status(err.status || 500).json({ error: err.status ? err.message : "Something went wrong. Please try again." });
  });
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

// Indian mobile numbers are stored in several shapes (98…, +91 98…, 9198…):
// compare the last 10 digits.
const last10 = (phone) => String(phone || "").replace(/\D/g, "").slice(-10);

// A companion phone counts as online if it checked in within the last 3 minutes
// (the app sends a heartbeat every minute).
const ONLINE_SQL = `is_active = TRUE AND last_seen > NOW() - INTERVAL '3 minutes'`;

async function centrePhone(centreId) {
  if (!centreId) return null;
  try {
    const { rows } = await pool.query(
      `SELECT id, device_name FROM companion_devices
        WHERE centre_id = $1 AND ${ONLINE_SQL}
        ORDER BY last_seen DESC LIMIT 1`,
      [centreId]
    );
    return rows[0] || null;
  } catch (err) {
    if (err.code === "42P01") return null; // no companion tables yet
    throw err;
  }
}

async function findCustomer(user, { customerId, phone }) {
  let rows;
  if (customerId) {
    ({ rows } = await pool.query(`SELECT id, name, primary_phone FROM customers WHERE id = $1`, [customerId]));
  } else if (phone.length === 10) {
    ({ rows } = await pool.query(
      `SELECT id, name, primary_phone FROM customers
        WHERE right(regexp_replace(coalesce(primary_phone, ''), '\\D', '', 'g'), 10) = $1
        ORDER BY id LIMIT 1`,
      [phone]
    ));
  } else {
    return null;
  }
  const customer = rows?.[0];
  if (!customer) return null;
  // One portal per centre: a customer of another centre can't be reached here.
  const onlyCentre = await staffCustomerCentre(user);
  if (onlyCentre && !(await isCustomerAtCentre(customer.id, onlyCentre))) return null;
  return customer;
}

router.get(
  "/lookup",
  wrap(async (req, res) => {
    const phone = last10(req.query.phone);
    const customerId = Number(req.query.customer_id) || null;
    const customer = await findCustomer(req.user, { customerId, phone });

    // The centre's own WhatsApp number (chats in Messenger), if connected.
    const inbox = req.user.centre_id
      ? await pool
          .query(`SELECT communication_account_id FROM centres WHERE id = $1`, [req.user.centre_id])
          .then(({ rows }) => Boolean(rows[0]?.communication_account_id))
          .catch((err) => {
            if (err.code === "42703") return false; // database without WhatsApp accounts
            throw err;
          })
      : false;
    const device = await centrePhone(req.user.centre_id);

    res.json({
      phone: phone || last10(customer?.primary_phone) || null,
      customer: customer ? { id: customer.id, name: customer.name } : null,
      whatsapp_inbox: inbox,
      centre_phone: device ? { name: device.device_name || "Centre phone" } : null,
    });
  })
);

router.post(
  "/portal-chat",
  wrap(async (req, res) => {
    const customer = await findCustomer(req.user, { customerId: Number(req.body?.customer_id) || null, phone: "" });
    if (!customer) throw bad("Customer not found", 404);

    // The chat belongs to a centre: the staff member's, or (superadmin) the
    // customer's most recent one.
    let centreId = Number(req.user.centre_id) || null;
    if (!centreId) {
      const { rows } = await pool.query(
        `SELECT centre_id FROM customer_centres WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [customer.id]
      ).catch(() => ({ rows: [] }));
      centreId = rows[0]?.centre_id || null;
    }
    if (!centreId) throw bad("This customer isn't linked to a centre yet");

    // Same chat the customer gets from "Chat with a centre" in the portal.
    const client = await pool.connect();
    let conversationId;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`portal:${customer.id}:customer:${centreId}`]);
      const existing = await client.query(
        `SELECT id, status FROM chat_conversations
          WHERE channel = 'portal' AND customer_id = $1 AND context_type = 'customer'
            AND centre_id = $2 AND status <> 'deleted'
          ORDER BY id LIMIT 1`,
        [customer.id, centreId]
      );
      if (existing.rows[0]) {
        conversationId = existing.rows[0].id;
        if (existing.rows[0].status === "archived") {
          await client.query(`UPDATE chat_conversations SET status = 'active', archived_at = NULL WHERE id = $1`, [conversationId]);
        }
      } else {
        const created = await client.query(
          `INSERT INTO chat_conversations
             (name, is_group, channel, context_type, context_id, centre_id, customer_id, status, created_at)
           VALUES ($1, false, 'portal', 'customer', NULL, $2, $3, 'active', NOW())
           RETURNING id`,
          [`${customer.name} (portal)`, centreId, customer.id]
        );
        conversationId = created.rows[0].id;
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    await addStaffToConversation(conversationId, req.user.id, "member");
    const { rows: admin } = await pool.query(`SELECT admin_id FROM centres WHERE id = $1`, [centreId]);
    if (admin[0]?.admin_id) await addStaffToConversation(conversationId, admin[0].admin_id, "reviewer");

    res.json({ conversation_id: conversationId });
  })
);

router.post(
  "/call",
  wrap(async (req, res) => {
    const phone = last10(req.body?.phone);
    if (phone.length !== 10) throw bad("Not a valid phone number");
    const device = await centrePhone(req.user.centre_id);
    if (!device) throw bad("The centre phone is offline. Open the Sahayi app on it, or call from this device.", 409);

    const name = String(req.body?.name || "").trim().slice(0, 80);
    const { rows: who } = await pool.query(`SELECT name FROM staff WHERE id = $1`, [req.user.id]);

    // The phone answers right away; no answer in 8 s means it didn't get the request.
    const replies = await new Promise((resolve) => {
      req.io
        .to(`device:${device.id}`)
        .timeout(8000)
        .emit(
          "call:dial",
          { phone: `+91${phone}`, name, requestedBy: who[0]?.name || "" },
          (err, responses) => resolve(err ? [] : responses || [])
        );
    });
    const reply = replies.find(Boolean);
    if (!reply) throw bad("The centre phone didn't respond. Check it's on and has the latest Sahayi app, or call from this device.", 504);
    if (reply.ok === false) throw bad(reply.error || "The centre phone couldn't place the call.", 502);

    res.json({ ok: true, device_name: device.device_name || "Centre phone", mode: reply.mode || null });
  })
);

export default router;
