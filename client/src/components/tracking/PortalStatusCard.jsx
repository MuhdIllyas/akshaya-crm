// The application's status on its government portal (K-SMART…), as Sahayi's agent last saw it,
// with "Check now". Shows nothing for services that aren't checked on a portal.

import React, { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { toast } from 'react-toastify';
import { updateTrackingStatus } from '@/services/serviceService';
import { FiGlobe, FiRefreshCw, FiAlertTriangle, FiCheckCircle, FiCornerUpLeft, FiExternalLink } from 'react-icons/fi';

const api = axios.create({ baseURL: `${import.meta.env.VITE_API_URL}/api/portal-agents` });
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token')?.trim();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

const IST = { timeZone: 'Asia/Kolkata' };
// Portal times have no zone and are India time; our own timestamps come as ISO
const toDate = (s) => (s ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}+05:30`) : null);
const day = (s) => toDate(s)?.toLocaleDateString('en-IN', { ...IST, day: 'numeric', month: 'short', year: 'numeric' }) || '';
const when = (s) => {
  const d = toDate(s);
  if (!d) return '';
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  return d.toLocaleString('en-IN', { ...IST, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};

const TONE = {
  approved: { cls: 'border-emerald-200 bg-emerald-50 text-emerald-800', Icon: FiCheckCircle },
  returned: { cls: 'border-amber-200 bg-amber-50 text-amber-800', Icon: FiCornerUpLeft },
  closed: { cls: 'border-rose-200 bg-rose-50 text-rose-800', Icon: FiAlertTriangle },
  running: { cls: 'border-navy-200 bg-navy-50 text-navy-800', Icon: FiGlobe },
};

/**
 * trackingId: service_tracking id. onChanged: called when a check changed the Sahayi status.
 * variant: 'desk' | 'phone'.
 */
export default function PortalStatusCard({ trackingId, onChanged, variant = 'desk' }) {
  const [data, setData] = useState(null);
  const [checking, setChecking] = useState(false);

  const load = useCallback(() => {
    if (!trackingId) return;
    api.get(`/tracking/${trackingId}`).then((r) => setData(r.data)).catch(() => setData(null));
  }, [trackingId]);
  useEffect(load, [load]);

  if (!data?.portal) return null;
  if (data.kind === 'link') {
    return <PortalLink data={data} phone={variant === 'phone'} trackingId={trackingId} reload={load} onChanged={onChanged} />;
  }

  const checkNow = async () => {
    setChecking(true);
    try {
      const { data: r } = await api.post(`/tracking/${trackingId}/check`);
      if (r.skipped) toast.info(r.skipped);
      else if (r.statusChanged) toast.success(`${data.portalLabel}: ${r.label}. Status changed to ${r.statusChanged.to}`);
      else toast.success(`${data.portalLabel}: ${r.label}`);
      load();
      if (r.statusChanged) onChanged?.();
    } catch (err) {
      toast.error(err.response?.data?.error || 'The check failed');
      load();
    } finally {
      setChecking(false);
    }
  };

  const s = data.state;
  const tone = TONE[s?.outcome] || TONE.running;
  const phone = variant === 'phone';

  return (
    <div className={phone ? 'rounded-2xl bg-white p-4 shadow-sm' : 'rounded-xl border border-gray-200 p-4'}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
          <FiGlobe className="text-navy-600" /> On {data.portalLabel}
        </h3>
        <button
          type="button"
          onClick={checkNow}
          disabled={checking || !data.numberOk}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          title={data.numberOk ? `Check ${data.portalLabel} now` : 'Add the application number first'}
        >
          <FiRefreshCw className={checking ? 'animate-spin' : ''} /> {checking ? 'Checking…' : 'Check now'}
        </button>
      </div>

      {s ? (
        <div className={`rounded-lg border px-3 py-2 ${tone.cls}`}>
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <tone.Icon className="shrink-0" /> {s.label}
            {s.since && <span className="font-normal opacity-75">· since {day(s.since)}</span>}
          </p>
          {s.holder && <p className="mt-0.5 text-xs opacity-80">With the {s.holder}</p>}
          {s.ref && <p className="mt-0.5 text-xs opacity-80">{data.portalLabel} file no. {s.ref}</p>}
        </div>
      ) : (
        <p className="text-sm text-slate-500">
          {data.numberOk ? 'Not checked yet. Sahayi checks it once a day.' : `Add the ${data.portalLabel} application number to check it.`}
        </p>
      )}

      {data.error && (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-700">
          <FiAlertTriangle className="mt-0.5 shrink-0" /> {data.error}
        </p>
      )}

      {s?.steps?.length > 1 && (
        <details className="mt-2 text-xs text-slate-600">
          <summary className="cursor-pointer select-none font-medium text-slate-700">How it moved ({s.steps.length})</summary>
          <ol className="mt-1.5 space-y-1 border-l border-slate-200 pl-3">
            {s.steps.map((st, i) => (
              <li key={i}>
                <span className="font-medium text-slate-800">{st.label}</span>
                {st.role && <span> · {st.role}</span>}
                {st.at && <span className="text-slate-400"> · {day(st.at)}</span>}
              </li>
            ))}
          </ol>
        </details>
      )}

      <p className="mt-2 text-[11px] text-slate-400">
        {data.checkedAt ? `Last checked ${when(data.checkedAt)}` : 'Never checked'}
        {s?.closed ? ' · closed on the portal, no more checks' : data.numberOk ? ' · checked daily' : ''}
      </p>
    </div>
  );
}

const QUICK_ACTIVE = {
  in_progress: 'border-navy-200 bg-navy-50 text-navy-800',
  resubmit: 'border-amber-200 bg-amber-50 text-amber-800',
  completed: 'border-emerald-200 bg-emerald-50 text-emerald-800',
};

/**
 * Portals Sahayi can't read (eDistrict turns away servers): a button that opens the application's
 * status on the portal in a new tab, with the number and certificate type filled in.
 */
function PortalLink({ data, phone, trackingId, reload, onChanged }) {
  const { link } = data;
  const [saving, setSaving] = useState(null);

  // Quick buttons: set the status in Sahayi to what staff saw on the portal
  const setStatus = async (q) => {
    setSaving(q.key);
    try {
      await updateTrackingStatus(trackingId, null, { statusKey: q.key });
      toast.success(`Status: ${q.label}`);
      reload();
      onChanged?.();
    } catch (err) {
      toast.error('Status not changed: ' + (err.response?.data?.error || err.message));
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className={phone ? 'rounded-2xl bg-white p-4 shadow-sm' : 'rounded-xl border border-gray-200 p-4'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
          <FiGlobe className="text-navy-600" /> On {data.portalLabel}
        </h3>
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg bg-navy-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-700"
        >
          <FiExternalLink /> Open on {data.portalLabel}
        </a>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {link.direct
          ? `Shows its status on ${data.portalLabel} (${link.certificate} certificate). Update the status here to match.`
          : !data.numberOk
            ? `Add the ${data.portalLabel} application number to open its status directly.`
            : `Opens ${data.portalLabel}'s Track Application page: the certificate type couldn't be worked out from the sub-category, so pick it there.`}
      </p>
      {data.quick?.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Set status:</span>
          {data.quick.map((q) => {
            const active = data.currentStage === q.stage;
            return (
              <button
                key={q.stage}
                type="button"
                onClick={() => !active && setStatus(q)}
                disabled={active || !!saving}
                title={active ? `Already ${q.label}` : `Change the status to "${q.label}"`}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold ${
                  active ? QUICK_ACTIVE[q.stage] : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50'
                }`}
              >
                {active && <FiCheckCircle className="shrink-0" />}
                {saving === q.key ? 'Saving…' : q.caption}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
