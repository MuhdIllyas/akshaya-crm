import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "react-toastify";
import { FiSearch, FiChevronRight, FiSliders, FiX } from "react-icons/fi";
import {
  getTrackingEntries, getTrackingEntryById, getTrackingActivity, updateTrackingStatus, getStaff, getCategories,
  updateTrackingEntry,
} from "/src/services/serviceService";
import TrackingDetailsCard from "@/components/tracking/TrackingDetailsCard";
import PortalStatusCard from "@/components/tracking/PortalStatusCard";
import PassportEmailSuggestion from "@/components/tracking/PassportEmailSuggestion";
import TrackingTabs from "@/components/tracking/TrackingTabs";
import { rowValues, APPLICATION_NUMBER } from "@/utils/trackingFields";
import { todayIST, addDays, monthStartIST } from "@/utils/dates";
import { LoadError, SectionTitle } from "@/components/phone/PhoneParts";
import { rupees, plural } from "@/utils/phoneDash";
import { currentStatus, stageStyle, daysSince } from "@/utils/statusLists";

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
];
const statusOf = (key) => STATUSES.find(([k]) => k === (key === "paid" ? "completed" : key)) || [key, key || "Pending", "bg-slate-200 text-slate-900"];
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

/* ---------- filters (kept in the address, so coming back from an application keeps them) ---------- */

