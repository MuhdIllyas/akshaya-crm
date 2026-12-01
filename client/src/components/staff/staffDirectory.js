// Shared state behind <StaffName>: who is online, a cached staff list for the
// staff card, and a tiny event bus that opens the floating chat window.
import { useSyncExternalStore } from "react";
import { socket } from "@/services/socket";

const API_BASE_URL = import.meta.env.VITE_API_URL;

/* ---------------- presence ---------------- */
let online = new Set();
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
const setOnline = (next) => { online = next; emit(); };

// Listeners are attached at import time so the one-off "online_users" event
// sent right after the socket connects is never missed.
socket.on("online_users", (ids = []) => setOnline(new Set(ids.map(String))));
socket.on("user_online", ({ userId }) => setOnline(new Set(online).add(String(userId))));
socket.on("user_offline", ({ userId }) => {
  const next = new Set(online);
  next.delete(String(userId));
  setOnline(next);
});

const subscribe = (cb) => { listeners.add(cb); return () => listeners.delete(cb); };
// Everyone online, as a Set of id strings (a new Set on every change).
export const useOnlineUsers = () => useSyncExternalStore(subscribe, () => online);

export const useIsOnline = (staffId) =>
  useSyncExternalStore(subscribe, () => staffId != null && online.has(String(staffId)));

/* ---------------- staff directory ---------------- */
let staffPromise = null;
let byName = null; // normalized name -> id, or null when two people share it
const norm = (n) => String(n || "").trim().replace(/\s+/g, " ").toLowerCase();

let staffToken = null;
export const loadStaffDirectory = () => {
  const token = localStorage.getItem("token");
  if (token !== staffToken) { staffPromise = null; byName = null; } // signed in as someone else
  if (!staffPromise) {
    staffToken = token;
    staffPromise = fetch(`${API_BASE_URL}/api/chat/staff`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        byName = new Map();
        rows.forEach((s) => {
          const k = norm(s.name);
          byName.set(k, byName.has(k) ? null : s.id);
        });
        return new Map(rows.map((s) => [String(s.id), s]));
      })
      .catch(() => { staffPromise = null; return new Map(); });
  }
  return staffPromise;
};

// For lists that only carry a staff name: the id of the one active staff member
// with that name, or null (no match, or the name is shared).
export const findIdByNameSync = (name) => (byName && name ? byName.get(norm(name)) ?? null : null);
export const findIdByName = (name) => loadStaffDirectory().then(() => findIdByNameSync(name));

export const currentUserId = () => localStorage.getItem("id");

/* ---------------- open chat ---------------- */
const OPEN_EVENT = "staff-chat:open";
// staff: { id, name, photo }, context: optional { label } e.g. "TR-104 · Income certificate"
export const openStaffChat = (staff, context = null) =>
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { staff, context } }));
export const onOpenStaffChat = (handler) => {
  const fn = (e) => handler(e.detail);
  window.addEventListener(OPEN_EVENT, fn);
  return () => window.removeEventListener(OPEN_EVENT, fn);
};

export const messengerPath = () => {
  const role = localStorage.getItem("role")?.trim()?.toLowerCase();
  if (role === "superadmin") return "/dashboard/superadmin/messenger";
  if (role === "admin") return "/dashboard/admin/messenger";
  return "/dashboard/staff/messenger";
};

/* ---------------- "Message about…" contexts ---------------- */
// For <StaffName context={...}> on a task row. `task` is the task record (or
// a calendar event that points at one). conversationId is the chat the task's
// card was posted in when it was created (tasks.conversation_id).
export const taskContext = (task, taskId = task?.id) => {
  if (!taskId) return null;
  const title = task?.title || `Task #${taskId}`;
  return {
    type: "task",
    id: taskId,
    title,
    label: title,
    short: "this task",
    conversationId: task?.conversation_id || null,
    // only a real task row can be shown as a card straight away
    task: task?.id === taskId && task?.status ? task : null,
  };
};

