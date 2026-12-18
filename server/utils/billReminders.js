// The WhatsApp reminder for a bill, sent by staff from Bills & Renewals in Malayalam or English.
//
// One approved template for every bill, with the same name in both languages (mapped as
// "bill_reminder" in Communication Settings). Its wording is approved outside Sahayi; TEXT below is
// the same wording, so that staff can read the message before it goes. Change both together.
//   {{1}} customer  {{2}} bill  {{3}} amount  {{4}} last date  {{5}} centre

import pool from "../db.js";
import { cleanParam } from "./automationParams.js";
import { noteInChat, isQuietNow } from "./askCustomer.js";
import { triggerNotification } from "./communication/notificationEngine.js";
import { identifying, recordContact } from "./bills.js";

export const EVENT_KEY = "bill_reminder";
export const LANGS = ["ml", "en"];
const AGAIN_AFTER_S = 60; // a double click, or two people at once, never sends twice

export const TEXT = {
  en: `Dear {{1}},

This is your reminder for {{2}}.

Amount: {{3}}
Last date: {{4}}

You can pay it at {{5}}. If you have already paid, please ignore this message.`,
  ml: `പ്രിയ {{1}},

{{2}} അടയ്ക്കാനുള്ള ഓർമ്മപ്പെടുത്തലാണിത്.

തുക: {{3}}
അവസാന തീയതി: {{4}}

{{5}} കേന്ദ്രത്തിൽ പണം അടയ്ക്കാം. ഇതിനകം അടച്ചിട്ടുണ്ടെങ്കിൽ ഈ സന്ദേശം അവഗണിക്കുക.`,
};
// What is submitted for approval: the two texts, and an example of each value
export const TEMPLATE_WORDING = {
  text: TEXT,
  samples: {
    en: ["Rasheed K", "KSEB bill (1160000000101)", "₹1,240", "31 March 2027", "Akshaya Pukayur"],
    ml: ["റഷീദ് കെ", "കെ.എസ്.ഇ.ബി ബിൽ (1160000000101)", "₹1,240", "31 മാർച്ച് 2027", "അക്ഷയ പുകയൂർ"],
  },
};
const UNKNOWN = {
  en: { amount: "Please ask us", date: "Printed on your bill" },
  ml: { amount: "ഞങ്ങളോട് ചോദിക്കുക", date: "ബില്ലിൽ നോക്കുക" },
};
const MONTHS = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  ml: ["ജനുവരി", "ഫെബ്രുവരി", "മാർച്ച്", "ഏപ്രിൽ", "മേയ്", "ജൂൺ", "ജൂലൈ", "ഓഗസ്റ്റ്", "സെപ്റ്റംബർ", "ഒക്ടോബർ", "നവംബർ", "ഡിസംബർ"],
};

// The usual bills in Malayalam, unless Service Management has another name for them
const MALAYALAM = [
  [/kseb|electricity/i, "കെ.എസ്.ഇ.ബി ബിൽ"],
  [/land tax/i, "ഭൂനികുതി"],
  [/(building|property) tax/i, "കെട്ടിട നികുതി"],
  [/vehicle tax/i, "വാഹന നികുതി"],
  [/knrk|pravasi/i, "പ്രവാസി ക്ഷേമനിധി"],
  [/motor/i, "മോട്ടോർ തൊഴിലാളി ക്ഷേമനിധി"],
  [/welfare/i, "ക്ഷേമനിധി"],
  [/water/i, "വാട്ടർ ബിൽ"],
];

const httpErr = (status, message) => Object.assign(new Error(message), { status });
const longDate = (ymd, lang) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return `${d} ${MONTHS[lang][m - 1]} ${y}`;
};

