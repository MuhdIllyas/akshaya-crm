import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "react-toastify";
import { FiArrowLeft, FiChevronRight, FiExternalLink, FiSearch } from "react-icons/fi";
import { passportMail, mailError, mailDay, personLine, KINDS } from "@/utils/passportMailApi";
import EmailKinds from "@/components/tracking/EmailKinds";
import TrackingTabs from "@/components/tracking/TrackingTabs";

/* Passport emails Sahayi couldn't link by itself, one row per passport file. Choosing the
   customer links every email of that file. On a phone the list and the details take turns. */

const VIEWS = [["link", "To link"], ["linked", "Linked"], ["ignored", "Not our customer"], ["older", "Older than 60 days"]];
const STATE = { review: "To link", matched: "Linked", ignored: "Not our customer" };
const MATCHED_BY = { file_number: "by file number", name: "by name and visit date", staff: "by staff" };

const card = "rounded-xl border border-slate-200 bg-white shadow-sm";
const btn = "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-4 text-sm font-semibold disabled:opacity-60";
const ghost = `${btn} border border-slate-300 bg-white text-slate-800 hover:bg-slate-50`;
const main = `${btn} bg-navy-700 text-white hover:bg-navy-800`;

const Fact = ({ label, children }) => (children ? (
  <div className="min-w-0"><dt className="text-xs text-slate-600">{label}</dt><dd className="break-words text-sm font-semibold text-slate-900">{children}</dd></div>
) : null);

const emailText = (e) => [
  e.label,
  e.kind === "ack" && e.resubmit === true && "documents to resubmit",
  e.holdRemarks && `on hold: ${e.holdRemarks}`,
  e.nextAppointment && `next appointment ${mailDay(e.nextAppointment.slice(0, 10))}`,
].filter(Boolean).join(", ");

