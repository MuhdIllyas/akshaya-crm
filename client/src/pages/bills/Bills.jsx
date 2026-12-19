// Bills & Renewals: the bills saved from service entries, in the order the work is done. Look up a
// new bill, tell the customer, wait for them to come; an entry for the same bill closes it.
// For Customer Relations staff, and the centre's supervisors and admins.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiCopy, FiExternalLink, FiPhone, FiRefreshCw, FiSend } from "react-icons/fi";
import CustomerPhone from "@/components/contact/CustomerPhone";
import { billAction, billError, getBill, listBills, updateBillAccount } from "@/services/billsApi";
import { SITES, billNumber, billService, detailText, digits10, languageName, longDate, lowerFirst, monthsText, shortDate } from "@/utils/bills";
import { todayIST } from "@/utils/dates";
import FetchBill from "@/components/bills/FetchBill";
import SendReminder from "@/components/bills/SendReminder";

const VIEWS = [
  ["fetch", "To fetch", "A new bill should be out. Look it up and save the amount, or tell the customer without it. The oldest comes first."],
  ["ready", "Ready to remind", "The date is near and the customer has not been told. Contact them, then save how it went."],
  ["sent", "Reminded", "Waiting for the customer to come. An entry for the same bill closes it."],
  ["missing", "Details missing", "These can't be looked up until the missing detail is added. Ask the customer, or find it on an old bill."],
  ["later", "Later", "Nothing to do yet. These move to the other lists when their time comes."],
];
const ACTION = { fetch: "Enter amount", ready: "Tell customer", sent: "Open", missing: "Add details", later: "Open" };
const CONTACTS = [["called", "Called"], ["whatsapp", "WhatsApp sent"], ["in_person", "Told in person"], ["no_answer", "No answer"]];
const contactName = (how) => CONTACTS.find(([k]) => k === how)?.[1] || "Told";
const PAST = { elsewhere: "Paid somewhere else", skipped: "Not reminded", lapsed: "Not paid here" };

const card = "rounded-2xl border border-slate-200 bg-white";
const control =
  "min-h-[44px] rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30 sm:text-sm";
const button =
  "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60";
const primary =
  "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-navy-700 px-4 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60";
