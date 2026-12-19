import express from "express";
import dotenv from "dotenv";

dotenv.config();

import path from "path";
import cors from "cors";
import jwt from "jsonwebtoken";
import { createServer } from "http";
import { Server } from "socket.io";
import pool from "./db.js";
import { tenantMiddleware } from "./tenancy/middleware.js";
import { runWithTenant } from "./tenancy/context.js";
import { DEFAULT_ORG_SLUG, getOrgBySlug, getDefaultOrg, isMultiTenant, getControlPool } from "./tenancy/registry.js";
import { applyControlSchema } from "./tenancy/provision.js";
import { startBillingJobs } from "./tenancy/billing.js";
import { planMiddleware } from "./tenancy/limits.js";
import { staffStatusOf, isActiveStatus, inactiveMessage, STAFF_INACTIVE_CODE } from "./utils/staffStatus.js";
import platformRoutes from "./routes/platform.js";
import { attachSocketServer, roomFor, orgRoom, io } from "./tenancy/io.js";
import registerScreenShare from "./screenShare.js";
import { registerLudo, attachLudo } from "./ludo.js";
import ludoRoutes from "./routes/ludo.js";
import orgRoutes from "./routes/org.js";
import orgSettingsRoutes from "./routes/orgSettings.js";
import portalRoutes from "./routes/portal.js";

/* ================================
   ROUTES
================================ */
import authRoute from "./routes/auth.js";
import centreRoutes from "./routes/centres.js";
import staffRoute from "./routes/staff.js";
import walletRoute from "./routes/wallet.js";
import documentTypesRoutes from "./routes/documentTypes.js";
import customerChatRoutes from "./routes/customerChat.js";
import serviceManagementRoutes from "./routes/servicemanagement.js";
import serviceTrackingRoute from "./routes/servicetracking.js";
import salaryRoute from "./routes/salary.js";
import schedulerroute from "./routes/scheduler.js";
import expenseRoute from "./routes/expense.js";

import walletreportsRoute from "./routes/reports/walletReports.js";
import staffreportsRoute from "./routes/reports/staffReports.js";
import accountingRoute from "./routes/reports/accounting.js";
import transactionRoute from "./routes/reports/transactionReports.js";
import adminAnalyticsRoutes from './routes/reports/adminAnalytics.js';
import superAdminAnalyticsRoutes from './routes/reports/superAdminAnalytics.js';
import reportsRoute from './routes/reports/reports.js';
import reportSchedulesRoute from './routes/reports/reportSchedules.js';
import bankStatementsRouter from './routes/bankStatements.js';

import customerRoute from "./routes/customer.js";
import customerDocumentsRoutes from "./routes/customerDocuments.js";
import customerBookingRoutes from "./routes/customerBooking.js";
import staffCustomerDocumentsRoutes from "./routes/staffCustomerDocuments.js";

import reviewRoutes from "./routes/reviews.js";

import taskRoutes from "./routes/collaboration/tasks.js";
import filesRoutes from "./routes/collaboration/files.js";
import calendarRoutes from "./routes/collaboration/calendar.js";
import activityRoutes from "./routes/collaboration/activity.js";
import chatRoutes from "./routes/collaboration/chat.js";
import serviceCollaborationRoutes from "./routes/collaboration/serviceCollaboration.js";
import webhookRoutes from "./routes/webhook.js";
import libromiWebhookRoutes from "./routes/libromiWebhook.js";
import whatsappRoutes from "./routes/whatsapp.js";

import teamRoutes from "./routes/teams.js";

import staffperformanceRoutes from "./routes/staffPerformance.js";
import staffBadgeRoutes from "./routes/staffBadges.js";
import entryFlagRoutes from "./routes/entryFlags.js";
import deskScanRoutes from "./routes/deskScans.js";
import { staffRouter as scanLinkRoutes, publicRouter as customerUploadRoutes } from "./routes/customerUploads.js";
import attendancePhoneRoutes from "./routes/attendancePhones.js";
import pushRoutes from "./routes/push.js";
import yearRecapRoutes from "./routes/yearRecap.js";
import passportMailRoutes from "./routes/passportMail.js";
import portalAgentRoutes from "./routes/portalAgents.js";
import billRoutes from "./routes/bills.js";

import eventsRoutes from "./routes/events.js";

import notesRoutes from "./routes/notes.js";
import tagsRoutes from "./routes/tags.js";

import printingRoutes from "./routes/printing.js"
import printAgentRoutes from "./routes/printAgent.js";

//communication routes
import communicationRoutes from "./routes/communication.js";

