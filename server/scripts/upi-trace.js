#!/usr/bin/env node
// Trace UPI payment notifications for one day: what each companion phone
// forwarded, and what the server did with it. Run on the server, from /server.
//
//   node scripts/upi-trace.js                     today, default organization
//   node scripts/upi-trace.js --date 2026-11-29   another day (India time)
//   node scripts/upi-trace.js --org qa-org        another organization
//   node scripts/upi-trace.js --centre 8          one centre only
//
// For a payment staff say is missing, find its time in the list:
//   - not in the list at all      → the phone never read the notification
//   - "NOT A PAYMENT"             → the server's reader didn't understand the text
//   - "DROPPED: …"                → the server thought it was a repeat or an old one
//   - "SAVED, NO WALLET"          → saved, but not shown (no wallet set up for that app)
//   - "SAVED → <wallet>"          → saved and shown to staff

import "dotenv/config";
import { DEFAULT_ORG_SLUG, getOrgBySlug, isMultiTenant, poolFor, fallbackPool } from "../tenancy/registry.js";
import { parseAppNotification } from "../utils/upiCredit.js";

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : null;
};

const day = arg("date") || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const centre = arg("centre") ? Number(arg("centre")) : null;
const slug = arg("org") || DEFAULT_ORG_SLUG;

const time = (d) =>
  d ? new Date(d).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";
const ago = (d) => {
  if (!d) return "never";
  const m = Math.round((Date.now() - new Date(d).getTime()) / 60000);
  return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const clip = (s, n) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

async function main() {
  let pool;
  if (isMultiTenant()) {
    const org = await getOrgBySlug(slug);
    if (!org) throw new Error(`No organization "${slug}"`);
    pool = poolFor(org);
  } else {
    pool = fallbackPool();
  }

  const from = `${day}T00:00:00+05:30`;
  const params = [from];
  const centreSql = centre ? ` AND n.centre_id = $2` : "";
  if (centre) params.push(centre);

  // Phones: are they alive and reading notifications?
  const devices = await pool.query(
    `SELECT d.id, d.centre_id, c.name AS centre, d.device_name, d.app_version, d.last_seen,
            d.notification_access, d.reader_connected, d.last_any_notification_at, d.last_payment_notification_at,
            d.socket_connected, d.outbox_pending, d.recovered_payments, d.battery_unrestricted
       FROM companion_devices d LEFT JOIN centres c ON c.id = d.centre_id
      WHERE d.is_active = TRUE ${centre ? "AND d.centre_id = $1" : ""}
      ORDER BY d.centre_id`,
    centre ? [centre] : []
  );
  console.log(`\nCompanion phones (${devices.rows.length})`);
  for (const d of devices.rows) {
    console.log(
      `  centre ${d.centre_id} ${clip(d.centre, 28)} · ${clip(d.device_name, 20)} · app ${d.app_version || "?"}\n` +
      `     last heartbeat ${ago(d.last_seen)} · notification access ${d.notification_access ?? "?"} · reader connected ${d.reader_connected ?? "?"}\n` +
      `     last notification seen ${ago(d.last_any_notification_at)} · last payment sent ${ago(d.last_payment_notification_at)}
` +
      `     live connection ${d.socket_connected ?? "? (app before 1.3)"} · waiting on phone ${d.outbox_pending ?? "?"} · ` +
      `missed then recovered ${d.recovered_payments ?? "?"} · battery saving off ${d.battery_unrestricted ?? "?"}`
    );
  }

  const { rows } = await pool.query(
    `SELECT n.id, n.centre_id, n.package, n.title, n.body, n.posted_at, n.received_at,
            u.id AS credit_id, u.amount, w.name AS wallet
       FROM companion_notification_logs n
       LEFT JOIN upi_credits u ON u.notification_log_id = n.id
       LEFT JOIN wallets w ON w.id = u.wallet_id
      WHERE n.received_at >= $1::timestamptz AND n.received_at < $1::timestamptz + INTERVAL '1 day'${centreSql}
      ORDER BY n.posted_at`,
    params
  );

  console.log(`\nUPI app notifications forwarded on ${day}: ${rows.length}\n`);
  const counts = {};
  for (const r of rows) {
    let result;
    if (r.credit_id) result = r.wallet ? `SAVED → ${r.wallet}` : "SAVED, NO WALLET (not shown to staff)";
    else if (!parseAppNotification(r.package, r.title, r.body)) result = "NOT A PAYMENT (text not understood)";
    else result = "DROPPED: repeat of another payment, or an old notification";
    const kind = result.split(/[ :→(]/)[0];
    counts[kind] = (counts[kind] || 0) + 1;
    const late = r.posted_at && r.received_at && new Date(r.received_at) - new Date(r.posted_at) > 120000
      ? ` (reached server ${time(r.received_at)})` : "";
    console.log(`${time(r.posted_at)}  centre ${r.centre_id}  ${r.package.split(".").slice(-2).join(".")}${late}`);
    console.log(`          ${clip([r.title, r.body].filter(Boolean).join(" — "), 110)}`);
    console.log(`          ${result}\n`);
  }
  console.log("Summary:", Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ") || "nothing forwarded");
}

main().then(() => process.exit(0), (err) => { console.error(err.message); process.exit(1); });
