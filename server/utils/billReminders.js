// The WhatsApp reminder for a bill, sent by staff from Bills & Renewals in Malayalam or English.
//
// One approved template for every bill, with the same name in both languages (mapped as
// "bill_reminder" in Communication Settings). Its wording is approved outside Sahayi; TEXT below is
// the same wording, so that staff can read the message before it goes. Change both together.
// *…* is bold in WhatsApp.
//   {{1}} customer  {{2}} bill  {{3}} amount.  The centre's name is the footer: fixed text in the template.
// The template has a picture at the top, which WhatsApp needs with every message: see reminderImage.js.
// The wording never names UPI or a payment app: customers reply, and the centre makes the payment.

import pool from "../db.js";
import { cleanParam } from "./automationParams.js";
import { noteInChat, isQuietNow } from "./askCustomer.js";
import { triggerNotification } from "./communication/notificationEngine.js";
import { recordContact } from "./bills.js";
import { publicLink } from "./reminderImage.js";

export const EVENT_KEY = "bill_reminder";
export const LANGS = ["ml", "en"];
const AGAIN_AFTER_S = 60; // a double click, or two people at once, never sends twice

export const TEXT = {
  en: `🔔 *Bill Payment Reminder*

Hello {{1}},

This is a friendly reminder about your bill payment. Here are the details:

🧾 *Bill:* {{2}}
💰 *Amount:* {{3}}

📲 *Pay from home:* No need to visit the Akshaya centre. Just reply to this message and we will take care of the rest.

If you have already paid, please ignore this message. Thank you! 🙏`,
  ml: `🔔 *ബിൽ പേയ്‌മെന്റ് ഓർമ്മപ്പെടുത്തൽ*

പ്രിയ {{1}},

നിങ്ങളുടെ ബിൽ അടയ്ക്കുന്ന കാര്യം സ്നേഹപൂർവ്വം ഓർമ്മിപ്പിക്കുന്നു. വിവരങ്ങൾ താഴെ:

🧾 *ബിൽ:* {{2}}
💰 *തുക:* {{3}}

📲 *വീട്ടിലിരുന്ന് പേയ്‌മെന്റ് ചെയ്യാം:* അക്ഷയ കേന്ദ്രത്തിൽ വരേണ്ടതില്ല. ഈ സന്ദേശത്തിന് മറുപടി അയച്ചാൽ മതി, ബാക്കി ഞങ്ങൾ ചെയ്തുതരാം.

നിങ്ങൾ ഇതിനകം പണമടച്ചിട്ടുണ്ടെങ്കിൽ ദയവായി ഈ സന്ദേശം അവഗണിക്കുക. നന്ദി! 🙏`,
};
// What is submitted for approval: the two texts, and an example of each value
export const TEMPLATE_WORDING = {
  text: TEXT,
  samples: { en: ["Rasheed K", "KSEB Bill", "₹1,240"], ml: ["റഷീദ് കെ", "കെ.എസ്.ഇ.ബി ബിൽ", "₹1,240"] },
};
const NO_AMOUNT = { en: "Please ask us", ml: "ഞങ്ങളോട് ചോദിക്കുക" };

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

/** The values of the template, in its order. The name staff gave a bill tells a customer's two bills apart. */
export function reminderValues(b, lang) {
  const own = b.type_name || b.service_name;
  const name = lang === "ml" ? b.name_ml || MALAYALAM.find(([re]) => re.test(own))?.[1] || own : own;
  return [
    b.customer_name,
    b.label ? `${name} (${b.label})` : name,
    Number(b.amount) > 0 ? `₹${Number(b.amount).toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : NO_AMOUNT[lang],
  ].map(cleanParam);
}

export const reminderText = (b, lang) => {
  const values = reminderValues(b, lang);
  return TEXT[lang].replace(/\{\{(\d)\}\}/g, (_, n) => values[n - 1]);
};

const centreOf = async (centreId) =>
  (await pool.query(
    `SELECT c.name, a.reminder_image AS image, (m.id IS NOT NULL AND a.reminder_image IS NOT NULL) AS ready
       FROM centres c
       LEFT JOIN communication_accounts a ON a.id = c.communication_account_id AND a.is_active
       LEFT JOIN communication_template_mappings m ON m.communication_account_id = a.id AND m.event_key = $2
      WHERE c.id = $1`, [centreId, EVENT_KEY])).rows[0];

/** For the open bill on the page: the message in both languages, and whether it can be sent. */
export async function reminderPreview(bill) {
  const centre = await centreOf(bill.centre_id);
  return {
    ready: !!centre?.ready, // the template and its picture are set up for this centre
    image: centre?.image || null,
    quiet: isQuietNow(),
    lang: bill.message_lang || "ml",
    footer: centre?.name || "",
    text: Object.fromEntries(LANGS.map((l) => [l, reminderText(bill, l)])),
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
    service_name: service.name, type_name: service.type_name, name_ml: service.bill_settings.nameMl,
    customer_name: account.customer_name, label: account.label, amount: cycle.amount,
  };
  const sent = await triggerNotification({
    eventKey: EVENT_KEY, centreId: account.centre_id, customerPhone: account.phone, language: lang, timeout: 20000,
    customComponents: [
      { type: "header", parameters: [{ type: "image", image: { link: publicLink(centre.image) } }] },
      { type: "body", parameters: reminderValues(b, lang).map((text) => ({ type: "text", text: text || "-" })) },
    ],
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
  await noteInChat(account.centre_id, account.phone, `📨 ${reminderText(b, lang).replace(/^(\S+ )\*(.+?)\*/gm, "$1$2")}`, io)
    .catch((e) => console.error("[bill reminder] chat line failed:", e.message));
}
