// The public websites a bill can be fetched from, used from inside Sahayi. Staff type the site's
// CAPTCHA themselves: Sahayi only shows the picture, and never reads or stores it. One bill at a
// time, when someone clicks. Only the amount and dates are passed on: names, addresses and the rest
// of an answer are dropped here, and nothing is kept.
//
// services.bill_settings.site = a key of SITES, chosen in Service Management.

import crypto from "crypto";
import { readKsebBill } from "./ksebBill.js";
import { isYMD, todayIST } from "./dates.js";

const TTL = 10 * 60_000;       // the sites' own sessions last longer
const PER_HOUR = 60;           // per staff member
const sessions = new Map();    // id -> { site, owner, cookies, token, at }
const starts = new Map();      // owner -> [times]

const problem = (status, message, extra) => Object.assign(new Error(message), { status, extra });
const clean = (html) => String(html || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().slice(0, 200);
const number = (v) => {
  const n = Number(String(v ?? "").replace(/,/g, "").trim() || 0);
  return Number.isFinite(n) ? n : null;
};
const paise = (n) => Math.round(n * 100) / 100;
const down = (site) => `${site.name}'s website isn't answering. Try again later, or go on without it.`;
const changed = (site) => problem(502, `${site.name}'s website has changed, so the bill can't be fetched. Open the website instead.`);

/* ---------- the sites ----------
   input(values): what the site needs, checked, or an error for staff.
   open: the page's path. picture(html): path of the CAPTCHA picture. another(session): path of a new one.
   get(session, input, captcha): { bill, pdf?, period? } or { said } when the site refused. */

const kseb = {
  name: "KSEB",
  origin: "https://kseb.in",
  open: "/knowyourbill",
  letters: 8,
  input({ number: n, mobile }) {
    const consumer = String(n || "").replace(/\D/g, "");
    const phone = String(mobile || "").replace(/\D/g, "").slice(-10);
    if (consumer.length !== 13) throw problem(400, "The KSEB consumer number has 13 digits. Check it first.");
    if (phone.length !== 10) throw problem(400, "Enter the 10-digit mobile number registered with KSEB first.");
    return { consumer, phone };
  },
  token: (html) => /name="csrf-token"\s+content="([^"]+)"/.exec(html)?.[1],
  picture: (html) => /https:\/\/kseb\.in(\/captcha\/[\w/?=&;.-]+)/.exec(html)?.[1],
  another: async (s) => kseb.picture((await askJson(s, "/refreshCaptcha"))?.captcha || ""),
  async get(s, { consumer, phone }, captcha) {
    const answer = await askJson(s, `/knowyourbilldetail?${new URLSearchParams({ consumerno: consumer, mobileno: phone, captcha })}`);
    if (!answer?.pdf_file_data) return { said: clean(answer?.msg) };
    const bill = readKsebBill(Buffer.from(answer.pdf_file_data, "base64"));
    if (bill?.consumer && bill.consumer !== consumer) throw problem(502, "KSEB sent another consumer's bill. Try again.");
    return { bill, pdf: answer.pdf_file_data };
  },
};

const KNRK_SAID = {
  2: "the member number and date of birth don't match.",
  3: "the date of birth is wrong.",
  4: "the member number and date of birth are needed.",
  5: "the letters were wrong.",
  6: "only registered members can pay here.",
  nodata: "no member found.",
  PensionDate: "payment is not possible after the pension date.",
};
const knrk = {
  name: "KNRK",
  origin: "https://register.pravasikerala.org",
  open: "/public/index.php/online/quick_pay",
  letters: 10,
  input({ number: n, dob }) {
    const member = String(n || "").replace(/\s+/g, "");
    if (!/^\w{1,10}$/.test(member)) throw problem(400, "The KNRK member number has at most 10 digits. Check it first.");
    if (!isYMD(dob) || dob > todayIST()) throw problem(400, "Add the member's date of birth first.");
    return { member, dob: dob.split("-").reverse().join("/") };
  },
  token: (html) => /name="_token"[^>]*value="(\w+)"/.exec(html)?.[1],
  picture: (html) => (/\/public\/index\.php\/captcha\?/.test(html) ? knrk.another() : null),
  another: () => `/public/index.php/captcha?${crypto.randomBytes(4).toString("hex")}`,
  async get(s, { member, dob }, captcha) {
    const a = await askJson(s, "/public/index.php/online/member_details", { subs_no: member, dob, captcha, action: "view", _token: s.token });
    if (String(a?.status) !== "1") return { said: KNRK_SAID[a?.status] || clean(a?.message) };
    const [pending, fine] = [number(a.pendingamount), number(a.Fine)];
    if (pending === null || fine === null || a.pendingamount === undefined) return { bill: null };
    return { bill: { payable: paise(pending + fine), fine } };
  },
};

