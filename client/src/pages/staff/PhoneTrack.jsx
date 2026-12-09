import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "react-toastify";
import { FiSearch, FiChevronRight } from "react-icons/fi";
import { getTrackingEntries, getTrackingEntryById, getTrackingActivity, updateTrackingStatus } from "/src/services/serviceService";
import { LoadError, SectionTitle } from "@/components/phone/PhoneParts";
import { rupees, plural } from "@/utils/phoneDash";

/* Track service on a phone: a searchable list of applications and one application's
   screen (status, dates, money, history, change the status). It uses the same
   addresses as the computer page (pages/staff/TrackServicePage.jsx), so the server
   decides what each person may see and change. Editing the details, documents,
   messages to the customer, notes and exports stay on the full page.
   The customer's number is shown as text only: calls go from the centre phone. */

const BASE = "/dashboard/staff/track_service";
const PAGE = 20;
// what the server calls each status, and what the screen calls it (same as the computer page)
const STATUSES = [
  ["pending", "Pending", "bg-amber-100 text-amber-950"],
  ["in_progress", "In progress", "bg-sky-100 text-sky-950"],
  ["resubmit", "Resubmit", "bg-orange-100 text-orange-950"],
  ["rejected", "Delayed", "bg-red-100 text-red-900"],
  ["completed", "Completed", "bg-emerald-100 text-emerald-900"],
  ["paid", "Paid", "bg-emerald-100 text-emerald-900"],
];
const statusOf = (key) => STATUSES.find(([k]) => k === key) || [key, key || "Pending", "bg-slate-200 text-slate-900"];
const listOf = (res) => (Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : []);
const n = (v) => Number(v) || 0;
const day = (v) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
};
const dayTime = (v) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
};
// digits typed with spaces or dashes (a phone or application number) are sent without them
const cleanSearch = (t) => { const s = String(t || "").trim(); return /^[\d\s-]+$/.test(s) ? s.replace(/[\s-]+/g, "") : s; };
const errText = (err, fallback) => err?.response?.data?.error || err?.response?.data?.message || fallback;

const field = "min-h-[48px] w-full rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/40";
const chip = "flex min-h-[44px] items-center whitespace-nowrap rounded-full border border-slate-400 bg-white px-4 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2";
const root = "-m-3 min-h-full bg-navy-50 p-4 pb-6 sm:-m-5 md:m-0 md:max-w-2xl md:rounded-2xl";

const StatusPill = ({ status }) => {
  const [, text, tone] = statusOf(status);
  return <span className={`inline-block rounded-lg px-2 py-0.5 text-xs font-semibold ${tone}`}>{text}</span>;
};