/* ---------------- my conversations ---------------- */
// Ids of the chats the signed-in user is in, so "Open task chat" only shows
// for a chat they can actually open. Cached for a minute.
let convPromise = null;
let convAt = 0;
export const loadMyConversationIds = () => {
  if (!convPromise || Date.now() - convAt > 60000) {
    convAt = Date.now();
    convPromise = fetch(`${API_BASE_URL}/api/chat/conversations`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => new Set((Array.isArray(rows) ? rows : []).map((c) => String(c.id))))
      .catch(() => { convPromise = null; return new Set(); });
  }
  return convPromise;
};

// For <StaffName context={...}> on a calendar event (a calendar_events row).
// Generated calendar items (expiry-…, delivery-…) have no card.
export const eventContext = (ev) => {
  if (!ev || !/^\d+$/.test(String(ev.id))) return null;
  const title = ev.title || "Calendar event";
  return { type: "event", id: Number(ev.id), title, label: title, short: "this event" };
};

// For a note (notes row). `visibility` lets the chat window warn that a
// private note will show as a locked card to the other person.
export const noteContext = (note) => {
  if (!note?.id) return null;
  const title = note.title || "Untitled note";
  return { type: "note", id: Number(note.id), title, label: title, short: "this note", visibility: note.visibility };
};

// For a lead (leads row). `displayName` is the name already computed for the
// row (leads has no single "name" column — see leadName() in Leads.jsx).
export const leadContext = (lead, displayName) => {
  if (!lead?.id) return null;
  const title = [displayName, lead.service_needed].filter(Boolean).join(" — ") || `Lead #${lead.id}`;
  return { type: "lead", id: Number(lead.id), title, label: title, short: "this lead" };
};

// For an expense (expenses row).
export const expenseContext = (expense) => {
  if (!expense?.id) return null;
  const amount = expense.amount != null ? `₹${Number(expense.amount).toLocaleString("en-IN")}` : null;
  const title = [expense.description || expense.category, amount].filter(Boolean).join(" — ") || `Expense #${expense.id}`;
  return { type: "expense", id: Number(expense.id), title, label: title, short: "this expense" };
};

// For a wallet transaction (TransactionsSection row: id, description,
// fromWalletName/toWalletName, amount).
export const transactionContext = (tx) => {
  if (!tx?.id) return null;
  const what = tx.transactionType === "transfer" && (tx.fromWalletName || tx.toWalletName)
    ? `${tx.fromWalletName || "?"} → ${tx.toWalletName || "?"}`
    : tx.description || "Transaction";
  const amount = tx.amount != null ? `₹${Number(tx.amount).toLocaleString("en-IN")}` : null;
  const title = [what, amount].filter(Boolean).join(" — ");
  return { type: "transaction", id: Number(tx.id), title, label: title, short: "this transaction" };
};

// For a pending payment (PendingPaymentsSection row: id = service_entry_id, due).
export const paymentContext = (payment) => {
  if (!payment?.id) return null;
  const due = payment.due != null ? `₹${Number(payment.due).toLocaleString("en-IN")} due` : null;
  const title = [payment.customer?.name, due].filter(Boolean).join(" — ") || `Payment #${payment.id}`;
  return { type: "payment", id: Number(payment.id), title, label: title, short: "this payment" };
};

// For a referral/campaign token (tokens row: id, tokenId/tokenCode, customerName).
export const tokenContext = (token) => {
  if (!token?.id) return null;
  const code = token.tokenId || token.tokenCode;
  const title = [code, token.customerName].filter(Boolean).join(" — ") || `Token #${token.id}`;
  return { type: "token", id: Number(token.id), title, label: title, short: "this token" };
};

// For a leave request (leaves row).
const ymd10 = (d) => String(d || "").slice(0, 10);
export const leaveContext = (leave) => {
  if (!leave?.id) return null;
  const type = leave.type ? leave.type.replace(/_/g, " ") : "Leave";
  const from = ymd10(leave.from_date);
  const to = ymd10(leave.to_date);
  const title = `${type}${from ? ` — ${from}${to && to !== from ? ` to ${to}` : ""}` : ""}`;
  return { type: "leave", id: Number(leave.id), title, label: title, short: "this leave request" };
};