function Person({ id, onBack, onChanged }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let alive = true;
    setFailed("");
    passportMail.get(`/people/${id}`).then((r) => alive && setData(r.data))
      .catch((e) => alive && setFailed(mailError(e, "Couldn't load these emails.")));
    return () => { alive = false; };
  }, [id, round]);

  useEffect(() => {
    if (q.trim().length < 2) { setResults(null); return undefined; }
    let alive = true;
    const t = setTimeout(() => {
      passportMail.get(`/emails/${id}/search`, { params: { q: q.trim() } })
        .then((r) => alive && setResults(r.data.results || [])).catch(() => alive && setResults([]));
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [q, id]);

  const run = async (key, call, done) => {
    setBusy(key);
    try {
      const { data: r } = await call();
      done(r);
      onChanged();
    } catch (err) {
      toast.error(mailError(err, "That didn't work. Please try again."));
      if (err?.response?.status === 409) onChanged();
    } finally {
      setBusy(null);
    }
  };
  const restore = () => run("restore", () => passportMail.post(`/people/${id}/restore`), () => { toast.success("Back in the list to link"); setRound((n) => n + 1); });
  const notOurs = () => run("not", () => passportMail.post(`/people/${id}/not-ours`), () => toast.success(
    ({ closeToast }) => (
      <span>Removed from the list for your centre.{" "}
        <button type="button" className="font-bold underline" onClick={() => { closeToast?.(); restore(); }}>Undo</button>
      </span>
    ), { autoClose: 10000 }));
  const link = (c) => run(c.trackingId, () => passportMail.post(`/emails/${id}/match`, { trackingId: c.trackingId }),
    () => { toast.success(`Linked to ${c.name}`); setRound((n) => n + 1); });

  const back = onBack && (
    <button type="button" onClick={onBack} className="mb-3 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-navy-700">
      <FiArrowLeft className="h-4 w-4" aria-hidden="true" /> All passport emails
    </button>
  );
  if (failed) return <>{back}<p className="text-sm text-rose-700">{failed}</p></>;
  if (!data) return <>{back}<p className="text-sm text-slate-600">Loading…</p></>;

  const { person: p, candidates } = data;
  const n = p.emails.length;
  const row = (c, first) => (
    <li key={c.trackingId} className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <p className="break-words text-sm font-semibold text-slate-900">
          {c.name}{typeof c.score === "number" && <span className="ml-2 text-xs font-semibold text-slate-600">{Math.round(c.score * 100)}% name match</span>}
        </p>
        <p className="break-words text-xs text-slate-600">
          {[c.service, c.enteredOn && `entered ${mailDay(c.enteredOn)}`, c.status, c.file_number && `file ${c.file_number}`].filter(Boolean).join(" · ")}
        </p>
      </div>
      <button type="button" disabled={!!busy} onClick={() => link(c)} className={first ? main : ghost}>{busy === c.trackingId ? "Linking…" : "This customer"}</button>
    </li>
  );

  return (
    <>
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-lg font-bold text-slate-900">{p.name || "Name not in the email"}</h2>
          <p className="text-sm text-slate-600">{n} email{n === 1 ? "" : "s"} for this passport file</p>
        </div>
        {p.state === "review" && <button type="button" disabled={!!busy} onClick={notOurs} className={ghost}>Not our customer</button>}
        {p.state === "ignored" && <button type="button" disabled={!!busy} onClick={restore} className={ghost}>Put back in the list</button>}
        {p.state === "matched" && p.trackingId && (
          <Link to={`/dashboard/staff/track_service/${p.trackingId}`} className={main}>Open application <FiExternalLink className="h-4 w-4" aria-hidden="true" /></Link>
        )}
      </div>

      {p.state === "matched" && <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">Linked to {p.linkedTo || "an application that was deleted"} {MATCHED_BY[p.matchBy] || ""}{p.handledBy ? `: ${p.handledBy}` : ""}</p>}
      {p.state === "ignored" && <p className="mt-3 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-800">Marked as not our customer{p.handledBy ? ` by ${p.handledBy}` : ""}</p>}

      <dl className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Fact label="File number">{p.fileNumber}</Fact>
        <Fact label="Type">{p.serviceType}</Fact>
        <Fact label="PSK visit">{mailDay(p.visitDate, true)}</Fact>
        <Fact label="PSK">{p.psk}</Fact>
        <Fact label="Police station">{p.policeStation}</Fact>
      </dl>

      <ul className="mt-4 space-y-2">
        {p.emails.map((e) => (
          <li key={e.id} className="flex items-start gap-3 text-sm">
            <span className="w-14 shrink-0 text-slate-600">{mailDay(e.receivedAt)}</span>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${(KINDS[e.kind] || KINDS.other).tone}`}>{(KINDS[e.kind] || KINDS.other).short}</span>
            <span className="min-w-0 break-words text-slate-900">{emailText(e)}</span>
          </li>
        ))}
      </ul>

      {p.state === "review" && (
        <>
          <h3 className="mt-5 text-sm font-bold text-slate-900">Which customer is this?</h3>
          {candidates.length
            ? <ul className="divide-y divide-slate-200">{candidates.map((c, i) => row(c, i === 0))}</ul>
            : <p className="mt-1 text-sm text-slate-600">No open passport application has a name like this.</p>}
          <label htmlFor="pe-find" className="mt-4 block text-sm font-semibold text-slate-900">Find another passport application</label>
          <input id="pe-find" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, phone or ARN" autoComplete="off"
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-400 bg-white px-3 text-sm text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/40" />
          {results && (results.length
            ? <ul className="divide-y divide-slate-200">{results.map((c) => row(c))}</ul>
            : <p className="mt-2 text-sm text-slate-600">No passport application found.</p>)}
          <p className="mt-4 text-xs text-slate-600">
            Linking adds the file number, moves the status forward{n > 1 ? `, and links all ${n} emails together` : ""}. Later emails for this file link by themselves.
          </p>
        </>
      )}
    </>
  );
}

function Others({ onBack }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    passportMail.get("/other").then((r) => setRows(r.data.subjects)).catch(() => setRows([]));
  }, []);
  return (
    <>
      {onBack && (
        <button type="button" onClick={onBack} className="mb-3 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-navy-700">
          <FiArrowLeft className="h-4 w-4" aria-hidden="true" /> All passport emails
        </button>
      )}
      <h2 className="text-lg font-bold text-slate-900">Other emails</h2>
      <p className="text-sm text-slate-600">These have no name or file number, so there is nothing to link. Numbers in the subject are shown as #.</p>
      {rows === null ? <p className="mt-3 text-sm text-slate-600">Loading…</p> : (
        <ul className="mt-3 divide-y divide-slate-200">
          {rows.map((r) => (
            <li key={r.subject} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0"><p className="break-words text-sm font-semibold text-slate-900">{r.subject}</p><p className="text-xs text-slate-600">Last one {mailDay(r.latest, true)}</p></div>
              <span className="shrink-0 text-sm font-semibold text-slate-900">{r.count}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const useWide = () => {
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => {
    const m = window.matchMedia("(min-width: 1024px)");
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
};

export default function PassportEmailLinks() {
  const wide = useWide();
  const [view, setView] = useState("link");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState("");
  const [open, setOpen] = useState(null); // a person's id, or "other"
  const [toLink, setToLink] = useState();
  const ask = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 350);
    return () => clearTimeout(t);
  }, [typed]);

  const load = useCallback(() => {
    const mine = ++ask.current;
    setFailed("");
    passportMail.get("/people", { params: { view, q: q || undefined } })
      .then((r) => {
        if (mine !== ask.current) return;
        setData(r.data);
        if (view === "link" && !q) setToLink(r.data.people.length);
      })
      .catch((e) => { if (mine === ask.current) { setFailed(mailError(e, "Couldn't load the passport emails.")); setData({ people: [], other: 0 }); } });
  }, [view, q]);
  useEffect(() => { setData(null); setOpen(null); load(); }, [load]);

  const people = data?.people || [];
  // On a wide screen something is always open: the one clicked, else the first
  const shown = open ?? (wide ? people[0]?.id ?? null : null);
  // After linking or removing one, the next in the list comes up
  const changed = () => {
    if (view === "link" && !q) {
      const i = people.findIndex((p) => p.id === shown);
      setOpen(wide ? (people[i + 1] || people[i - 1])?.id ?? null : null);
    }
    load();
  };
  const detail = shown === "other"
    ? <Others onBack={wide ? null : () => setOpen(null)} />
    : shown ? <Person key={shown} id={shown} onBack={wide ? null : () => setOpen(null)} onChanged={changed} /> : null;

  const list = (
    <section className={`${card} overflow-hidden`}>
      {failed && <p className="p-4 text-sm text-rose-700">{failed}</p>}
      {data === null ? <p className="p-4 text-sm text-slate-600">Loading…</p> : !people.length && !failed ? (
        <p className="p-4 text-sm text-slate-600">{q ? "No passport email matches." : view === "link" ? "Nothing to link. Every passport email went to its application." : "None."}</p>
      ) : (
        <ul>
          {people.map((p) => (
            <li key={p.id} className="border-b border-slate-200">
              <button type="button" aria-current={shown === p.id ? "true" : undefined} onClick={() => setOpen(p.id)}
                className={`block w-full space-y-1.5 px-4 py-3 text-left ${shown === p.id ? "bg-navy-100" : "bg-white hover:bg-slate-50"}`}>
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 break-words text-sm font-bold text-slate-900">{p.name || p.fileNumber}</span>
                  <span className={`shrink-0 text-xs font-semibold ${p.state === "review" && p.likely ? "text-amber-800" : "text-slate-600"}`}>
                    {q && p.state !== "review" ? STATE[p.state] : p.state === "review" ? (p.likely ? `${p.likely} likely` : "None found") : ""}
                  </span>
                </span>
                <span className="block break-words text-xs text-slate-600">{p.state === "matched" && p.linkedTo ? `Linked to ${p.linkedTo}` : personLine(p)}</span>
                <EmailKinds emails={p.emails} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {data?.other > 0 && view === "link" && !q && (
        <button type="button" onClick={() => setOpen("other")} aria-current={shown === "other" ? "true" : undefined}
          className={`flex min-h-[44px] w-full items-center justify-between gap-2 px-4 py-3 text-left ${shown === "other" ? "bg-navy-100" : "bg-slate-50 hover:bg-slate-100"}`}>
          <span><span className="block text-sm font-semibold text-slate-900">Other emails ({data.other})</span><span className="block text-xs text-slate-600">No name or file number</span></span>
          <FiChevronRight className="h-4 w-4 text-slate-600" aria-hidden="true" />
        </button>
      )}
    </section>
  );

  return (
    <div className="min-h-full p-1 sm:p-6">
      <div className="space-y-4">
        <TrackingTabs active="emails" toLink={toLink} />
        {(wide || !shown) && (
          <>
            <div>
              <h1 className="hidden text-xl font-bold text-slate-900 md:block">Passport emails</h1>
              <p className="text-sm text-slate-600">Emails Sahayi couldn't link to a customer by itself.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-1 basis-64">
                <FiSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-600" aria-hidden="true" />
                <input type="search" aria-label="Search all passport emails by name or file number" value={typed} onChange={(e) => setTyped(e.target.value)}
                  placeholder="Search all by name or file number"
                  className="min-h-[44px] w-full rounded-lg border border-slate-400 bg-white pl-9 pr-3 text-sm text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/40" />
              </div>
              <select aria-label="Show" value={view} disabled={!!q} onChange={(e) => setView(e.target.value)}
                className="min-h-[44px] rounded-lg border border-slate-400 bg-white px-3 text-sm font-medium text-slate-900 disabled:opacity-60">
                {VIEWS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
              </select>
            </div>
          </>
        )}
        {wide ? (
          <div className="grid grid-cols-[minmax(300px,2fr)_3fr] items-start gap-4">
            {list}
            {detail && <section className={`${card} min-w-0 p-5`}>{detail}</section>}
          </div>
        ) : detail ? <section className={`${card} p-4`}>{detail}</section> : list}
      </div>
    </div>
  );
}