// Vehicle owners pay by vehicle number, workers by employee code
const motor = {
  name: "Motor Welfare",
  origin: "https://kmtwwfb.kerala.gov.in",
  open: "/index.php/paymentservice/paymentservice",
  letters: 6,
  input({ number: n, as }) {
    const owner = as === "owner";
    const id = owner ? String(n || "").toUpperCase().replace(/[^A-Z0-9]/g, "") : String(n || "").replace(/\s+/g, "");
    if (!/^[\w/-]{3,30}$/.test(id)) throw problem(400, `Add the ${owner ? "vehicle number" : "employee code"} first.`);
    return { id, owner };
  },
  token: (html) => /name="csrf_token"[^>]*value="(\w+)"/.exec(html)?.[1],
  picture: (html) => (/\/index\.php\/captcha\/flat\?/.test(html) ? motor.another() : null),
  another: () => `/index.php/captcha/flat?${crypto.randomBytes(4).toString("hex")}`,
  async get(s, { id, owner }, captcha) {
    const a = await askJson(s, `/index.php/paymentservice/${owner ? "checkemployer" : "checkmember"}`,
      { id, captcha, formid: owner ? "owner-formdata" : "employee-formdata", _token: s.token });
    if (!a?.success) {
      const first = a?.errors && Object.values(a.errors).flat()[0];
      return { said: clean(first || (typeof a?.message === "string" ? a.message : "")) };
    }
    return readMotor(String(a.message || ""));
  },
};

export const SITES = { kseb, knrk, motor };
export const siteUrl = (key) => (SITES[key] ? SITES[key].origin + SITES[key].open : null);

