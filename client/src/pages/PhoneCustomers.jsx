import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { FiSearch, FiChevronRight } from "react-icons/fi";
import { getAllCustomers, getCustomerById } from "@/services/customerService";
import { getCustomerHistory } from "@/services/serviceService";
import { customersPath } from "@/utils/customersPath";
import { LoadError, SectionTitle } from "@/components/phone/PhoneParts";
import { plural } from "@/utils/phoneDash";

/* Customers on a phone: find a customer, then see who they are and their
   applications. Read-only. It reads the same addresses as the computer page
   (pages/CustomerProfileSystem.jsx). Adding a customer, documents, messages and
   centres stay on the full page. Aadhaar is shown masked, as on the computer page.
   The phone number is text only: calls go from the centre phone. */

const SHOW = 30;
const root = "-m-3 min-h-full bg-navy-50 p-4 pb-6 sm:-m-5 md:m-0 md:max-w-2xl md:rounded-2xl";
const field = "min-h-[48px] w-full rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/40";
const chip = "flex min-h-[44px] items-center whitespace-nowrap rounded-full border border-slate-400 bg-white px-4 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2";
const unwrap = (res) => (res && res.data !== undefined && res.status !== undefined ? res.data : res);
const listOf = (res) => { const d = unwrap(res); return Array.isArray(d) ? d : Array.isArray(d?.data) ? d.data : []; };
const day = (v) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
};
const phoneOf = (c) => c.phone || c.primary_phone || "";
const aadhaarOf = (c) => {
  const last4 = c.aadhaar_number ? String(c.aadhaar_number).replace(/\D/g, "").slice(-4) : c.aadhaar_last4;
  return last4 ? `XXXX-XXXX-${last4}` : "";
};
const STATUS_TEXT = { pending: "Pending", in_progress: "In progress", completed: "Completed", rejected: "Delayed", resubmit: "Resubmit", paid: "Paid" };
const STATUS_TONE = { pending: "bg-amber-100 text-amber-950", in_progress: "bg-sky-100 text-sky-950", resubmit: "bg-orange-100 text-orange-950", rejected: "bg-red-100 text-red-900", completed: "bg-emerald-100 text-emerald-900", paid: "bg-emerald-100 text-emerald-900" };

const Verified = ({ yes }) => (
  <span className={`inline-block rounded-lg px-2 py-0.5 text-xs font-semibold ${yes ? "bg-emerald-100 text-emerald-900" : "bg-amber-100 text-amber-950"}`}>{yes ? "Verified" : "Not verified"}</span>
);

