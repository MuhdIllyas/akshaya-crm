// KSEB's public "Know your bill" page (kseb.in/knowyourbill), used from inside Sahayi. Staff type
// KSEB's CAPTCHA themselves: Sahayi only shows the picture, and never reads or stores it. One bill
// at a time, when someone clicks. Nothing from the bill is kept here; the PDF goes to the screen only.

import crypto from "crypto";
import zlib from "zlib";

const SITE = "https://kseb.in";
const TTL = 10 * 60_000;       // KSEB's own session lasts two hours
const PER_HOUR = 60;           // per staff member
const sessions = new Map();    // id -> { owner, cookies, token, at }
const starts = new Map();      // owner -> [times]

const problem = (status, message, extra) => Object.assign(new Error(message), { status, extra });
const DOWN = "KSEB's website isn't answering. Try again later, or type the amount by hand.";

// KSEB takes the consumer number in the address, so an error's own text must never reach the log
async function ask(session, path, { type, ajax } = {}) {
  let res;
  try {
    res = await fetch(`${SITE}${path}`, {
      redirect: "error",
      signal: AbortSignal.timeout(25_000),
      headers: {
        Accept: type || "text/html",
        Referer: `${SITE}/knowyourbill`,
        ...(session.cookies.size ? { Cookie: [...session.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
        ...(ajax ? { "X-Requested-With": "XMLHttpRequest", "X-CSRF-TOKEN": session.token } : {}),
      },
    });
  } catch (err) {
    console.error("ksebBill.js: no answer:", err.name);
    throw problem(502, DOWN);
  }
  for (const c of res.headers.getSetCookie()) {
    const pair = c.split(";")[0];
    const at = pair.indexOf("=");
    if (at > 0) session.cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1));
  }
  if (!res.ok) {
    console.error("ksebBill.js: answered", res.status);
    throw problem(502, DOWN);
  }
  return res;
}

async function picture(session, html) {
  const path = /https:\/\/kseb\.in(\/captcha\/[\w/?=&;.-]+)/.exec(String(html))?.[1];
  if (!path) throw problem(502, "KSEB's page has changed, so the bill can't be fetched. Type the amount by hand.");
  const res = await ask(session, path.replace(/&amp;/g, "&"), { type: "image/*" });
  const kind = /^image\/(png|jpe?g|gif|webp)/.exec(res.headers.get("content-type") || "")?.[0];
  const data = Buffer.from(await res.arrayBuffer());
  if (!kind || data.length > 300_000) throw problem(502, DOWN);
  return `data:${kind};base64,${data.toString("base64")}`;
}

const newPicture = async (session) =>
  picture(session, (await (await ask(session, "/refreshCaptcha", { type: "application/json", ajax: true })).json()).captcha);

/** Opens KSEB's page for one staff member. Returns { session, captcha } (a picture as a data: URL). */
export async function startKseb(owner) {
  const now = Date.now();
  for (const [k, s] of sessions) if (now - s.at > TTL || s.owner === owner) sessions.delete(k);
  for (const [k, list] of starts) if (list.every((t) => now - t > 3600_000)) starts.delete(k);
  const recent = (starts.get(owner) || []).filter((t) => now - t < 3600_000);
  if (recent.length >= PER_HOUR) throw problem(429, "Too many bills fetched this hour. Try again later, or type the amount by hand.");
  starts.set(owner, [...recent, now]);

  const session = { owner, cookies: new Map(), token: "", at: now };
  const html = await (await ask(session, "/knowyourbill")).text();
  session.token = /name="csrf-token"\s+content="([^"]+)"/.exec(html)?.[1] || "";
  const captcha = await picture(session, html);
  const id = crypto.randomUUID();
  sessions.set(id, session);
  return { session: id, captcha };
}

/** A new picture for the same session. */
export async function refreshKseb(owner, id) {
  return { captcha: await newPicture(find(owner, id)) };
}

function find(owner, id) {
  const session = sessions.get(String(id));
  if (!session || session.owner !== owner || Date.now() - session.at > TTL) {
    throw problem(410, "This took too long. Click Fetch bill again.");
  }
  return session;
}

