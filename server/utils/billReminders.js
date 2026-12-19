// The WhatsApp reminder for a bill, sent by staff from Bills & Renewals in Malayalam or English.
//
// One approved template for every bill, with the same name in both languages (mapped as
// "bill_reminder" in Communication Settings). Its wording lives only in WhatsApp; Sahayi sends
// the picture at the top (see reminderImage.js) and four values, always in this order:
//   {{1}} customer  {{2}} bill  {{3}} its number, with what it is called  {{4}} amount

import pool from "../db.js";
import { cleanParam } from "./automationParams.js";
import { noteInChat, isQuietNow } from "./askCustomer.js";
import { triggerNotification } from "./communication/notificationEngine.js";
import { identifying, recordContact } from "./bills.js";
import { publicLink } from "./reminderImage.js";

export const EVENT_KEY = "bill_reminder";
export const LANGS = ["ml", "en"];
const AGAIN_AFTER_S = 60; // a double click, or two people at once, never sends twice

const ASK_US = { en: "Please ask us", ml: "ഞങ്ങളോട് ചോദിക്കുക" };

// The usual bills in Malayalam, unless Service Management has another name for them.
// A welfare fund that isn't here keeps its own English name: "ക്ഷേമനിധി" alone doesn't say which.
const BILLS_ML = [
  [/kseb|electricity/i, "കെ.എസ്.ഇ.ബി ബിൽ"],
  [/land tax/i, "ഭൂനികുതി"],
  [/(building|property) tax/i, "കെട്ടിട നികുതി"],
  [/vehicle tax/i, "വാഹന നികുതി"],
  [/knrk|pravasi/i, "പ്രവാസി ക്ഷേമനിധി"],
  [/motor/i, "മോട്ടോർ തൊഴിലാളി ക്ഷേമനിധി"],
  [/^welfare( fund)?( payments?)?$/i, "ക്ഷേമനിധി"],
  [/water/i, "വാട്ടർ ബിൽ"],
];

const LABELS_ML = [
  [/consumer/i, "കൺസ്യൂമർ നമ്പർ"],
  [/vehicle/i, "വാഹന നമ്പർ"],
  [/employee/i, "എംപ്ലോയി കോഡ്"],
  [/member/i, "മെമ്പർ നമ്പർ"],
  [/village/i, "വില്ലേജ്"],
  [/survey/i, "സർവേ നമ്പർ"],
  [/thandaper/i, "തണ്ടപ്പേർ നമ്പർ"],
  [/panchayat/i, "പഞ്ചായത്ത്"],
  [/ward/i, "വാർഡ്"],
  [/house/i, "വീട്ടു നമ്പർ"],
];
const inMalayalam = (list, text) => list.find(([re]) => re.test(text))?.[1];

// "1 Year Payment" and "Bill Payment (upto 5000)" are prices, not the name of a bill
const namesABill = (type) => !!type && !/\d/.test(type) && !/^((bill|tax|online|new) )*(payments?|renewals?|new|others?|general)$/i.test(type.trim());

const httpErr = (status, message) => Object.assign(new Error(message), { status });

/** Which bill it is, as exactly as Sahayi knows: "Motor Welfare", not "Welfare Payments". */
function billName(b, lang) {
  const type = (b.type_name || (namesABill(b.chosen_type) ? b.chosen_type : "")).trim();
  // "Welfare Payments" linked to the motor website: its vehicle and employer payments are Motor Welfare, a tailors' fund is not
  const motor = b.site === "motor" && !/motor/i.test(b.service_name) && (b.type_name || !type || /vehicle|employ/i.test(type));
  const service = motor ? "Motor Welfare" : b.service_name;
  // "Tailoring" or "VEHICLE PAYMENT" needs the service's name to make sense
  const own = !type ? service : /welfare|tax|fund|kseb|knrk|water/i.test(type) ? type : `${type} - ${service}`;
  if (lang !== "ml") return own;
  const named = b.type_name || !type ? b.name_ml : null; // the service's Malayalam name doesn't say which type
  return named || inMalayalam(BILLS_ML, own) || own;
}

const PLATE = /^(kl[\s-]*\d{1,2}[\s-]*[a-z]{0,3}|[a-z]{2}[\s-]*\d{1,2}[\s-]*[a-z]{1,3})[\s-]*\d{1,4}$/i; // KL10AB1234, KL 10 1234, TN 5 B 77

/** "Vehicle number KL10AB1234": each kind of bill calls its number something else. */
function billNumber(b, lang) {
  return identifying(b.fields || []).map((f) => {
    const value = String(b.details?.[f.key] || "").trim();
    if (!value) return null;
    let label = f.label;
    const plate = PLATE.test(value);
    if (/vehicle.* or .*employee/i.test(label)) label = plate ? "Vehicle number" : "Employee code";
    else if (b.site === "motor" && plate) label = "Vehicle number"; // also where the detail is named "Member number"
    else if (b.site === "motor" && /employ/i.test(b.chosen_type || "")) label = "Employee code";
    return `${(lang === "ml" && inMalayalam(LABELS_ML, label)) || label} ${value}`;
  }).filter(Boolean).join(", ");
}

/** The values of the template, in its order. The name staff gave a bill tells a customer's two bills apart. */
export function reminderValues(b, lang) {
  const name = billName(b, lang);
  return [
    b.customer_name,
    b.label ? `${name} (${b.label})` : name,
    billNumber(b, lang) || ASK_US[lang],
    Number(b.amount) > 0 ? `₹${Number(b.amount).toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : ASK_US[lang],
  ].map(cleanParam);
}

const centreOf = async (centreId) =>
  (await pool.query(
    `SELECT a.reminder_image AS image, (m.id IS NOT NULL AND a.reminder_image IS NOT NULL) AS ready
       FROM centres c
       LEFT JOIN communication_accounts a ON a.id = c.communication_account_id AND a.is_active
       LEFT JOIN communication_template_mappings m ON m.communication_account_id = a.id AND m.event_key = $2
      WHERE c.id = $1`, [centreId, EVENT_KEY])).rows[0];

/** For the open bill on the page: whether a reminder can be sent, and the language offered first. */
export async function reminderState(bill) {
  const centre = await centreOf(bill.centre_id);
  return {
    ready: !!centre?.ready, // the template and its picture are set up for this centre
    quiet: isQuietNow(),
    lang: bill.message_lang || "ml",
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
    service_name: service.name, type_name: service.type_name, chosen_type: service.chosen_type, name_ml: service.bill_settings.nameMl,
    customer_name: account.customer_name, label: account.label, amount: cycle.amount,
    site: service.bill_settings.site, fields: service.bill_settings.fields, details: account.details,
  };
  const values = reminderValues(b, lang);
  const amount = values.at(-1);
  const sent = await triggerNotification({
    eventKey: EVENT_KEY, centreId: account.centre_id, customerPhone: account.phone, language: lang, timeout: 20000,
    customComponents: [
      { type: "header", parameters: [{ type: "image", image: { link: publicLink(centre.image) } }] },
      { type: "body", parameters: values.map((text) => ({ type: "text", text: text || "-" })) },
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
  await noteInChat(account.centre_id, account.phone, `📨 Bill reminder sent in ${lang === "ml" ? "Malayalam" : "English"}: ${values[1]}${Number(cycle.amount) > 0 ? `, ${amount}` : ""}`, io)
    .catch((e) => console.error("[bill reminder] chat line failed:", e.message));
}