//notification routes
import { markAtDesk } from "./utils/notificationDevices.js";
import notificationRoutes from "./routes/notifications.js";

//Operation Hub
import knowledgeRoutes from "./routes/knowledge.js";

//Companion Device Routes
import companionRoutes from "./routes/companion.js";
import customerContactRoutes from "./routes/customerContact.js";
import smsRoutes from "./routes/sms.js";
import { extractOtpCode, looksLikeOtp, OTP_LIVE_MINUTES } from "./utils/smsOtp.js";
import upiCreditRoutes from "./routes/upiCredits.js";
import { parseBankCreditSms, parseAppNotification, UPI_APP_PACKAGES } from "./utils/upiCredit.js";
import { recordUpiCredit, phoneTime } from "./services/upiCredits.js";

//Public Tracking - documents view
import serviceTrackingDocumentsRoutes from "./routes/serviceTrackingDocuments.js";

//Contact Route
import contactRoutes from "./routes/contact.js";

//Task Automations
import automationRoutes from "./routes/automations.js";

//Leads Routes
import leadsRoutes from "./routes/leads.js";

import "./routes/scheduler.js";

/* ================================
   EXPRESS + HTTP SERVER
================================ */

const app = express();

// The app runs behind nginx on the same server. Trust only that local proxy's
// X-Forwarded-For, so req.ip is the visitor's real address (used for sign-in
// history, the activity log and per-IP login limits) and can't be faked by
// someone sending their own X-Forwarded-For header.
app.set("trust proxy", "loopback");
const httpServer = createServer(app);

app.use(cors({
   origin: [ "https://akshayasahayi.com", "https://www.akshayasahayi.com" 
   ], 
   credentials: true 
}));

/* ================================
   SOCKET.IO SETUP
================================ */

const socketServer = new Server(httpServer, {
  cors: {
    origin: process.env.FRONTEND_URL || "*",
    methods: ["GET", "POST", "PUT", "DELETE"],
    credentials: true,
  },
});

/* ================================
   SOCKET AUTH MIDDLEWARE
================================ */

socketServer.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) {
      return next(new Error("Socket authentication failed"));
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Each socket belongs to the organization its token was issued by.
    const org = await getOrgBySlug(decoded.org || DEFAULT_ORG_SLUG);
    if (!org || org.status !== "active") {
      return next(new Error("Organization not available"));
    }
    socket.org = org;

    // On Leave / Terminated staff can't open a live connection either.
    if (decoded.type !== "device" && decoded.id) {
      const who = await runWithTenant(org, () => staffStatusOf(decoded.id));
      if (!who.exists || !isActiveStatus(who.status)) {
        return next(new Error("Account not active"));
      }
    }

    // Fork: Is this a Companion Device or a Web User?
    if (decoded.type === "device") {
      socket.device = {
        id: decoded.device_id,
        centre_id: decoded.centre_id,
        type: "device"
      };
    } else {
      socket.user = {
        id: decoded.id,
        centre_id: decoded.centre_id,
        role: decoded.role,
      };
    }

    next();
  } catch (err) {
    next(new Error("Invalid socket token"));
  }
});

/* ================================
   SOCKET CONNECTION
================================ */