/** With the letters staff typed: { bill, pdf }. A refusal carries KSEB's words and a new picture. */
export async function getKsebBill(owner, { session: id, consumer, mobile, captcha }) {
  const session = find(owner, id);
  const number = String(consumer || "").replace(/\D/g, "");
  const phone = String(mobile || "").replace(/\D/g, "").slice(-10);
  const letters = String(captcha || "").trim();
  if (number.length !== 13) throw problem(400, "The KSEB consumer number has 13 digits. Check it first.");
  if (phone.length !== 10) throw problem(400, "Enter the 10-digit mobile number registered with KSEB first.");
  if (!/^[\w]{1,8}$/.test(letters)) throw problem(400, "Type the letters shown in the picture.");

  const res = await ask(session, `/knowyourbilldetail?${new URLSearchParams({ consumerno: number, mobileno: phone, captcha: letters })}`,
    { type: "application/json", ajax: true });
  const answer = await res.json().catch(() => null);
  if (!answer?.pdf_file_data) {
    const said = String(answer?.msg || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    // each picture works once
    const next = await newPicture(session).catch(() => null);
    throw problem(422, said ? `KSEB says: ${said}` : "KSEB didn't give a bill. Check the numbers and try again.", { captcha: next });
  }
  sessions.delete(String(id));
  const bill = readKsebBill(Buffer.from(answer.pdf_file_data, "base64"));
  if (bill?.consumer && bill.consumer !== number) throw problem(502, "KSEB sent another consumer's bill. Try again.");
  return { bill, pdf: answer.pdf_file_data };
}

/* ---------- reading the bill ---------- */

const ymd = (s) => {
  const m = /^\s*(\d{2})-(\d{2})-(\d{4})/.exec(s || "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const rupees = (s) => (/^\s*-?[\d,]+\.\d{2}\s*$/.test(s || "") ? Number(s.replace(/,/g, "")) : null);

/** The texts of the PDF's first page as rows of cells, top to bottom. */
export function pdfRows(pdf) {
  const bin = pdf.toString("latin1");
  let page = null;
  for (const m of bin.matchAll(/\/Length (\d+)[^>]*>>\s*stream\r?\n/g)) {
    const at = m.index + m[0].length;
    try {
      const text = zlib.inflateSync(pdf.subarray(at, at + Number(m[1])), { maxOutputLength: 5_000_000 }).toString("latin1");
      if (text.includes(" Td [(")) { page = text; break; }
    } catch { /* a font or a picture */ }
  }
  if (!page) return [];
  const rows = new Map();
  for (const m of page.matchAll(/BT ([\d.]+) ([\d.]+) Td \[\(((?:\\.|[^\\)])*)\)\] TJ ET/g)) {
    const text = m[3].replace(/\\(.)/g, "$1").trim();
    if (!text) continue;
    const y = Math.round(Number(m[2]));
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push({ x: Number(m[1]), text });
  }
  return [...rows].sort((a, b) => b[0] - a[0]).map(([, cells]) => cells.sort((a, b) => a.x - b.x).map((c) => c.text));
}

/** { consumer, billDate, dueDate, total, payable } or null when the layout isn't the one we know. */
export function readKsebBill(pdf) {
  const rows = pdfRows(pdf);
  const after = (label) => {
    for (const r of rows) {
      const i = r.findIndex((c) => c.startsWith(label));
      if (i >= 0) return r.slice(i + 1);
    }
    return [];
  };
  const amount = (label) => {
    const cell = after(label).findLast((c) => rupees(c) !== null);
    return cell === undefined ? null : rupees(cell);
  };
  const bill = {
    consumer: after("Consumer#")[0]?.replace(/\D/g, "") || null,
    billDate: ymd(after("Bill Date")[0]),
    dueDate: ymd(after("Due Date")[0]),
    total: null,
    payable: amount("Net Payable"),
  };
  for (const r of rows) if (r.some((c) => c.startsWith("Total Amt."))) bill.total = rupees(r.at(-1));
  return bill.billDate && bill.dueDate && bill.payable !== null ? bill : null;
}