export const PhoneTrackList = () => {
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [rows, setRows] = useState(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ask = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setSearch(cleanSearch(typed)), 400);
    return () => clearTimeout(t);
  }, [typed]);

  const load = useCallback((pageNo, add) => {
    const mine = ++ask.current;
    setBusy(true);
    setFailed(false);
    getTrackingEntries({ page: pageNo, limit: PAGE, status: status === "all" ? undefined : status, search: search || undefined })
      .then((res) => {
        if (mine !== ask.current) return;
        const list = listOf(res);
        setRows((p) => (add ? [...(p || []), ...list] : list));
        setTotal(res?.pagination?.totalRecords ?? (add ? 0 : list.length));
        setPage(pageNo);
      })
      .catch(() => { if (mine === ask.current) { setFailed(true); setRows((p) => p || []); } })
      .finally(() => { if (mine === ask.current) setBusy(false); });
  }, [status, search]);
  useEffect(() => { setRows(null); load(1, false); }, [load]);

  const more = rows && rows.length < total;

  return (
    <div className={root}>
      <label htmlFor="tr-search" className="sr-only">Search by name, phone or application number</label>
      <div className="relative mb-2">
        <FiSearch className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-600" aria-hidden="true" />
        <input id="tr-search" type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Name, phone or application number" className={`${field} pl-10`} />
      </div>
      <div role="radiogroup" aria-label="Status" className="mb-3 flex gap-2 overflow-x-auto pb-1">
        {[["all", "All"], ...STATUSES].map(([v, text]) => (
          <label key={v} className="relative shrink-0 cursor-pointer">
            <input type="radio" name="tr-status" checked={status === v} onChange={() => setStatus(v)} className="peer sr-only" />
            <span className={chip}>{text}</span>
          </label>
        ))}
      </div>

      {failed && <LoadError text="Couldn't load the applications." onRetry={() => load(1, false)} />}

      {rows === null ? <p className="px-1 text-sm text-slate-700">Loading…</p> : rows.length === 0 ? (
        <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">{search || status !== "all" ? "No applications match." : "No applications yet."}</p>
      ) : (
        <>
          <p className="mb-2 px-1 text-sm text-slate-700" aria-live="polite">
            {total > rows.length ? `Showing ${rows.length} of ${total}` : plural(rows.length, "application")}
          </p>
          <ul className="space-y-2">
            {rows.map((e) => (
              <li key={e.id}>
                <Link to={`${BASE}/${e.id}`} className="flex items-center gap-2 rounded-2xl bg-white p-4 shadow-sm">
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-base font-semibold text-slate-900">{e.customer_name || "Unknown"}</span>
                    <span className="block break-words text-sm text-slate-800">{[e.service_name, e.subcategory_name].filter(Boolean).join(" · ") || "Service"}</span>
                    <span className="mt-1 block break-words text-sm text-slate-700">
                      {[e.application_number ? `App no. ${e.application_number}` : `TR-${e.id}`, e.estimated_delivery ? `Due ${day(e.estimated_delivery)}` : ""].filter(Boolean).join(" · ")}
                    </span>
                    <span className="mt-2 block"><StatusPill status={e.status} /></span>
                  </span>
                  <FiChevronRight className="h-5 w-5 shrink-0 text-slate-600" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
          {more && (
            <button type="button" onClick={() => load(page + 1, true)} disabled={busy}
              className="mt-3 min-h-[48px] w-full rounded-full border border-slate-400 bg-white text-sm font-semibold text-slate-900 disabled:opacity-60">
              {busy ? "Loading…" : "Show more"}
            </button>
          )}
        </>
      )}

      <Link to={`${BASE}?full=1`} className="mt-5 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 bg-white px-4 text-center text-sm font-semibold text-navy-700">
        Full page (all filters, board, export)
      </Link>
    </div>
  );
};

const Fact = ({ label, children }) => (
  <div className="flex items-start justify-between gap-3 py-2">
    <dt className="shrink-0 text-sm text-slate-700">{label}</dt>
    <dd className="min-w-0 break-words text-right text-sm font-semibold text-slate-900">{children}</dd>
  </div>
);

export const PhoneTrackDetail = ({ id }) => {
  const [entry, setEntry] = useState(null);
  const [failed, setFailed] = useState("");
  const [activity, setActivity] = useState(null);
  const [pick, setPick] = useState("");
  const [saving, setSaving] = useState(false);

  const loadActivity = useCallback(() => {
    getTrackingActivity(id).then((r) => setActivity(Array.isArray(r?.activities) ? r.activities : [])).catch(() => setActivity([]));
  }, [id]);
  const load = useCallback(() => {
    setFailed("");
    getTrackingEntryById(id)
      .then((r) => { setEntry(r?.data && !r.id ? r.data : r); loadActivity(); })
      .catch((err) => setFailed(err?.response?.status === 404 ? "This application was not found." : err?.response?.status === 403 ? "You can't open this application." : "Couldn't load this application."));
  }, [id, loadActivity]);
  useEffect(() => { load(); }, [load]);

  const change = async () => {
    if (!pick || saving) return;
    setSaving(true);
    try {
      await updateTrackingStatus(id, pick);
      setEntry((p) => ({ ...p, status: pick }));
      toast.success(`Status changed to ${statusOf(pick)[1]}`);
      setPick("");
      loadActivity();
    } catch (err) {
      toast.error(errText(err, "Couldn't change the status. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  if (failed) return <div className={root}><LoadError text={failed} onRetry={load} /></div>;
  if (!entry) return <div className={root}><p className="px-1 text-sm text-slate-700">Loading…</p></div>;

  const total = n(entry.total_charges);
  const got = n(entry.total_received);
  const due = Math.max(0, total - got);
  const steps = Array.isArray(entry.steps) ? entry.steps : [];

  return (
    <div className={root}>
      <div className="rounded-3xl bg-navy-100 p-4 text-navy-950">
        <h2 className="break-words text-xl font-bold">{entry.customer_name || "Unknown"}</h2>
        <p className="break-words text-sm">{[entry.service_name, entry.subcategory_name].filter(Boolean).join(" · ") || "Service"}</p>
        <p className="mt-2"><StatusPill status={entry.status} /></p>
      </div>

      <SectionTitle>Details</SectionTitle>
      <dl className="divide-y divide-slate-200 rounded-2xl bg-white px-4 shadow-sm">
        <Fact label="Application no.">{entry.application_number || "Not entered"}</Fact>
        <Fact label="Tracking no.">TR-{entry.id}</Fact>
        {entry.current_step && <Fact label="Step">{entry.current_step}</Fact>}
        <Fact label="Expected delivery">{day(entry.estimated_delivery) || "Not set"}</Fact>
        {entry.expiry_date && <Fact label="Expires">{day(entry.expiry_date)}</Fact>}
        <Fact label="Handled by">{entry.assigned_to_name || "Nobody yet"}</Fact>
        {entry.phone && <Fact label="Customer's phone">{entry.phone}</Fact>}
        <Fact label="Entered">{day(entry.created_at) || "Unknown"}</Fact>
      </dl>

      {total > 0 && (
        <>
          <SectionTitle>Money</SectionTitle>
          <dl className="divide-y divide-slate-200 rounded-2xl bg-white px-4 shadow-sm">
            <Fact label="Total">{rupees(total)}</Fact>
            <Fact label="Received">{rupees(got)}</Fact>
            <Fact label="Still to collect">{due > 0 ? rupees(due) : "Nothing"}</Fact>
          </dl>
        </>
      )}

      <SectionTitle>Change the status</SectionTitle>
      <div className="rounded-2xl bg-white p-4 shadow-sm">
        <fieldset>
          <legend className="sr-only">New status</legend>
          <div className="flex flex-wrap gap-2">
            {STATUSES.filter(([k]) => k !== entry.status).map(([k, text]) => (
              <label key={k} className="cursor-pointer">
                <input type="radio" name="tr-new-status" checked={pick === k} onChange={() => setPick(k)} className="peer sr-only" />
                <span className={chip}>{text}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <button type="button" onClick={change} disabled={!pick || saving}
          className="mt-3 min-h-[52px] w-full rounded-full bg-navy-700 text-sm font-semibold text-white disabled:opacity-60">
          {saving ? "Saving…" : pick ? `Change to ${statusOf(pick)[1]}` : "Choose a status above"}
        </button>
      </div>

      {steps.length > 0 && (
        <>
          <SectionTitle>Steps</SectionTitle>
          <ol className="space-y-1 rounded-2xl bg-white p-4 shadow-sm">
            {steps.map((s, i) => (
              <li key={s.id ?? i} className="flex items-start gap-2 text-sm text-slate-900">
                <span className={`mt-0.5 shrink-0 rounded-lg px-2 py-0.5 text-xs font-semibold ${s.completed ? "bg-emerald-100 text-emerald-900" : "bg-slate-200 text-slate-900"}`}>{s.completed ? "Done" : "To do"}</span>
                <span className="min-w-0 break-words">{s.name}</span>
              </li>
            ))}
          </ol>
        </>
      )}

      <SectionTitle>History</SectionTitle>
      {activity === null ? <p className="px-1 text-sm text-slate-700">Loading…</p> : activity.length === 0 ? (
        <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">Nothing recorded yet.</p>
      ) : (
        <ul className="space-y-2">
          {activity.slice(0, 15).map((a, i) => (
            <li key={a.id ?? i} className="rounded-2xl bg-white p-4 shadow-sm">
              <p className="break-words text-sm font-semibold text-slate-900">{a.action || "Update"}</p>
              {a.description && <p className="break-words text-sm text-slate-800">{a.description}</p>}
              <p className="mt-1 text-sm text-slate-700">{[dayTime(a.created_at), a.performed_by_name].filter(Boolean).join(" · ")}</p>
            </li>
          ))}
        </ul>
      )}

      <Link to={`${BASE}/${id}?full=1`} className="mt-5 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 bg-white px-4 text-center text-sm font-semibold text-navy-700">
        Full page (edit details, documents, messages, notes)
      </Link>
    </div>
  );
};
