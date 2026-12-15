import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { toast } from "react-toastify";
import {
  FiAlertTriangle, FiArrowLeft, FiCheck, FiLoader, FiMail, FiPlus, FiRefreshCw, FiTrash2,
} from "react-icons/fi";

// The Gmail accounts Sahayi reads passport emails from. Emails are only read, never changed.
// Emails it couldn't link by itself are in Service Tracking (pages/staff/PassportEmailLinks.jsx).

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

const when = (v) =>
  v ? new Date(v).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "never";

function Accounts() {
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
      setTimeout(load, 8000);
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
      else toast.success(`${data.newEmails} new: ${data.matched} linked, ${data.review} to link`);
      load();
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

export default function PassportEmails() {
  const role = localStorage.getItem("role");
  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-6">
      <div className="mx-auto w-full max-w-4xl space-y-5">
        <div>
          <Link to={role === "superadmin" ? "/dashboard/superadmin/servicemanagement" : "/dashboard/admin/services"}
            className="mb-2 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
            <FiArrowLeft className="h-3.5 w-3.5" /> Service Management
          </Link>
          <h1 className="text-xl font-semibold text-slate-900">Passport Gmail</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Sahayi reads passport emails and fills in the file number and status of the application. Emails are only read:
            never deleted, moved or marked as read, and not kept in Sahayi.
          </p>
        </div>

        <Accounts />

        <section className={`${card} flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5`}>
          <p className="text-sm text-slate-600">Emails Sahayi couldn't link by itself are in Service Tracking, where staff can link them too.</p>
          <Link to="/dashboard/staff/track_service/passport-emails" className={btnGhost}>
            <FiMail className="h-4 w-4" /> Passport emails
          </Link>
        </section>
      </div>
    </div>
  );
}