/** The five values of the template, in its order. b: service_name, type_name, names, fields, details, label, amount, due_date… */
export function reminderValues(b, lang) {
  const own = b.type_name || b.service_name;
  const name = lang === "ml" ? b.name_ml || MALAYALAM.find(([re]) => re.test(own))?.[1] || own : own;
  const which = identifying(b.fields).map((f) => b.details?.[f.key]).filter(Boolean).join(", ") || b.label;
  return [
    b.customer_name,
    which ? `${name} (${which})` : name,
    Number(b.amount) > 0 ? `₹${Number(b.amount).toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : UNKNOWN[lang].amount,
    b.due_date ? longDate(b.due_date, lang) : UNKNOWN[lang].date,
    b.centre_name,
  ].map(cleanParam);
}

export const reminderText = (b, lang) => {
  const values = reminderValues(b, lang);
  return TEXT[lang].replace(/\{\{(\d)\}\}/g, (_, n) => values[n - 1]);
};

const centreOf = async (centreId) =>
  (await pool.query(
    `SELECT c.name, EXISTS (SELECT 1 FROM communication_accounts a
                              JOIN communication_template_mappings m ON m.communication_account_id = a.id AND m.event_key = $2
                             WHERE a.id = c.communication_account_id AND a.is_active) AS ready
       FROM centres c WHERE c.id = $1`, [centreId, EVENT_KEY])).rows[0];

/** For the open bill on the page: the message in both languages, and whether it can be sent. */
export async function reminderPreview(bill) {
  const centre = await centreOf(bill.centre_id);
  const b = { ...bill, centre_name: centre?.name };
  return {
    ready: !!centre?.ready, // the template is set up for this centre
    quiet: isQuietNow(),
    lang: bill.message_lang || "ml",
    text: Object.fromEntries(LANGS.map((l) => [l, reminderText(b, l)])),
  };
}

/**
 * Sends it and notes the contact. locked: the open bill (lockOpen), so nobody else sends meanwhile.
 * agreed: staff ticked that the customer agrees to reminders, when that wasn't saved yet.
 */
export async function sendReminder(db, locked, { lang, agreed } = {}, staffId, io) {
  const { account, cycle, service } = locked;
  if (!LANGS.includes(lang)) throw httpErr(400, "Choose Malayalam or English");
  if (!account.remind_ok && agreed !== true) throw httpErr(400, "Ask the customer first: they have not agreed to reminders on WhatsApp");
  if (isQuietNow()) throw httpErr(400, "Customers are not messaged between 9 PM and 8 AM.");
  const again = await db.query(
    "SELECT 1 FROM bill_contacts WHERE cycle_id = $1 AND lang IS NOT NULL AND created_at > NOW() - make_interval(secs => $2)", [cycle.id, AGAIN_AFTER_S]);
  if (again.rows.length) throw httpErr(409, "A reminder was sent just now");

  const centre = await centreOf(account.centre_id);
  if (!centre?.ready) throw httpErr(400, "WhatsApp reminders aren't set up for this centre yet, so nothing was sent.");
  const b = {
    service_name: service.name, type_name: service.type_name, name_ml: service.bill_settings.nameMl, fields: service.bill_settings.fields,
    customer_name: account.customer_name, details: account.details, label: account.label,
    amount: cycle.amount, due_date: cycle.due_date, centre_name: centre.name,
  };
  const sent = await triggerNotification({
    eventKey: EVENT_KEY, centreId: account.centre_id, customerPhone: account.phone, templateParams: reminderValues(b, lang), language: lang, timeout: 20000,
  });
  if (!sent?.success) {
    if (/timeout/i.test(String(sent?.error))) throw httpErr(502, "WhatsApp didn't answer in time. The message may have gone: ask the customer before sending it again.");
    throw httpErr(502, "WhatsApp didn't accept the message, so nothing was sent. Try the other language, or call the customer.");
  }

  await recordContact(db, locked, { how: "whatsapp", lang }, staffId);
  await db.query("UPDATE bill_cycles SET undo = NULL WHERE id = $1", [cycle.id]); // a sent message can't be taken back
  await db.query(
    `UPDATE bill_accounts SET message_lang = $2, remind_ok_at = CASE WHEN remind_ok THEN remind_ok_at ELSE NOW() END, remind_ok = TRUE, updated_at = NOW() WHERE id = $1`,
    [account.id, lang]);
  await noteInChat(account.centre_id, account.phone, `📨 ${reminderText(b, lang)}`, io)
    .catch((e) => console.error("[bill reminder] chat line failed:", e.message));
}