socketServer.on("connection", (socket) => {
  console.log("🔌 Client connected:", socket.id);

  // Rooms are kept per organization: "<slug>|user:5" etc.
  const org = socket.org;
  const room = (name) => roomFor(org, name);
  socket.join(orgRoom(org));

 /* ==========================
     COMPANION DEVICE LOGIC
  ========================== */
  if (socket.device) {
    console.log(`📱 Device Connected: ${socket.device.id}`);
    
    socket.join(room(`centre:${socket.device.centre_id}`));
    socket.join(room(`device:${socket.device.id}`));

    // Incoming SMS from the companion phone. OTPs are short-lived alerts, not chat:
    // they are logged, shown live in the top bar / toast for the centre, and listed
    // on Notifications → OTPs. They never go into the messenger or the bell count.
    // The phone sends a callback (ack) and keeps the SMS in its offline queue
    // until it is called, so nothing is lost while the connection is down.
    // A resent SMS carries the same clientRef and is saved only once.
    socket.on("incoming_sms", (smsData = {}, ack) => runWithTenant(org, async () => {
      const reply = typeof ack === "function" ? ack : () => {};
      const centreId = socket.device.centre_id;
      const message = String(smsData.message ?? "");
      const sender = String(smsData.sender ?? "");
      const clientRef = smsData.clientRef ? String(smsData.clientRef).slice(0, 100) : null;
      const upi = parseBankCreditSms(sender, message);
      // A bank credit SMS has digits (amount, reference) that look like an OTP.
      const isOtp = !upi && looksLikeOtp(message, smsData.isOtp);
      const code = isOtp ? extractOtpCode(message) : null;
      // An OTP that waited in the phone's queue is shown from when it arrived.
      const smsTime = phoneTime(smsData.timestamp);

      try {
        const saved = await pool.query(
          `INSERT INTO companion_sms_logs (centre_id, device_id, sender, message, is_otp, otp_code, received_at, client_ref)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (device_id, client_ref) WHERE client_ref IS NOT NULL DO NOTHING
           RETURNING id, received_at`,
          [centreId, socket.device.id, sender, message, isOtp, code, smsTime, clientRef]
        );
        if (!saved.rows.length) return reply({ ok: true, duplicate: true });
        reply({ ok: true });

        if (upi) {
          await recordUpiCredit({
            centreId,
            deviceId: socket.device.id,
            credit: upi,
            creditedAt: smsTime,
            rawText: message,
            smsLogId: saved.rows[0].id,
          });
        }

        // Only OTPs alert staff; other texts (bank alerts etc.) stay in the history.
        if (isOtp) {
          io.to(`centre:${centreId}`).emit("centre_otp", {
            id: saved.rows[0].id,
            centre_id: centreId,
            sender,
            message,
            code,
            received_at: saved.rows[0].received_at,
            live_minutes: OTP_LIVE_MINUTES,
          });
        }
      } catch (error) {
        console.error("❌ Failed to process incoming SMS:", error);
        reply({ ok: false });
      }
    }));

    // "Payment received" notifications from UPI apps on the phone (GPay, Paytm…).
    socket.on("incoming_notification", (data = {}, ack) => runWithTenant(org, async () => {
      const reply = typeof ack === "function" ? ack : () => {};
      const centreId = socket.device.centre_id;
      const pkg = String(data.package ?? "").slice(0, 200);
      const title = String(data.title ?? "").slice(0, 500);
      const body = String(data.text ?? "").slice(0, 2000);
      const clientRef = data.clientRef ? String(data.clientRef).slice(0, 100) : null;
      const postedAt = phoneTime(data.postedAt);

      // The phone only forwards UPI apps; anything else is dropped here too.
      if (!UPI_APP_PACKAGES[pkg]) return reply({ ok: true, ignored: true });

      try {
        const saved = await pool.query(
          `INSERT INTO companion_notification_logs (centre_id, device_id, package, title, body, posted_at, client_ref)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (device_id, client_ref) WHERE client_ref IS NOT NULL DO NOTHING
           RETURNING id`,
          [centreId, socket.device.id, pkg, title, body, postedAt, clientRef]
        );
        if (!saved.rows.length) return reply({ ok: true, duplicate: true });
        reply({ ok: true });

        const upi = parseAppNotification(pkg, title, body);
        if (upi) {
          await recordUpiCredit({
            centreId,
            deviceId: socket.device.id,
            credit: upi,
            creditedAt: postedAt,
            rawText: [title, body].filter(Boolean).join(" — "),
            notificationLogId: saved.rows[0].id,
          });
        }
      } catch (error) {
        console.error("❌ Failed to process incoming notification:", error);
        reply({ ok: false });
      }
    }));

    socket.on("disconnect", () => {
      console.log(`🔴 Device Disconnected: ${socket.device.id}`);
    });

    return; 
  }

  /* ==========================
     HUMAN STAFF LOGIC (Existing)
  ========================== */
  const user = socket.user;
  
  // Failsafe if user is somehow undefined
  if (!user) return; 

  /* ==========================
     SEND CURRENT ONLINE USERS
  ========================== */
  // Filter out undefined (which would happen if a device is connected without a user object)
  const onlineUsers = Array.from(socketServer.sockets.sockets.values())
    .filter((s) => s.org?.slug === org.slug)
    .map((s) => s.user?.id)
    .filter(Boolean);

  socket.emit("online_users", onlineUsers);

  /* ==========================
     JOIN USER ROOMS
  ========================== */

  // 🔥 CHANGED 'staff:' to 'user:' so it matches your React frontend!
  socket.join(room(`user:${user.id}`));

  if (user.centre_id) {
    socket.join(room(`centre:${user.centre_id}`));
  }

  console.log(
    `👤 User ${user.id} joined rooms: user:${user.id}, centre:${user.centre_id}`
  );

  /* ==========================
     BROADCAST USER ONLINE
  ========================== */

  // Everyone in the organisation hears it (superadmins and other centres too,
  // like the online_users list above).
  socket.to(orgRoom(org)).emit("user_online", { userId: user.id });

  /* ==========================
     CHAT CONVERSATION ROOMS
  ========================== */

  // (There is no "join" message for user/centre rooms: everyone is put in their own rooms
  // above. Letting the client name a staff id would let anyone hear another person's
  // notifications, which can quote their Phone <-> desk texts.)

  // The website on a computer says so while it is being used: phones stay quiet then
  socket.on("at_desk", () => runWithTenant(org, () => markAtDesk(user.id)));

  socket.on("join_conversation", (conversationId) => {
    socket.join(room(`conversation:${conversationId}`));

    console.log(
      `💬 User ${user.id} joined conversation:${conversationId}`
    );
  });

  socket.on("leave_conversation", (conversationId) => {
    socket.leave(room(`conversation:${conversationId}`));

    console.log(
      `👋 User ${user.id} left conversation:${conversationId}`
    );
  });

  /* ==========================
     TYPING INDICATOR
  ========================== */

  socket.on("typing", ({ conversationId, isTyping }) => {
    socket
      .to(room(`conversation:${conversationId}`))
      .emit("user_typing", {
        userId: user.id,
        conversationId,
        isTyping,
      });
  });

  /* ==========================
     HIDDEN GAME ROOM (see ludo.js)
  ========================== */
  attachLudo(socket);

  /* ==========================
     DISCONNECT
  ========================== */
  socket.on("disconnect", () => {
    console.log("❌ Client disconnected:", socket.id);

    // Still open in another tab or browser: they're not offline.
    const stillOnline = Array.from(socketServer.sockets.sockets.values()).some(
      (s) => s.id !== socket.id && s.org?.slug === org.slug && String(s.user?.id) === String(user.id)
    );
    if (!stillOnline) {
      socket.to(orgRoom(org)).emit("user_offline", { userId: user.id });
    }
  });
});