export const PhoneCustomerList = () => {
  const [all, setAll] = useState(null);
  const [failed, setFailed] = useState(false);
  const [term, setTerm] = useState("");
  const [which, setWhich] = useState("all");
  const [shown, setShown] = useState(SHOW);

  const load = useCallback(() => {
    setFailed(false);
    getAllCustomers().then((r) => setAll(listOf(r))).catch(() => { setFailed(true); setAll((p) => p || []); });
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setShown(SHOW); }, [term, which]);

  const rows = useMemo(() => {
    const t = term.trim().toLowerCase();
    const digits = /^[\d\s-]+$/.test(t) ? t.replace(/[\s-]+/g, "") : "";
    return (all || []).filter((c) => {
      if (which === "verified" && c.is_verified !== true) return false;
      if (which === "pending" && c.is_verified === true) return false;
      if (!t) return true;
      if (digits) return phoneOf(c).replace(/\D/g, "").includes(digits) || String(c.aadhaar_last4 || "").includes(digits);
      return String(c.name || "").toLowerCase().includes(t) || String(c.email || "").toLowerCase().includes(t);
    });
  }, [all, term, which]);

  return (
    <div className={root}>
      <label htmlFor="cu-search" className="sr-only">Search by name, phone or the last 4 digits of Aadhaar</label>
      <div className="relative mb-2">
        <FiSearch className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-600" aria-hidden="true" />
        <input id="cu-search" type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Name, phone or last 4 of Aadhaar" className={`${field} pl-10`} />
      </div>
      <div role="radiogroup" aria-label="Which customers" className="mb-3 flex gap-2 overflow-x-auto pb-1">
        {[["all", "All"], ["verified", "Verified"], ["pending", "Not verified"]].map(([v, text]) => (
          <label key={v} className="relative shrink-0 cursor-pointer">
            <input type="radio" name="cu-which" checked={which === v} onChange={() => setWhich(v)} className="peer sr-only" />
            <span className={chip}>{text}</span>
          </label>
        ))}
      </div>

      {failed && <LoadError text="Couldn't load the customers." onRetry={load} />}

      {all === null ? <p className="px-1 text-sm text-slate-700">Loading…</p> : rows.length === 0 ? (
        <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">{term || which !== "all" ? "No customers match." : "No customers yet."}</p>
      ) : (
        <>
          <p className="mb-2 px-1 text-sm text-slate-700" aria-live="polite">
            {rows.length > shown ? `Showing ${shown} of ${rows.length}` : plural(rows.length, "customer")}
          </p>
          <ul className="space-y-2">
            {rows.slice(0, shown).map((c) => (
              <li key={c.id}>
                <Link to={customersPath(c.id)} className="flex items-center gap-2 rounded-2xl bg-white p-4 shadow-sm">
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-base font-semibold text-slate-900">{c.name || "No name"}</span>
                    <span className="block break-words text-sm text-slate-800">{[phoneOf(c), c.district].filter(Boolean).join(" · ") || "No phone"}</span>
                    <span className="mt-2 block"><Verified yes={c.is_verified === true} /></span>
                  </span>
                  <FiChevronRight className="h-5 w-5 shrink-0 text-slate-600" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
          {rows.length > shown && (
            <button type="button" onClick={() => setShown((s) => s + SHOW)} className="mt-3 min-h-[48px] w-full rounded-full border border-slate-400 bg-white text-sm font-semibold text-slate-900">Show more</button>
          )}
        </>
      )}

      <Link to={`${customersPath()}?full=1`} className="mt-5 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 bg-white px-4 text-center text-sm font-semibold text-navy-700">
        Full page (add a customer)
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

export const PhoneCustomer = ({ id }) => {
  const [c, setC] = useState(null);
  const [failed, setFailed] = useState("");
  const [apps, setApps] = useState(null);
  const [unlinked, setUnlinked] = useState(0);

  const load = useCallback(() => {
    setFailed("");
    getCustomerById(id)
      .then((r) => {
        const data = unwrap(r);
        setC(data);
        getCustomerHistory({ customer_id: data.id })
          .then((h) => {
            const done = (Array.isArray(h?.processed) ? h.processed : []).map((a) => ({ ...a, key: `p-${a.id}`, open: true }));
            const waiting = (Array.isArray(h?.pending) ? h.pending : []).map((a) => ({ ...a, key: `w-${a.id}`, open: false, status: "pending" }));
            setApps([...done, ...waiting].sort((a, b) => new Date(b.submission_date || 0) - new Date(a.submission_date || 0)));
            setUnlinked(Number(h?.unlinked_same_phone) || 0);
          })
          .catch(() => setApps([]));
      })
      .catch((err) => setFailed(err?.response?.status === 404 ? "This customer was not found." : "Couldn't load this customer."));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  if (failed) return <div className={root}><LoadError text={failed} onRetry={load} /></div>;
  if (!c) return <div className={root}><p className="px-1 text-sm text-slate-700">Loading…</p></div>;

  const address = [c.address, c.district, c.state, c.pincode].filter(Boolean).join(", ");

  return (
    <div className={root}>
      <div className="rounded-3xl bg-navy-100 p-4 text-navy-950">
        <h2 className="break-words text-xl font-bold">{c.name || "No name"}</h2>
        <p className="break-words text-sm">{phoneOf(c) || "No phone"}</p>
        <p className="mt-2"><Verified yes={c.is_verified === true} /></p>
      </div>

      <SectionTitle>Details</SectionTitle>
      <dl className="divide-y divide-slate-200 rounded-2xl bg-white px-4 shadow-sm">
        <Fact label="Aadhaar">{aadhaarOf(c) || "Not uploaded"}</Fact>
        {c.ration_card_number && <Fact label="Ration card">{c.ration_card_number}</Fact>}
        {c.email && <Fact label="Email">{c.email}</Fact>}
        {c.date_of_birth && <Fact label="Born">{day(c.date_of_birth)}</Fact>}
        {c.gender && <Fact label="Gender">{c.gender}</Fact>}
        {address && <Fact label="Address">{address}</Fact>}
        <Fact label="Customer since">{day(c.created_at) || "Unknown"}</Fact>
      </dl>

      <SectionTitle>Applications</SectionTitle>
      {apps === null ? <p className="px-1 text-sm text-slate-700">Loading…</p> : apps.length === 0 ? (
        <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">No applications yet.</p>
      ) : (
        <ul className="space-y-2">
          {apps.map((a) => {
            const body = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-base font-semibold text-slate-900">{a.service_name || "Service"}</span>
                  <span className="block break-words text-sm text-slate-800">
                    {[a.subcategory_name, a.application_number ? `App no. ${a.application_number}` : "", day(a.submission_date)].filter(Boolean).join(" · ")}
                  </span>
                  <span className="mt-2 block">
                    <span className={`inline-block rounded-lg px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[a.status] || "bg-slate-200 text-slate-900"}`}>
                      {a.open ? STATUS_TEXT[a.status] || a.status || "Pending" : "Online booking, not taken up yet"}
                    </span>
                  </span>
                </span>
                {a.open && <FiChevronRight className="h-5 w-5 shrink-0 text-slate-600" aria-hidden="true" />}
              </>
            );
            return (
              <li key={a.key}>
                {a.open
                  ? <Link to={`/dashboard/staff/track_service/${a.id}`} className="flex items-center gap-2 rounded-2xl bg-white p-4 shadow-sm">{body}</Link>
                  : <div className="flex items-center gap-2 rounded-2xl bg-white p-4 shadow-sm">{body}</div>}
              </li>
            );
          })}
        </ul>
      )}
      {unlinked > 0 && (
        <p className="mt-2 rounded-2xl bg-amber-100 p-4 text-sm text-amber-950">
          {plural(unlinked, "other application")} on this phone number {unlinked === 1 ? "is" : "are"} not linked to this customer. Family members often share a phone.
        </p>
      )}

      <Link to={`${customersPath(id)}?full=1`} className="mt-5 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 bg-white px-4 text-center text-sm font-semibold text-navy-700">
        Full page (documents, messages, centres)
      </Link>
    </div>
  );
};