// "Entered" = the day the service was entered (the server's start_date / end_date on se.created_at)
const WHEN = [
  ["", "Any time"],
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["week", "Last 7 days"],
  ["month", "This month"],
  ["pick", "Pick dates"],
];
const whenRange = (when, from, to) => {
  const today = todayIST();
  if (when === "today") return [today, today];
  if (when === "yesterday") return [addDays(today, -1), addDays(today, -1)];
  if (when === "week") return [addDays(today, -6), today];
  if (when === "month") return [monthStartIST(), today];
  if (when === "pick") return [from || "", to || ""];
  return ["", ""];
};
const shortDay = (ymd) => (ymd ? new Date(`${ymd}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : "");

const FilterSheet = ({ value, staff, services, onApply, onClose }) => {
  const [v, setV] = useState(value);
  const set = (k, x) => setV((p) => ({ ...p, [k]: x }));
  const me = localStorage.getItem("id");
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const badDates = v.when === "pick" && v.from && v.to && v.from > v.to;

  return (
    <div className="fixed inset-0 z-[60] flex items-end bg-slate-900/50" onClick={onClose}>
      <form role="dialog" aria-modal="true" aria-label="Filter applications" noValidate onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); if (!badDates) onApply(v); }}
        className="max-h-[92%] w-full overflow-y-auto rounded-t-3xl bg-white p-4 pb-6">
        <div className="mb-2 flex items-center gap-2">
          <h2 className="min-w-0 flex-1 text-lg font-semibold text-slate-900">Filter</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-800 hover:bg-slate-100">
            <FiX className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <label htmlFor="tf-staff" className="mb-1 block text-sm font-semibold text-slate-900">Staff (assigned to)</label>
        <select id="tf-staff" value={v.staff} onChange={(e) => set("staff", e.target.value)} className={field}>
          <option value="">Everyone</option>
          {me && <option value={me}>Me</option>}
          {staff.filter((x) => String(x.id) !== me).map((x) => <option key={x.id} value={String(x.id)}>{x.name}</option>)}
        </select>

        <fieldset className="mt-4">
          <legend className="mb-1 text-sm font-semibold text-slate-900">Entered</legend>
          <div className="flex flex-wrap gap-2">
            {WHEN.map(([k, text]) => (
              <label key={k} className="cursor-pointer">
                <input type="radio" name="tf-when" checked={v.when === k} onChange={() => set("when", k)} className="peer sr-only" />
                <span className={chip}>{text}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {v.when === "pick" && (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="tf-from" className="mb-1 block text-sm text-slate-800">From</label>
              <input id="tf-from" type="date" value={v.from} max={todayIST()} onChange={(e) => set("from", e.target.value)} className={field} />
            </div>
            <div>
              <label htmlFor="tf-to" className="mb-1 block text-sm text-slate-800">To</label>
              <input id="tf-to" type="date" value={v.to} max={todayIST()} onChange={(e) => set("to", e.target.value)} className={field} />
            </div>
            {badDates && <p role="alert" className="col-span-2 text-sm font-medium text-red-800">"From" must be on or before "To".</p>}
          </div>
        )}

        <label htmlFor="tf-service" className="mb-1 mt-4 block text-sm font-semibold text-slate-900">Service</label>
        <select id="tf-service" value={v.service} onChange={(e) => set("service", e.target.value)} className={field}>
          <option value="">All services</option>
          {services.map((x) => <option key={x.id} value={String(x.id)}>{x.name}</option>)}
        </select>

        <div className="mt-5 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setV({ staff: "", when: "", from: "", to: "", service: "" })}
            className="min-h-[48px] rounded-full border border-slate-400 text-sm font-semibold text-slate-900">
            Clear all
          </button>
          <button type="submit" disabled={badDates} className="min-h-[48px] rounded-full bg-navy-700 text-sm font-semibold text-white disabled:opacity-50">
            Show results
          </button>
        </div>
      </form>
    </div>
  );
};

const StatusPill = ({ status, label }) => {
  const [, text, tone] = statusOf(status);
  return <span className={`inline-block rounded-lg px-2 py-0.5 text-xs font-semibold ${tone}`}>{label || text}</span>;
};

export const PhoneTrackList = () => {
  const [params, setParams] = useSearchParams();
  const [typed, setTyped] = useState(params.get("q") || "");
  const [search, setSearch] = useState(cleanSearch(params.get("q") || ""));
  const status = params.get("status") || "all";
  const filters = {
    staff: params.get("staff") || "", when: params.get("when") || "",
    from: params.get("from") || "", to: params.get("to") || "", service: params.get("service") || "",
  };
  const [from, to] = whenRange(filters.when, filters.from, filters.to);
  const [sheet, setSheet] = useState(false);
  const [staff, setStaff] = useState([]);
  const [services, setServices] = useState([]);
  const [rows, setRows] = useState(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ask = useRef(0);

  // Change some filters in the address (replace: filtering is not a new page for Back)
  const change = useCallback((next) => {
    setParams((p) => {
      const q = new URLSearchParams(p);
      Object.entries(next).forEach(([k, x]) => (x && x !== "all" ? q.set(k, x) : q.delete(k)));
      return q;
    }, { replace: true });
  }, [setParams]);
  const setStatus = (x) => change({ status: x });

  const changeRef = useRef(change);
  changeRef.current = change;
  const lastTyped = useRef(typed.trim());
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(cleanSearch(typed));
      if (typed.trim() !== lastTyped.current) { lastTyped.current = typed.trim(); changeRef.current({ q: typed.trim() }); }
    }, 400);
    return () => clearTimeout(t);
  }, [typed]);

  // Names for the pickers (the server keeps both to the person's own centre)
  useEffect(() => {
    getStaff().then((r) => setStaff(listOf(r).filter((x) => x.name).sort((a, b) => String(a.name).localeCompare(String(b.name))))).catch(() => {});
    getCategories().then((r) => setServices(listOf(r).filter((x) => x.name))).catch(() => {});
  }, []);

  const load = useCallback((pageNo, add) => {
    const mine = ++ask.current;
    setBusy(true);
    setFailed(false);
    getTrackingEntries({
      page: pageNo, limit: PAGE,
      status: status === "all" ? undefined : status,
      search: search || undefined,
      staff: filters.staff || undefined,
      service: filters.service || undefined,
      start_date: from || undefined,
      end_date: to ? `${to} 23:59:59` : undefined, // the whole of the last day
    })
      .then((res) => {
        if (mine !== ask.current) return;
        const list = listOf(res);
        setRows((p) => (add ? [...(p || []), ...list] : list));
        setTotal(res?.pagination?.totalRecords ?? (add ? 0 : list.length));
        setPage(pageNo);
      })
      .catch(() => { if (mine === ask.current) { setFailed(true); setRows((p) => p || []); } })
      .finally(() => { if (mine === ask.current) setBusy(false); });
  }, [status, search, filters.staff, filters.service, from, to]);
  useEffect(() => { setRows(null); load(1, false); }, [load]);

  const more = rows && rows.length < total;

  // What is filtered, as chips with a remove button
  const staffName = (id) => (id === localStorage.getItem("id") ? "Me" : staff.find((x) => String(x.id) === id)?.name || "One staff member");
  const whenText = filters.when === "pick"
    ? (from && to ? (from === to ? shortDay(from) : `${shortDay(from)} – ${shortDay(to)}`) : from ? `From ${shortDay(from)}` : to ? `Until ${shortDay(to)}` : "")
    : WHEN.find(([k]) => k === filters.when)?.[1];
  const active = [
    filters.staff && { key: "staff", text: `Staff: ${staffName(filters.staff)}`, clear: { staff: "" } },
    filters.when && whenText && { key: "when", text: `Entered: ${whenText}`, clear: { when: "", from: "", to: "" } },
    filters.service && { key: "service", text: services.find((x) => String(x.id) === filters.service)?.name || "One service", clear: { service: "" } },
  ].filter(Boolean);
  const filtered = active.length > 0 || search || status !== "all";

  return (
    <div className={root}>
      <TrackingTabs active="applications" className="mb-3" />
      <label htmlFor="tr-search" className="sr-only">Search by name, phone or application number</label>
      <div className="mb-2 flex gap-2">
        <div className="relative min-w-0 flex-1">
          <FiSearch className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-600" aria-hidden="true" />
          <input id="tr-search" type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Name, phone or app no." className={`${field} pl-10`} />
        </div>
        <button type="button" onClick={() => setSheet(true)} aria-label={active.length ? `Filter, ${active.length} on` : "Filter"}
          className={`relative grid min-h-[48px] w-12 shrink-0 place-items-center rounded-xl border ${active.length ? "border-navy-700 bg-navy-700 text-white" : "border-slate-400 bg-white text-slate-900"}`}>
          <FiSliders className="h-5 w-5" aria-hidden="true" />
          {active.length > 0 && (
            <span className="absolute -right-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-white px-1 text-xs font-bold text-navy-800 ring-2 ring-navy-700" aria-hidden="true">{active.length}</span>
          )}
        </button>
      </div>
      {active.length > 0 && (
        <ul aria-label="Filters on" className="mb-2 flex flex-wrap gap-2">
          {active.map((a) => (
            <li key={a.key}>
              <button type="button" onClick={() => change(a.clear)} aria-label={`Remove filter ${a.text}`}
                className="flex min-h-[36px] items-center gap-1.5 rounded-full bg-navy-100 py-1 pl-3 pr-2 text-sm font-medium text-navy-900">
                {a.text} <FiX className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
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
        <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">{filtered ? "No applications match." : "No applications yet."}</p>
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
                    <span className="block break-words text-sm text-slate-700">{e.assigned_to_name ? `Assigned to ${e.assigned_to_name}` : "Not assigned"}</span>
                    <span className="mt-2 block"><StatusPill status={e.status} label={e.status_label} />{e.overdue && <span className="ml-1.5 inline-block rounded-lg bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-900">Overdue</span>}</span>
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
        Full page (board, export, more filters)
      </Link>
      {sheet && (
        <FilterSheet value={filters} staff={staff} services={services} onClose={() => setSheet(false)}
          onApply={(v) => { change(v.when === "pick" ? v : { ...v, from: "", to: "" }); setSheet(false); }} />
      )}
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
      const res = await updateTrackingStatus(id, null, { statusKey: pick });
      const e = res?.entry || {};
      toast.success(`Status changed to ${e.status_label || pick}`);
      setPick("");
      load();
    } catch (err) {
      toast.error(errText(err, "Couldn't change the status. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  // Tracking details (date of birth, file number…): `changed` holds only the edited fields
  const saveDetails = async (changed) => {
    const { [APPLICATION_NUMBER]: appNo, ...rest } = changed;
    const payload = {};
    if (Object.keys(rest).length) payload.trackingValues = rest;
    if (appNo !== undefined) payload.applicationNumber = appNo || null;
    await updateTrackingEntry(id, payload);
    toast.success("Details saved");
    load();
  };

  if (failed) return <div className={root}><LoadError text={failed} onRetry={load} /></div>;
  if (!entry) return <div className={root}><p className="px-1 text-sm text-slate-700">Loading…</p></div>;

  const total = n(entry.total_charges);
  const got = n(entry.total_received);
  const due = Math.max(0, total - got);
  const list = Array.isArray(entry.status_list) ? entry.status_list : [];
  const cur = currentStatus(list, entry.status_key, entry.status, entry.current_step);
  const history = Array.isArray(entry.status_history) ? entry.status_history : [];
  const since = daysSince(entry.status_changed_at);
  const pickedLabel = list.find((x) => x.key === pick)?.label;

  return (
    <div className={root}>
      <div className="rounded-3xl bg-navy-100 p-4 text-navy-950">
        <h2 className="break-words text-xl font-bold">{entry.customer_name || "Unknown"}</h2>
        <p className="break-words text-sm">{[entry.service_name, entry.subcategory_name].filter(Boolean).join(" · ") || "Service"}</p>
        <p className="mt-2">
          <StatusPill status={entry.status} label={entry.status_label} />
          {since && <span className={`ml-2 text-sm ${entry.overdue ? "font-semibold text-red-800" : ""}`}>{since === "today" ? "since today" : `for ${since}`}{entry.overdue ? " · overdue" : ""}</span>}
        </p>
      </div>

      <div className="mt-4 empty:hidden">
        <PassportEmailSuggestion trackingId={Number(id)} serviceName={entry.service_name} fileNumber={entry.tracking_values?.file_number} onLinked={load} variant="phone" />
      </div>

      <SectionTitle>Details</SectionTitle>
      <dl className="divide-y divide-slate-200 rounded-2xl bg-white px-4 shadow-sm">
        {!(entry.tracking_fields || []).some((f) => f.key === APPLICATION_NUMBER) && (
          <Fact label="Application no.">{entry.application_number || "Not entered"}</Fact>
        )}
        <Fact label="Tracking no.">TR-{entry.id}</Fact>
        <Fact label="Expected delivery">{day(entry.estimated_delivery) || "Not set"}</Fact>
        {entry.expiry_date && <Fact label={!entry.date_label || entry.date_label === "Expiry" ? "Expires" : entry.date_label}>{day(entry.expiry_date)}</Fact>}
        <Fact label="Handled by">{entry.assigned_to_name || "Nobody yet"}</Fact>
        {entry.phone && <Fact label="Customer's phone">{entry.phone}</Fact>}
        <Fact label="Entered">{day(entry.created_at) || "Unknown"}</Fact>
      </dl>

      {entry.tracking_fields?.length > 0 && (
        <div className="mt-4 rounded-2xl bg-white p-4 shadow-sm">
          <TrackingDetailsCard
            fields={entry.tracking_fields}
            values={rowValues(entry)}
            variant="phone"
            idPrefix={`pd-${entry.id}`}
            onSave={saveDetails}
          />
        </div>
      )}

      <div className="mt-4">
        <PortalStatusCard trackingId={id} statusKey={entry.status_key} details={`${entry.application_number || ''}|${entry.tracking_values?.date_of_birth || ''}|${entry.tracking_values?.file_number || ''}`} variant="phone" onChanged={load} />
      </div>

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
      {entry.tracking_fields?.length > 0 && (
        <div className="mb-3">
          <TrackingDetailsCard
            mode="missing"
            fields={entry.tracking_fields}
            values={rowValues(entry)}
            variant="phone"
            idPrefix={`pm-${entry.id}`}
            onSave={saveDetails}
          />
        </div>
      )}
      <div className="rounded-2xl bg-white p-4 shadow-sm">
        <fieldset>
          <legend className="sr-only">New status</legend>
          <div className="flex flex-wrap gap-2">
            {list.filter((x) => x.key !== cur?.key).map((x) => (
              <label key={x.key} className="cursor-pointer">
                <input type="radio" name="tr-new-status" checked={pick === x.key} onChange={() => setPick(x.key)} className="peer sr-only" />
                <span className={chip}><span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${stageStyle(x.stage).dot}`} aria-hidden="true" />{x.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <button type="button" onClick={change} disabled={!pick || saving}
          className="mt-3 min-h-[52px] w-full rounded-full bg-navy-700 text-sm font-semibold text-white disabled:opacity-60">
          {saving ? "Saving…" : pick ? `Change to ${pickedLabel || pick}` : "Choose a status above"}
        </button>
      </div>

      {history.length > 0 && (
        <>
          <SectionTitle>Status history</SectionTitle>
          <ol className="space-y-1 rounded-2xl bg-white p-4 shadow-sm">
            {history.slice().reverse().map((h) => (
              <li key={h.id} className="flex items-start gap-2 text-sm text-slate-900">
                <span className={`mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full ${stageStyle(h.stage).dot}`} aria-hidden="true" />
                <span className="min-w-0 break-words">
                  <span className="font-semibold">{h.to_label}</span>
                  <span className="block text-slate-700">{[dayTime(h.changed_at), h.changed_by_name || (h.source !== "staff" ? h.source : "")].filter(Boolean).join(" · ")}</span>
                  {h.note && <span className="block text-slate-800">{h.note}</span>}
                </span>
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