/* ================================
   MIDDLEWARE
================================ */

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

/* ================================
   ORGANIZATIONS (multi-tenancy)
   Every request runs inside its organization; db.js and io then use
   that organization's database and socket rooms.
================================ */

attachSocketServer(socketServer);

// View-only screen sharing (own /screen namespace and login check).
registerScreenShare(socketServer);

// The hidden Ludo game (live tables on the main connection).
registerLudo(socketServer);

// Public info about an organization (name, status) for the portal pages.
// Mounted before the tenant middleware: it reads the control database only.
app.use("/api/org", orgRoutes);

// Platform-admin page (you, the software owner): plans, organizations, billing.
// Uses only the control database and its own login, so it sits before the tenant middleware.
app.use("/api/platform", platformRoutes);

app.use(tenantMiddleware());

// Plan limits: customer portal on/off and storage, checked before the routes.
app.use(planMiddleware());

// Staff who are On Leave or Terminated lose access straight away: any request
// carrying their login token is refused, whichever route it is for. (Customer,
// companion-device and pairing tokens are not staff sessions and pass through.)
app.use(async (req, res, next) => {
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || "")?.[1];
  if (!bearer || !process.env.JWT_SECRET) return next();
  let decoded;
  try {
    decoded = jwt.verify(bearer, process.env.JWT_SECRET);
  } catch {
    return next(); // not a staff token (or expired): the route's own check answers
  }
  if (!decoded?.id || decoded.type === "device" || decoded.type === "pairing") return next();
  try {
    const who = await staffStatusOf(decoded.id);
    if (who.exists && !isActiveStatus(who.status)) {
      return res.status(401).json({ error: inactiveMessage(who.status), code: STAFF_INACTIVE_CODE });
    }
  } catch (err) {
    console.error("[staff status] check failed:", err.message);
  }
  next();
});

app.use((req, res, next) => {
  req.db = pool;
  next();
});

/* ================================
   SOCKET ACCESS IN ROUTES
================================ */

app.use((req, res, next) => {
  req.io = io;
  next();
});

/* ================================
   API ROUTES
================================ */

app.use("/api/auth", authRoute);
app.use("/api/org-settings", orgSettingsRoutes);
app.use("/api/portal", portalRoutes);
app.use("/api/staff", staffRoute);
app.use("/api/wallet", walletRoute);

app.use("/api/servicemanagement", serviceManagementRoutes);
app.use("/api/document-types", documentTypesRoutes);
app.use("/api/servicetracking", serviceTrackingRoute);
app.use("/api/salary", salaryRoute);