const labelCls = "mb-1 block text-sm font-medium text-slate-800";
const rupees = (n) => `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const useMedia = (query) => {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatches(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return matches;
};

/** The two lines at the right of a row: what matters first, then why. */
function headline(b) {
  const today = todayIST();
  if (b.view === "missing") {
    const gone = b.fields.filter((f) => !b.details?.[f.key]);
    return [gone.length === 1 ? `No ${lowerFirst(gone[0].label)}` : `${gone.length} details missing`, b.due_date ? `Due ${shortDate(b.due_date)}` : `Next bill ${shortDate(b.expected_on)}`];
  }
  const told = b.no_answer_on ? `, no answer ${shortDate(b.no_answer_on)}` : b.reminded_on ? `, told ${shortDate(b.reminded_on)}` : "";
  if (b.due.type === "after_bill") {
    if (!b.due_date && (b.amount || b.reminded_on)) return [b.amount ? rupees(b.amount) : "No amount", `New bill since ${shortDate(b.expected_on)}${told}`];
    if (!b.due_date) return [b.view === "fetch" ? "New bill expected" : `Expected ${shortDate(b.expected_on)}`, b.last_bill_date ? `Last bill ${shortDate(b.last_bill_date)}` : `Since ${shortDate(b.expected_on)}`];
    return [b.amount ? rupees(b.amount) : "No amount", `${b.due_date < today ? "Was due" : "Due"} ${shortDate(b.due_date)}${told}`];
  }
  const date = b.due_date || b.expected_on;
  const why = b.amount ? rupees(b.amount) : b.period_months && b.due.type === "period" ? `Paid for ${monthsText(b.period_months)}` : b.due.type === "yearly" ? "Every year" : "";
  return [`${date < today ? "Ended" : "Paid until"} ${shortDate(date)}`, why ? `${why}${told}` : told.replace(/^, ./, (m) => m.slice(2).toUpperCase())];
}

export default function Bills() {
  const navigate = useNavigate();
  const phone = useMedia("(max-width: 767px)");
  const wide = useMedia("(min-width: 1024px)"); // the open bill stands beside the list, else under its row
  const role = localStorage.getItem("role");
  const [view, setView] = useState("fetch");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [list, setList] = useState(null); // { items, counts, types, view }
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [current, setCurrent] = useState(null); // id of the open period shown at the side
  const [bill, setBill] = useState(null);
  const [notice, setNotice] = useState(null); // { text, undo: id }
  const request = useRef(0);
  const opened = useRef(false);

  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(t);
  }, [typed]);

  const load = useCallback(async (offset = 0) => {
    const mine = ++request.current;
    setLoading(true);
    try {
      const d = await listBills({ view, q, serviceId: serviceId || null, offset });
      if (mine !== request.current) return;
      setError("");
      setList((old) => (offset ? { ...d, items: [...old.items, ...d.items] } : d));
      // the first time, open the first list that has something in it
      if (!opened.current) {
        opened.current = true;
        const first = VIEWS.find(([k]) => d.counts[k] > 0)?.[0];
        if (first && !d.counts[view]) setView(first);
      }
    } catch (err) {
      if (mine === request.current) setError(billError(err));
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [view, q, serviceId]);
  useEffect(() => { load(); }, [load]);

  const items = list?.view === view ? list.items : [];
  // With room at the side the first bill of the list is open; otherwise nothing opens by itself
  const shown = items.some((b) => b.id === current) ? current : wide ? items[0]?.id ?? null : null;

  useEffect(() => {
    if (!shown) {
      setBill(null);
      return undefined;
    }
    let live = true;
    getBill(shown).then((d) => live && setBill(d)).catch(() => live && setBill(null));
    return () => { live = false; };
  }, [shown, list]);

  const done = (text, undo = null) => {
    setNotice({ text, undo });
    load();
  };
  const undo = async () => {
    const { undo: id } = notice;
    setNotice(null);
    try {
      await billAction(id, "undo");
      setCurrent(id);
    } catch (err) {
      setNotice({ text: billError(err) });
    }
    load();
  };
  const choose = (k) => {
    setView(k);
    setCurrent(null);
    setNotice(null);
  };
  // The entry form fills in the customer, the service and this bill
  const pay = (b) => {
    const state = { prefillBill: { accountId: b.account_id, serviceId: b.service_id, subcategoryId: b.subcategory_id, name: b.customer_name, phone: b.phone } };
    navigate(phone && role !== "admin" ? "/dashboard/staff/new-entry" : "/dashboard/staff/service_entry", { state });
  };

  const detail = bill && bill.id === shown
    ? <Detail key={bill.id} bill={bill} onDone={done} onPay={() => pay(bill)} onFailed={load} />
    : shown ? <p className="text-sm text-slate-600">Loading…</p> : null;
  const total = list?.counts?.[view] || 0;

  return (
    <div className="mx-auto max-w-[1400px] space-y-4 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="hidden text-2xl font-bold text-slate-900 md:block">Bills &amp; Renewals</h1>
        <div className="flex w-full flex-wrap gap-2 md:w-auto">
          <input type="search" aria-label="Search bills" placeholder="Name, phone or bill number" value={typed} onChange={(e) => setTyped(e.target.value)} className={`${control} min-w-0 basis-full md:w-72 md:basis-auto`} />
          {(list?.types?.length || 0) > 1 && (
            <select aria-label="Type of bill" value={serviceId} onChange={(e) => { setServiceId(e.target.value); setCurrent(null); }} className={`${control} min-w-0 flex-1 md:w-44 md:flex-none`}>
              <option value="">All bills</option>
              {list.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
          <button type="button" onClick={() => load()} aria-label="Refresh" className={`${button} px-3`}>
            <FiRefreshCw className={`h-4 w-4 ${loading ? "motion-safe:animate-spin" : ""}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap" role="group" aria-label="Lists">
        {VIEWS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={view === k}
            onClick={() => choose(k)}
            className={`flex min-h-[48px] items-center justify-between gap-3 rounded-xl border px-4 text-left text-sm font-medium md:min-h-[44px] ${view === k ? "border-navy-700 bg-navy-700 text-white" : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"}`}
          >
            {label}
            <span className="font-bold tabular-nums">{list ? list.counts[k] : "–"}</span>
          </button>
        ))}
      </div>

      {notice && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-navy-900 py-2 pl-4 pr-2 text-sm text-white">
          <span>{notice.text}</span>
          {notice.undo && <button type="button" onClick={undo} className="min-h-[44px] rounded-lg bg-white px-4 text-sm font-semibold text-navy-900">Undo</button>}
        </div>
      )}

      {error ? (
        <div role="alert" className={`${card} flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-slate-800`}>
          <span>{error}</span>
          <button type="button" onClick={() => load()} className={button}>Try again</button>
        </div>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_25rem]">
          <section aria-label="Bills in this list" className={`${card} overflow-hidden`}>
            <p className="px-4 py-3 text-sm text-slate-600">{VIEWS.find(([k]) => k === view)[2]}</p>
            {list?.view === view && !items.length && (
              <p className="border-t border-slate-100 px-4 py-8 text-sm text-slate-700">
                {q || serviceId ? "No bill in this list matches." : view === "later" ? "Bills appear here when an entry is saved for a KSEB bill, tax or welfare payment." : "Nothing left in this list."}
              </p>
            )}
            <ul>
              {items.map((b) => {
                const [big, small] = headline(b);
                const on = b.id === shown;
                return (
                  <li key={b.id} className={`border-t border-slate-100 ${on ? "bg-navy-50" : ""}`}>
                    <div className="flex items-center gap-4 px-4 py-2">
                      <button type="button" aria-expanded={wide ? undefined : on} aria-pressed={wide ? on : undefined} onClick={() => setCurrent(!wide && on ? null : b.id)} className="flex min-h-[56px] min-w-0 flex-1 items-center gap-4 text-left">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-semibold text-slate-900">{b.customer_name}</span>
                          <span className="block text-sm text-slate-600 [overflow-wrap:anywhere]">{[billService(b), b.label || billNumber(b.fields, b.details)].filter(Boolean).join(", ")}</span>
                        </span>
                        <span className="w-32 shrink-0 text-right sm:w-44 md:text-left lg:w-32 xl:w-44">
                          <span className="block text-[15px] font-semibold tabular-nums text-slate-900">{big}</span>
                          <span className="block text-sm text-slate-600">{small}</span>
                        </span>
                      </button>
                      <span aria-hidden="true" className="hidden shrink-0 md:block lg:hidden xl:block">
                        <button type="button" tabIndex={-1} onClick={() => setCurrent(b.id)} className={`${button} w-36`}>{ACTION[b.view]}</button>
                      </span>
                    </div>
                    {on && !wide && <div className="border-t border-slate-200 bg-white px-4 py-4">{detail}</div>}
                  </li>
                );
              })}
            </ul>
            {items.length < total && list?.view === view && (
              <div className="border-t border-slate-100 p-3">
                <button type="button" disabled={loading} onClick={() => load(items.length)} className={`${button} w-full`}>Show more ({total - items.length} left)</button>
              </div>
            )}
          </section>
          {wide && detail && <aside aria-label="Selected bill" className={`${card} p-5`}>{detail}</aside>}
        </div>
      )}
    </div>
  );
}

