import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { toast } from "react-toastify";
import {
  FiAlertTriangle, FiArrowLeft, FiCheck, FiExternalLink, FiLoader, FiMail, FiPlus,
  FiRefreshCw, FiSearch, FiTrash2, FiX,
} from "react-icons/fi";

// Passport emails: the Gmail accounts Sahayi reads passport emails from, and the emails it
// couldn't match to an application by itself. Emails are only read, never changed.

const api = axios.create({ baseURL: `${import.meta.env.VITE_API_URL}/api/passport-mail` });
api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token")?.trim();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
const errText = (e, fallback) => e?.response?.data?.error || fallback;

const btnBase = "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition disabled:opacity-50";
const btnPrimary = `${btnBase} bg-navy-700 text-white shadow-sm hover:bg-navy-800`;
const btnGhost = `${btnBase} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;
const card = "rounded-xl border border-slate-200 bg-white shadow-sm";

const day = (v) =>
  v ? new Date(String(v).length === 10 ? `${v}T00:00:00` : v).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
const when = (v) =>
  v ? new Date(v).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "never";

const KIND_TONE = {
  ack: "bg-sky-50 text-sky-700 border-sky-200",
  police: "bg-violet-50 text-violet-700 border-violet-200",
  dispatch: "bg-emerald-50 text-emerald-700 border-emerald-200",
  printed: "bg-teal-50 text-teal-700 border-teal-200",
  granted: "bg-teal-50 text-teal-700 border-teal-200",
  other: "bg-slate-100 text-slate-700 border-slate-200",
};
const MATCHED_BY = { file_number: "by file number", name: "by name and visit date", staff: "by staff" };

function Accounts({ onChecked }) {
  const [accounts, setAccounts] = useState(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ email: "", appPassword: "" });
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);

  const load = useCallback(() => {
    api.get("/accounts").then((r) => setAccounts(r.data.accounts || [])).catch((e) => {
      setAccounts([]);
      toast.error(errText(e, "Could not load the Gmail accounts"));
    });
  }, []);
  useEffect(load, [load]);

  const add = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post("/accounts", form);
      toast.success("Gmail connected. Reading passport emails now.");
      setForm({ email: "", appPassword: "" });
      setAdding(false);
      load();
      setTimeout(() => { load(); onChecked(); }, 8000);
    } catch (err) {
      toast.error(errText(err, "Could not connect the Gmail"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (a) => {
    if (!window.confirm(`Stop reading ${a.email}? Its app password is deleted from Sahayi. Emails already read stay.`)) return;
    try {
      await api.delete(`/accounts/${a.id}`);
      toast.success("Gmail removed");
      load();
    } catch (err) {
      toast.error(errText(err, "Could not remove the Gmail"));
    }
  };

  const checkNow = async () => {
    setChecking(true);
    try {
      const { data } = await api.post("/check");
      if (data.errors?.length) toast.error(data.errors.map((x) => `${x.email}: ${x.error}`).join("\n"));
      else if (!data.newEmails) toast.info("No new passport emails");
      else toast.success(`${data.newEmails} new: ${data.matched} matched, ${data.review} to match`);
      load();
      onChecked();
    } catch (err) {
      toast.error(errText(err, "Could not check the emails"));
    } finally {
      setChecking(false);
    }
  };

  return (
    <section className={`${card} p-4 sm:p-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Gmail accounts</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Checked every 15 minutes (7 am – 10 pm) for emails from passport.admin@passportindia.gov.in only.
          </p>
        </div>
        <div className="flex gap-2">
          {accounts?.length > 0 && (
            <button type="button" className={btnGhost} onClick={checkNow} disabled={checking}>
              {checking ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiRefreshCw className="h-4 w-4" />} Check now
            </button>
          )}
          {!adding && (
            <button type="button" className={btnPrimary} onClick={() => setAdding(true)}>
              <FiPlus className="h-4 w-4" /> Connect a Gmail
            </button>
          )}
        </div>
      </div>

      {accounts === null ? (
        <p className="mt-4 flex items-center gap-2 text-sm text-slate-500"><FiLoader className="animate-spin" /> Loading…</p>
      ) : accounts.length === 0 && !adding ? (
        <p className="mt-4 text-sm text-slate-500">No Gmail connected yet.</p>
      ) : (
        <ul className="mt-4 divide-y divide-slate-100">
          {accounts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium text-slate-900">
                  <FiMail className="h-4 w-4 text-slate-400" /> {a.email}
                  {a.centre_name && <span className="text-xs font-normal text-slate-500">· {a.centre_name}</span>}
                </p>
                {a.last_error ? (
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-rose-600"><FiAlertTriangle className="h-3.5 w-3.5" /> {a.last_error}</p>
                ) : (
                  <p className="mt-1 text-xs text-slate-500">
                    Last checked {when(a.last_ok_at)} · {a.emails_read} passport email{a.emails_read === 1 ? "" : "s"} read
                  </p>
                )}
              </div>
              <button type="button" className={`${btnGhost} text-rose-600`} onClick={() => remove(a)}>
                <FiTrash2 className="h-4 w-4" /> Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {adding && (
        <form onSubmit={add} className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4" autoComplete="off">
          <ol className="mb-4 list-decimal space-y-1 pl-5 text-xs text-slate-600">
            <li>In that Gmail's Google account, turn on <b>2-Step Verification</b>.</li>
            <li>
              Open{" "}
              <a className="text-navy-700 underline" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">
                myaccount.google.com/apppasswords
              </a>{" "}
              and create an app password named “Sahayi”.
            </li>
            <li>Paste the 16 letters below. It is stored encrypted and never shown again. Not the Gmail password.</li>
          </ol>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium text-slate-700">
              Gmail address
              <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="centre@gmail.com"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-navy-500 focus:ring-2 focus:ring-navy-500/30" />
            </label>
            <label className="text-xs font-medium text-slate-700">
              App password
              <input type="password" required autoComplete="new-password" value={form.appPassword}
                onChange={(e) => setForm({ ...form, appPassword: e.target.value })} placeholder="xxxx xxxx xxxx xxxx"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-navy-500 focus:ring-2 focus:ring-navy-500/30" />
            </label>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            The app password opens the whole mailbox; Sahayi only ever looks at passport emails. A separate Gmail just for
            passport applications is safest. Revoking the app password in Google stops access at once.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className={btnGhost} onClick={() => setAdding(false)}>Cancel</button>
            <button type="submit" className={btnPrimary} disabled={busy}>
              {busy ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiCheck className="h-4 w-4" />} Check and connect
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function Facts({ e }) {
  const facts = [
    e.file_number && ["File no.", e.file_number],
    e.service_type && ["Type", e.service_type],
    e.psk && ["PSK", e.psk],
    e.visit_date && ["Visited", day(e.visit_date)],
    e.police_station && ["Police station", e.police_station],
    e.passport_number && ["Passport no.", e.passport_number],
    e.speed_post_number && ["Speed Post", e.speed_post_number],
    e.resubmit && ["Documents", "to resubmit"],
    e.next_appointment && ["Next appointment", when(e.next_appointment.replace(" ", "T"))],
  ].filter(Boolean);
  return (
    <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {facts.map(([k, v]) => (
        <div key={k} className="flex gap-1"><dt className="text-slate-500">{k}</dt><dd className="font-medium text-slate-800">{v}</dd></div>
      ))}
      {e.hold_remarks && (
        <div className="flex basis-full gap-1"><dt className="text-slate-500">On hold</dt><dd className="font-medium text-amber-800">{e.hold_remarks}</dd></div>
      )}
    </dl>
  );
}

function ReviewCard({ e, onDone }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    if (q.trim().length < 2) { setResults(null); return undefined; }
    const t = setTimeout(() => {
      api.get(`/emails/${e.id}/search`, { params: { q } }).then((r) => setResults(r.data.results || [])).catch(() => setResults([]));
    }, 300);
    return () => clearTimeout(t);
  }, [q, e.id]);

  const match = async (c) => {
    setBusy(c.trackingId);
    try {
      const { data } = await api.post(`/emails/${e.id}/match`, { trackingId: c.trackingId });
      toast.success(
        (data.changed ? `Matched to ${c.name}: status now ${data.changed.to}` : `Matched to ${c.name}`) +
        (data.reminders ? `. ${data.reminders} reminder${data.reminders === 1 ? "" : "s"} added for the next appointment` : "")
      );
      onDone();
    } catch (err) {
      toast.error(errText(err, "Could not match"));
    } finally {
      setBusy(null);
    }
  };
  const ignore = async () => {
    setBusy("ignore");
    try {
      await api.post(`/emails/${e.id}/ignore`);
      onDone();
    } catch (err) {
      toast.error(errText(err, "Could not ignore"));
    } finally {
      setBusy(null);
    }
  };

  const Row = ({ c }) => (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <div className="min-w-0 text-sm">
        <span className="font-medium text-slate-900">{c.name}</span>
        <span className="ml-2 text-xs text-slate-500">
          {[c.service, c.enteredOn && `entered ${day(c.enteredOn)}`, c.status, c.file_number && `file ${c.file_number}`].filter(Boolean).join(" · ")}
        </span>
        {typeof c.score === "number" && c.score < 1 && (
          <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">{Math.round(c.score * 100)}% name match</span>
        )}
      </div>
      <button type="button" className={`${btnGhost} py-1.5 text-xs`} disabled={!!busy} onClick={() => match(c)}>
        {busy === c.trackingId ? <FiLoader className="h-3.5 w-3.5 animate-spin" /> : <FiCheck className="h-3.5 w-3.5" />} This one
      </button>
    </li>
  );

  return (
    <li className={`${card} p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-semibold ${KIND_TONE[e.kind] || KIND_TONE.other}`}>{e.kind_label}</span>
          <p className="mt-1.5 text-sm font-semibold text-slate-900">{e.applicant_name || "Name not in the email"}</p>
          <p className="text-xs text-slate-500">Received {when(e.received_at)} · {e.account_email}</p>
        </div>
        <button type="button" className={`${btnGhost} py-1.5 text-xs`} disabled={!!busy} onClick={ignore}>
          <FiX className="h-3.5 w-3.5" /> Ignore
        </button>
      </div>
      <Facts e={e} />
      {e.note && <p className="mt-2 rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">{e.note}</p>}

      {e.candidates?.length > 0 && (
        <>
          <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Likely applications</p>
          <ul className="divide-y divide-slate-100">{e.candidates.map((c) => <Row key={c.trackingId} c={c} />)}</ul>
        </>
      )}
      <div className="relative mt-3">
        <FiSearch className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="Find another passport application by name, phone or number"
          className="w-full rounded-lg border border-slate-300 py-2 pl-8 pr-3 text-xs focus:border-navy-500 focus:ring-2 focus:ring-navy-500/30" />
      </div>
      {results && (
        results.length ? <ul className="divide-y divide-slate-100">{results.map((c) => <Row key={c.trackingId} c={c} />)}</ul>
          : <p className="mt-2 text-xs text-slate-500">No passport application found.</p>
      )}
    </li>
  );
}

export default function PassportEmails() {
  const role = localStorage.getItem("role");
  const isAdmin = role === "admin" || role === "superadmin";
  const [tab, setTab] = useState("review");
  const [data, setData] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let alive = true;
    setData(null);
    api.get("/emails", { params: { state: tab } })
      .then((r) => alive && setData(r.data))
      .catch((e) => alive && setData({ emails: [], counts: {}, error: errText(e, "Could not load the passport emails") }));
    return () => { alive = false; };
  }, [tab, reloadKey]);

  const counts = data?.counts || {};
  const tabs = [["review", "To match"], ["matched", "Matched"], ["ignored", "Ignored"]];

  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-6">
      <div className="mx-auto w-full max-w-4xl space-y-5">
        <div>
          {isAdmin && (
            <Link to={role === "superadmin" ? "/dashboard/superadmin/servicemanagement" : "/dashboard/admin/services"}
              className="mb-2 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
              <FiArrowLeft className="h-3.5 w-3.5" /> Service Management
            </Link>
          )}
          <h1 className="text-xl font-semibold text-slate-900">Passport emails</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Sahayi reads passport emails and fills in the file number and status of the application. Emails are only read:
            never deleted, moved or marked as read, and not kept in Sahayi.
          </p>
        </div>

        {isAdmin && <Accounts onChecked={reload} />}

        <section>
          <div className="mb-3 flex gap-1 rounded-lg bg-slate-200/60 p-1">
            {tabs.map(([id, label]) => (
              <button key={id} type="button" onClick={() => setTab(id)}
                className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium ${tab === id ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>
                {label}{counts[id] ? ` (${counts[id]})` : ""}
              </button>
            ))}
          </div>

          {!data ? (
            <p className="flex items-center gap-2 text-sm text-slate-500"><FiLoader className="animate-spin" /> Loading…</p>
          ) : data.error ? (
            <p className="text-sm text-rose-600">{data.error}</p>
          ) : !data.emails.length ? (
            <p className={`${card} p-6 text-center text-sm text-slate-500`}>
              {tab === "review" ? "Nothing to match. Every passport email read so far went to its application." : "None yet."}
            </p>
          ) : tab === "review" ? (
            <ul className="space-y-3">{data.emails.map((e) => <ReviewCard key={e.id} e={e} onDone={reload} />)}</ul>
          ) : (
            <ul className={`${card} divide-y divide-slate-100`}>
              {data.emails.map((e) => (
                <li key={e.id} className="p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-semibold ${KIND_TONE[e.kind] || KIND_TONE.other}`}>{e.kind_label}</span>
                      <p className="mt-1.5 text-sm font-semibold text-slate-900">{e.matched_name || e.applicant_name || "—"}</p>
                      <p className="text-xs text-slate-500">
                        Received {when(e.received_at)}
                        {e.match_state === "matched" && ` · matched ${MATCHED_BY[e.match_by] || ""}`}
                        {e.status_applied && ` · status set to ${e.status_applied}`}
                      </p>
                    </div>
                    {e.tracking_id && (
                      <Link to={`/dashboard/staff/track_service/${e.tracking_id}`} className={`${btnGhost} py-1.5 text-xs`}>
                        Open <FiExternalLink className="h-3.5 w-3.5" />
                      </Link>
                    )}
                  </div>
                  <Facts e={e} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