/** The amount in Motor Welfare's page: its total, with the first open instalment, as the page itself adds it up. */
export function readMotor(html) {
  const tags = html.match(/<input\b[^>]*>/gi) || [];
  const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1];
  const has = (tag, name) => new RegExp(`\\s${name}(?=[\\s=/>])`, "i").test(tag);
  const value = (id) => attr(tags.find((t) => attr(t, "id") === id) || "", "value");
  const total = value("total_amount");
  const base = total === undefined || !String(total).trim() ? null : number(total);
  if (base === null) {
    // only the names of its boxes, to learn the layout
    console.error("billSites.js: Motor Welfare answered without a total; boxes:", tags.map((t) => attr(t, "id")).filter((i) => /^[\w-]{1,40}$/.test(i || "")).join(" "));
    return { bill: null };
  }
  const instalments = tags.filter((t) => /\bemi-checkbox\b/.test(attr(t, "class") || ""));
  const first = instalments.findIndex((t) => !has(t, "disabled"));
  const extra = instalments.filter((t, i) => i === first || has(t, "checked"))
    .reduce((sum, t) => sum + (number(attr(t, "data-wf")) || 0) + (number(attr(t, "data-interest")) || 0), 0);
  const until = clean(/id=["']pay_to_label["'][^>]*>([^<]*)</i.exec(html)?.[1]);
  return { bill: { payable: paise(base + extra + (number(value("adv_amount")) || 0)), until: /^[\w/ .,-]{4,20}$/.test(until) ? until : null } };
}

/* ---------- asking a site ---------- */

// The numbers can be in the address, so an error's own text must never reach the log
async function ask(session, path, { type = "text/html", ajax = false, form = null } = {}) {
  const { site } = session;
  let res;
  try {
    res = await fetch(`${site.origin}${path}`, {
      method: form ? "POST" : "GET",
      body: form ? new URLSearchParams(form) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(25_000),
      headers: {
        Accept: type,
        Referer: `${site.origin}${site.open}`,
        ...(session.cookies.size ? { Cookie: [...session.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
        ...(ajax ? { "X-Requested-With": "XMLHttpRequest", "X-CSRF-TOKEN": session.token } : {}),
      },
    });
  } catch (err) {
    console.error(`billSites.js: no answer from ${site.name}:`, err.name);
    throw problem(502, down(site));
  }
  for (const c of res.headers.getSetCookie()) {
    const pair = c.split(";")[0];
    const at = pair.indexOf("=");
    if (at > 0) session.cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1));
  }
  if (res.status === 419) throw problem(410, "This took too long. Click Fetch bill again.");
  // a refusal (wrong letters, unknown number) can come as a 4xx with the reason in JSON
  const reason = ajax && [400, 401, 404, 422].includes(res.status) && /json/.test(res.headers.get("content-type") || "");
  if (!res.ok && !reason) {
    console.error(`billSites.js: ${site.name} answered`, res.status);
    throw problem(502, down(site));
  }
  return res;
}

const askJson = async (session, path, form) =>
  (await ask(session, path, { type: "application/json", ajax: true, form })).json().catch(() => null);

// By its first bytes: KNRK sends its PNG labelled as a web page
const KINDS = [["png", "89504e47"], ["jpeg", "ffd8ff"], ["gif", "47494638"]];

async function picture(session, path) {
  if (!path) throw changed(session.site);
  const res = await ask(session, path.replace(/&amp;/g, "&"), { type: "image/*" });
  const data = Buffer.from(await res.arrayBuffer());
  const kind = KINDS.find(([, bytes]) => data.toString("hex", 0, 4).startsWith(bytes))?.[0];
  if (!kind || data.length > 300_000) throw problem(502, down(session.site));
  return `data:image/${kind};base64,${data.toString("base64")}`;
}

const newPicture = async (session) => picture(session, await session.site.another(session));

/* ---------- what the page uses ---------- */

/** Opens the site for one staff member. Returns { session, captcha } (a picture as a data: URL). */
export async function startFetch(owner, key) {
  const site = Object.hasOwn(SITES, String(key)) ? SITES[key] : null;
  if (!site) throw problem(400, "This bill can't be fetched from a website");
  const now = Date.now();
  for (const [k, s] of sessions) if (now - s.at > TTL || s.owner === owner) sessions.delete(k);
  for (const [k, list] of starts) if (list.every((t) => now - t > 3600_000)) starts.delete(k);
  const recent = (starts.get(owner) || []).filter((t) => now - t < 3600_000);
  if (recent.length >= PER_HOUR) throw problem(429, "Too many bills fetched this hour. Try again later, or open the website.");
  starts.set(owner, [...recent, now]);

  const session = { site, owner, cookies: new Map(), token: "", at: now };
  const html = await (await ask(session, site.open)).text();
  session.token = site.token(html) || "";
  if (!session.token) throw changed(site);
  const captcha = await picture(session, site.picture(html));
  const id = crypto.randomUUID();
  sessions.set(id, session);
  return { session: id, captcha };
}

function find(owner, id) {
  const session = sessions.get(String(id));
  if (!session || session.owner !== owner || Date.now() - session.at > TTL) {
    throw problem(410, "This took too long. Click Fetch bill again.");
  }
  return session;
}

/** A new picture for the same session. */
export const refreshFetch = async (owner, id) => ({ captcha: await newPicture(find(owner, id)) });

/** With the letters staff typed: { bill, pdf? }. A refusal carries the site's words and a new picture. */
export async function getFetched(owner, { session: id, captcha, ...values }) {
  const session = find(owner, id);
  const { site } = session;
  const input = site.input(values);
  const letters = String(captcha || "").trim();
  if (!/^\w+$/.test(letters) || letters.length > site.letters) throw problem(400, "Type the letters shown in the picture.");
  const out = await site.get(session, input, letters);
  if ("said" in out) {
    // each picture works once
    const next = await newPicture(session).catch(() => null);
    throw problem(422, out.said ? `${site.name} says: ${out.said}` : `${site.name} didn't give a bill. Check the details and try again.`, { captcha: next });
  }
  sessions.delete(String(id));
  return out;
}