function Detail({ bill, onDone, onPay, onFailed }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(bill.view === "missing");
  const asSaved = { amount: bill.amount ?? "", dueDate: bill.due_date || "", billDate: bill.bill_date || "" };
  const [billForm, setBillForm] = useState(asSaved);
  const [changing, setChanging] = useState(false);
  const [found, setFound] = useState(null); // what KSEB showed, when it is not simply a new bill to pay
  const [copied, setCopied] = useState("");
  const [sending, setSending] = useState(false); // the WhatsApp reminder is open
  const isBill = bill.due.type === "after_bill";
  const name = bill.customer_name;
  const known = !!(bill.amount || (isBill && bill.due_date)); // the amount, or at least the last date to pay
  const needsAmount = isBill && !known;
  const date = bill.due_date || bill.expected_on;

  const run = async (fn, text, canUndo = true) => {
    setBusy(true);
    setError("");
    try {
      const out = await fn();
      onDone(typeof text === "function" ? text(out) : text, canUndo ? bill.id : null);
    } catch (err) {
      setError(billError(err));
      if (err.response?.status === 409) onFailed();
    } finally {
      setBusy(false);
    }
  };
  const act = (action, text, body) => run(() => billAction(bill.id, action, body), text);
  const saveAmount = (e) => {
    e.preventDefault();
    const parts = [Number(billForm.amount) > 0 && rupees(billForm.amount), isBill && billForm.dueDate && `due ${shortDate(billForm.dueDate)}`].filter(Boolean);
    act("bill", `${name}: ${parts.join(", ") || "amount removed"}. Saved.`, billForm).then(() => setChanging(false));
  };
  useEffect(() => {
    setBillForm(asSaved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bill.amount, bill.due_date, bill.bill_date]);

  const unsaved = () => {
    if (!billForm.amount || Number(billForm.amount) === Number(bill.amount)) return false;
    setError("The amount isn't saved yet. Save it first, or clear it.");
    return true;
  };
  const contact = (how) => {
    if (unsaved()) return undefined;
    return act("contact", `${name}: ${contactName(how)}. Saved.`, { how });
  };
  // A sent message can't be taken back, so there is no Undo
  const send = ({ lang, agreed }) => {
    if (unsaved()) return undefined;
    return run(async () => {
      await billAction(bill.id, "remind", { lang, agreed });
      setSending(false); // stays open when it fails, to try the other language
    }, `${name}: reminder sent on WhatsApp in ${languageName(lang)}.`, false);
  };
  const copy = async (k, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(k);
    } catch {
      setError("Couldn't copy. Select the text and copy it.");
    }
  };
  // Counted from the bill KSEB still shows, or looked for again in a few days
  const notOut = (billDate) => act("notout", (d) => `${name}: no new bill yet. It comes back to this list on ${longDate(d.expectedOn)}.`, { billDate });
  const lastPaid = bill.past.find((p) => p.state === "paid")?.date;
  const settledOn = [bill.last_bill_date, lastPaid].filter(Boolean).sort().at(-1) || null;
  const onFetched = (b) => {
    setFound(null);
    if (bill.site !== "kseb") {
      if (b.payable > 0) setBillForm((f) => ({ ...f, amount: String(b.payable) }));
      return;
    }
    const toPay = b.payable > 0 && !b.old;
    setBillForm(toPay ? { amount: String(b.payable), dueDate: b.dueDate, billDate: b.billDate } : asSaved);
    if (toPay) return;
    if (b.payable <= 0 && b.old && needsAmount) notOut(b.billDate);
    else setFound(b);
  };

  const facts = [
    ["Bill", bill.label ? `${billService(bill)} (${bill.label})` : billService(bill)],
    ...bill.fields.map((f) => [f.label, detailText(f, bill.details) || "Not saved", !!(bill.website && bill.details?.[f.key])]),
    ...(isBill
      ? known ? [["Amount", bill.amount ? rupees(bill.amount) : "Not known"], ["Due date", bill.due_date ? longDate(bill.due_date) : "Not known"]] : [["Next bill", `Expected ${longDate(bill.expected_on)}`]]
      : [["Paid until", longDate(date)], ...(bill.amount ? [["Amount", rupees(bill.amount)]] : [])]),
    ...(bill.due.type === "period" && bill.period_months ? [["Usual period", monthsText(bill.period_months)]] : []),
    ...(isBill && bill.last_bill_date ? [["Last bill date", longDate(bill.last_bill_date)]] : []),
    ["WhatsApp reminders", bill.remind_ok ? "Customer agreed" : "Not agreed"],
  ];

  // The amount is looked up in the list it belongs to; elsewhere a link opens the same form
  const lookingUp = isBill ? bill.view === "fetch" : bill.view === "ready" && !known;
  const due = isBill ? bill.expected_on <= todayIST() : true;
  const canTell = ["fetch", "ready", "sent"].includes(bill.view) || (bill.view === "missing" && due);
  const telling = canTell && !changing && (!editing || bill.view === "missing");
  const composing = telling && sending;

  const openSite = bill.website && (
    <a href={bill.website} target="_blank" rel="noreferrer" className={`${button} ${SITES[bill.site] ? "" : "w-full"}`}>
      <FiExternalLink className="h-4 w-4" aria-hidden="true" /> Open website
    </a>
  );
  const amountForm = (
    <form onSubmit={saveAmount} className="space-y-3">
      {SITES[bill.site]
        ? <FetchBill site={bill.site} fields={bill.fields} details={bill.details} settledOn={settledOn} onBill={onFetched}>{openSite}</FetchBill>
        : openSite}
      {found && found.old && needsAmount && (
        <button type="button" disabled={busy} onClick={() => notOut(found.billDate)} className={`${button} w-full`}>No new bill yet, look again later</button>
      )}
      {found && !found.old && (
        <button type="button" disabled={busy} onClick={() => act("elsewhere", `${name}: paid somewhere else`, { billDate: found.billDate })} className={`${primary} w-full`}>Paid somewhere else: close this bill</button>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div className={isBill ? "" : "col-span-2"}>
          <label htmlFor="b-amount" className={labelCls}>Amount (₹){!isBill && <span className="font-normal text-slate-600"> (optional)</span>}</label>
          <input id="b-amount" type="number" min="1" step="0.01" inputMode="decimal" value={billForm.amount} onChange={(e) => setBillForm((f) => ({ ...f, amount: e.target.value }))} className={`${control} w-full`} />
        </div>
        {isBill && (
          <>
            <div>
              <label htmlFor="b-due" className={labelCls}>Last date to pay</label>
              <input id="b-due" type="date" value={billForm.dueDate} onChange={(e) => setBillForm((f) => ({ ...f, dueDate: e.target.value }))} className={`${control} w-full`} />
            </div>
            <div className="col-span-2">
              <label htmlFor="b-date" className={labelCls}>Bill date <span className="font-normal text-slate-600">(gives the right day for the next bill)</span></label>
              <input id="b-date" type="date" max={todayIST()} value={billForm.billDate} onChange={(e) => setBillForm((f) => ({ ...f, billDate: e.target.value }))} className={`${control} w-full`} />
            </div>
          </>
        )}
      </div>
      <button type="submit" disabled={busy || (!known && !billForm.amount && !(isBill && billForm.dueDate))} className={`${isBill ? primary : button} w-full`}>{isBill ? "Save bill" : "Save amount"}</button>
    </form>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-900 [overflow-wrap:anywhere]">{name}</h2>
          <p className="text-sm tabular-nums text-slate-600">{bill.phone}</p>
        </div>
        <CustomerPhone phone={bill.phone} name={name} className={button}><FiPhone className="h-4 w-4" aria-hidden="true" /> Call</CustomerPhone>
      </div>

      <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-x-3 gap-y-2 text-sm">
        {facts.map(([k, v, copies]) => (
          <React.Fragment key={k}>
            <dt className="text-slate-600">{k}</dt>
            <dd className={`flex items-start justify-between gap-2 font-medium ${v === "Not saved" ? "text-amber-800" : "text-slate-900"}`}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{v}</span>
              {copies && (
                <button type="button" onClick={() => copy(k, v)} aria-label={`Copy ${lowerFirst(k)}`} title="Copy" className="-my-3 -mr-2 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-sm font-medium text-navy-700 hover:bg-slate-100">
                  {copied === k ? "Copied" : <FiCopy className="h-4 w-4" aria-hidden="true" />}
                </button>
              )}
            </dd>
          </React.Fragment>
        ))}
      </dl>

      {/* hidden, not removed: what was typed is kept */}
      <div hidden={composing}>
        {editing ? (
          <EditDetails bill={bill} busy={busy} onCancel={bill.view === "missing" ? null : () => setEditing(false)}
            onSave={(body) => run(() => updateBillAccount(bill.account_id, body), `${name}: details saved`, false).then(() => setEditing(false))} />
        ) : (lookingUp || changing) && amountForm}
      </div>
      {composing && (
        <SendReminder bill={bill} busy={busy} onSend={send} onCancel={() => { setError(""); setSending(false); }} />
      )}
      {telling && !sending && (
        <div role="group" aria-labelledby="b-contact">
          <h3 id="b-contact" className="mb-2 text-sm font-semibold text-slate-900">
            {bill.view === "sent" ? "Contacted again?" : isBill && !bill.amount ? "Or tell the customer without the amount" : "How did you contact the customer?"}
          </h3>
          {bill.reminder?.ready && (
            <button type="button" disabled={busy} onClick={() => { setError(""); setSending(!unsaved()); }} className={`${bill.view === "ready" ? primary : button} mb-2 w-full`}>
              <FiSend className="h-4 w-4" aria-hidden="true" /> Send a reminder on WhatsApp
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            {CONTACTS.map(([how, text]) => (
              <button key={how} type="button" disabled={busy} onClick={() => contact(how)} className={`${button} px-2`}>{text}</button>
            ))}
          </div>
        </div>
      )}
      {!editing && !changing && bill.view !== "fetch" && (
        <button type="button" onClick={onPay} className={`${bill.view === "sent" ? primary : button} w-full`}>Enter the payment</button>
      )}
      {error && <p role="alert" className="rounded-lg bg-red-100 px-3 py-2 text-sm text-red-900">{error}</p>}

      <div className="flex flex-wrap gap-x-5 border-t border-slate-200 pt-2 text-sm font-medium text-navy-700">
        {[
          !editing && ["Change details", () => setEditing(true)],
          (bill.view === "missing" ? editing : bill.view === "fetch" && !editing) && ["Enter the payment", onPay],
          !editing && !lookingUp && (known || bill.view === "sent" || !isBill) && [changing ? "Leave it as it is" : bill.amount ? "Change the amount" : "Add the amount", () => setChanging((c) => !c)],
          needsAmount && bill.view === "later" && !editing && [changing ? "Not yet" : "The bill is out already", () => setChanging((c) => !c)],
          bill.view !== "later" && ["Paid somewhere else", () => act("elsewhere", `${name}: paid somewhere else`)],
          bill.view === "fetch" && isBill && !editing && ["The bill isn't out yet", () => notOut()],
          ["ready", "fetch"].includes(bill.view) && ["Don't remind for this bill", () => act("skip", `${name}: no reminder for this bill`)],
          ["Stop following this bill", () => act("stop", `${name}: this bill is no longer followed`)],
        ].filter(Boolean).map(([text, fn]) => (
          <button key={text} type="button" disabled={busy} onClick={fn} className="min-h-[44px] text-left hover:underline disabled:opacity-60">{text}</button>
        ))}
      </div>

      {bill.contacts.length > 0 && (
        <div className="border-t border-slate-200 pt-3">
          <h3 className="mb-1 text-sm font-semibold text-slate-900">Contacted</h3>
          <ul>
            {bill.contacts.map((c) => (
              <li key={c.id} className="flex justify-between gap-3 py-1 text-sm text-slate-700">
                <span>{contactName(c.how)}{c.lang ? ` in ${languageName(c.lang)}` : ""}{c.by ? `, by ${c.by}` : ""}</span>
                <span className="shrink-0 tabular-nums">{shortDate(c.date)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {bill.past.length > 0 && (
        <div className="border-t border-slate-200 pt-3">
          <h3 className="mb-1 text-sm font-semibold text-slate-900">Before this</h3>
          <ul>
            {bill.past.map((p) => (
              <li key={p.id} className="flex justify-between gap-3 py-1 text-sm tabular-nums text-slate-700">
                <span>{longDate(p.date)}</span>
                <span>{p.state !== "paid" ? PAST[p.state] : Number(p.amount) > 0 ? rupees(p.amount) : "Paid"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function EditDetails({ bill, busy, onSave, onCancel }) {
  const [details, setDetails] = useState(bill.details || {});
  const [label, setLabel] = useState(bill.label || "");
  const [remindOk, setRemindOk] = useState(bill.remind_ok);
  const [error, setError] = useState("");
  const submit = (e) => {
    e.preventDefault();
    const bad = bill.fields.find((f) => f.type === "phone" && details[f.key]?.trim() && digits10(details[f.key]).length !== 10);
    if (bad) return setError(`${bad.label}: enter the 10-digit number`);
    setError("");
    // an emptied field is sent as empty, so it is cleared
    return onSave({ details: Object.fromEntries(bill.fields.map((f) => [f.key, details[f.key] || ""])), label, remindOk });
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      {bill.fields.map((f) => (
        <div key={f.key}>
          <label htmlFor={`bd-${f.key}`} className={labelCls}>{f.label}</label>
          <input id={`bd-${f.key}`} type={f.type === "phone" ? "tel" : f.type === "date" ? "date" : "text"} max={f.type === "date" ? todayIST() : undefined} autoComplete="off" maxLength={100} value={details[f.key] || ""} onChange={(e) => setDetails((d) => ({ ...d, [f.key]: e.target.value }))} className={`${control} w-full`} />
        </div>
      ))}
      <div>
        <label htmlFor="bd-label" className={labelCls}>Name for this bill <span className="font-normal text-slate-600">(optional)</span></label>
        <input id="bd-label" maxLength={40} placeholder="Home, shop…" value={label} onChange={(e) => setLabel(e.target.value)} className={`${control} w-full`} />
      </div>
      <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-slate-900">
        <input type="checkbox" checked={remindOk} onChange={(e) => setRemindOk(e.target.checked)} className="h-5 w-5 shrink-0 rounded border-slate-400 text-navy-700 focus:ring-navy-500" />
        Customer agrees to bill reminders on WhatsApp
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={`${primary} flex-1`}>Save details</button>
        {onCancel && <button type="button" onClick={onCancel} className={button}>Cancel</button>}
      </div>
    </form>
  );
}