app.use("/api/centres", centreRoutes);
app.use("/api/expense", expenseRoute);

app.use("/api/walletreport", walletreportsRoute);
app.use("/api/staffreport", staffreportsRoute);
app.use("/api/accounting", accountingRoute);
app.use("/api/bankstatements", bankStatementsRouter);
app.use("/api/transaction", transactionRoute);
app.use('/api/analytics/admin', adminAnalyticsRoutes);
app.use('/api/analytics/superadmin', superAdminAnalyticsRoutes);
app.use('/api/reports/schedules', reportSchedulesRoute);
app.use("/api/reports", reportsRoute);
app.use("/api/customer/documents", customerDocumentsRoutes);
app.use("/api/customer/bookings", customerBookingRoutes);
app.use("/api/customer/chat", customerChatRoutes);
app.use("/api/customer", customerRoute);
app.use("/api/staffcustomerdocuments", staffCustomerDocumentsRoutes);

app.use("/api/teams", teamRoutes);

app.use('/api/staffperformance', staffperformanceRoutes);
app.use('/api/staffbadges', staffBadgeRoutes);
app.use('/api/entry-flags', entryFlagRoutes);
app.use('/api/scans', deskScanRoutes);
app.use('/api/scan-links', scanLinkRoutes); // customer upload links (staff)
app.use('/api/customer-upload', customerUploadRoutes); // customer upload (public, by link)
app.use('/api/attendance-phones', attendancePhoneRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/yearrecap', yearRecapRoutes);
app.use('/api/passport-mail', passportMailRoutes);
app.use('/api/portal-agents', portalAgentRoutes);
app.use('/api/bills', billRoutes);
app.use('/api/games/ludo', ludoRoutes);

app.use("/api/reviews", reviewRoutes);

/* Collaboration */
app.use("/api/tasks", taskRoutes);
app.use("/api/files", filesRoutes);
app.use("/api/calendar", calendarRoutes);
app.use("/api/activities", activityRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/servicecollaboration", serviceCollaborationRoutes);
app.use("/api/webhook", webhookRoutes);
app.use("/api/libromi", libromiWebhookRoutes);
app.use("/api/whatsapp", whatsappRoutes);

/* Events */
app.use("/api/events", eventsRoutes);

/* Notes */
app.use("/api/notes", notesRoutes);
app.use("/api/tags", tagsRoutes);

/* Printing */
app.use("/api/printing", printingRoutes);
app.use('/api/print-agent', printAgentRoutes);

/* Communication */
app.use("/api/communication", communicationRoutes);

/* Notification */
app.use("/api/notifications", notificationRoutes);

/* Knowledge Hub */
app.use("/api/knowledge", knowledgeRoutes);

/* Companion Devices */
app.use("/api/companion", companionRoutes);
app.use("/api/customer-contact", customerContactRoutes);
app.use("/api/sms", smsRoutes);
app.use("/api/upi-credits", upiCreditRoutes);

/* Service Tracking Documents - for public access */
app.use("/api/servicetracking", serviceTrackingDocumentsRoutes);

/* Contact us - for public access */
app.use("/api/contact", contactRoutes);

/* Task Automations */
app.use("/api/automations", automationRoutes);

/* Leads Routes */
app.use("/api/leads", leadsRoutes);

/* ================================
   STATIC FILES
================================ */

app.use(
  "/uploads",
  express.static(path.join(process.cwd(), "uploads"))
);

/* ================================
   ERROR HANDLING
================================ */

app.use((req, res) => {
  res.status(404).json({ error: "Route not found" });
});

app.use((err, req, res, next) => {
  console.error("Server Error:", err);
  res.status(500).json({ error: "Internal Server Error" });
});

/* ================================
   START SERVER
================================ */

const PORT = process.env.PORT || 5000;

httpServer.listen(PORT, async () => {
  console.log(`🚀 Server running on port ${PORT}`);
  try {
    if (isMultiTenant()) {
      // Keep the control database's tables up to date (plans, billing, …).
      await applyControlSchema(getControlPool());
      startBillingJobs();
    }
    const org = await getDefaultOrg();
    await runWithTenant(org, () => pool.query("SELECT 1"));
    console.log(
      isMultiTenant()
        ? `✅ Multi-tenant mode: control DB ready, default organization "${org.slug}" connected`
        : "✅ Connected to PostgreSQL (single-organization mode)"
    );
  } catch (err) {
    console.error("❌ Database startup check failed:", err.message);
  }
});

app.get("/", (req, res) => {
  res.send("✅ Akshaya CRM Backend Running");
});

/* Export io */
export { io };
