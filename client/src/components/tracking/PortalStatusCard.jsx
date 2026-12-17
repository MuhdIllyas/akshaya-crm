// The application's status on its government portal (K-SMART…), as Sahayi's agent last saw it,
// with "Check now". Shows nothing for services that aren't checked on a portal.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { toast } from 'react-toastify';
import { getOrgSlug } from '@/tenancy/org';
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
 * statusKey: the status the page shows; when the server has another, onChanged is called too.
 * details: the number and other details the portal needs; the card reloads when they change.
 * trackingId: service_tracking id. onChanged: called when a check changed the Sahayi status.
 * variant: 'desk' | 'phone'.
 * autoOpen: open a CAPTCHA portal as soon as the card is ready ("Check next"), if the extension can.
 * onRead: called when the extension has read a result after the portal was opened from this card.
 */
export default function PortalStatusCard({ trackingId, statusKey, details, onChanged, variant = 'desk', autoOpen = false, onRead }) {
  const [data, setData] = useState(null);
  const [checking, setChecking] = useState(false);
  // The application on show: a reply for one staff have already moved away from is dropped
  const showing = useRef(trackingId);
  showing.current = trackingId;

  const load = useCallback(() => {
    if (!trackingId) return;
    api.get(`/tracking/${trackingId}`)
      .then((r) => { if (showing.current === trackingId) setData(r.data); })
      .catch(() => { if (showing.current === trackingId) setData(null); });
  }, [trackingId]);
  useEffect(() => {
    // Another application opened in the same panel: never show (or hand off) the previous one's
    setData(null);
    load();
  }, [load]);

  // The number or date of birth was just added or corrected: the link depends on them. The page
  // shows the change before it is saved, so wait a moment.
  const shown = useRef({ trackingId, details });
  useEffect(() => {
    const was = shown.current;
    shown.current = { trackingId, details };
    if (was.trackingId !== trackingId || was.details === details) return undefined;
    const t = setTimeout(load, 1200);
    return () => clearTimeout(t);
  }, [trackingId, details, load]);

  // The page can be behind the server: the report came after we stopped watching for it, or the
  // list was loaded before it. Then the page reloads the application (once per reading).
  const page = useRef({ statusKey, onChanged });
  page.current = { statusKey, onChanged };
  const caughtUp = useRef(null);
  useEffect(() => {
    if (!data?.statusKey || data.statusKey === page.current.statusKey) return;
    const reading = `${trackingId}:${data.statusKey}:${data.checkedAt || ''}`;
    if (caughtUp.current === reading) return;
    caughtUp.current = reading;
    page.current.onChanged?.();
  }, [data, trackingId]);

  if (!data?.portal) return null;
  if (data.kind === 'link') return <PortalLink data={data} trackingId={trackingId} phone={variant === 'phone'} reload={load} onChanged={onChanged} autoOpen={autoOpen} onRead={onRead} />;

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
          title={data.numberOk ? `Check ${data.portalLabel} now` : data.missing || 'Add the application number first'}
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
          {s.ref && <p className="mt-0.5 text-xs opacity-80">{s.refLabel || `${data.portalLabel} file no.`} {s.ref}</p>}
        </div>
      ) : (
        <p className="text-sm text-slate-500">
          {data.numberOk ? 'Not checked yet. Sahayi checks it once a day.' : data.missing || `Add the ${data.portalLabel} application number to check it.`}
        </p>
      )}

      {data.error && data.error !== data.missing && (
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

const INSTALL = 'install the Sahayi Portal Helper extension to have it updated for you';

/** The line under "Open on …": what the button does, for this portal and this application. */
function portalHint(data, link, helper) {
  const p = data.portalLabel;
  if (data.portal === 'uidai') {
    if (!data.numberOk) {
      return `Add the ${p} number (SID, SRN, URN or enrolment number from the acknowledgement slip) to check it. `
        + 'This one doesn\'t look like any of them.';
    }
    return helper
      ? `Opens ${p} with the ${link.numberLabel} filled in: type the CAPTCHA and click Check status, and Sahayi updates the status from it.`
      : `Opens ${p}: type the ${link.numberLabel} and the CAPTCHA there, then change the status in Sahayi to match, or ${INSTALL}.`;
  }
  if (data.portal === 'utiitsl') {
    if (link.site === 'Protean') return 'This is a Protean (NSDL) number. Opens their page: type the number and the CAPTCHA there, then change the status in Sahayi to match.';
    if (!data.numberOk) return `Add the ${p} coupon number (a letter and 9 digits), or Protean's 15-digit number, to check it.`;
    if (link.missing) return `Add the customer's date of birth in the tracking details: ${p} asks for it.`;
    return helper
      ? `Opens ${p} with the ${link.numberLabel} filled in: type the CAPTCHA and click Search, and Sahayi updates the status from it.`
      : `Opens ${p}: type the ${link.numberLabel} and the CAPTCHA there, then change the status in Sahayi to match, or ${INSTALL} (version 1.3.1 or newer).`;
  }
  if (data.portal === 'civilsupplies') {
    if (link.conversion) return `Opens ${p}: choose Card Conversion, type the application number and the CAPTCHA there, then change the status in Sahayi to match.`;
    if (!data.numberOk) return `Add the ${p} application number (usually 8 digits) to check it.`;
    return helper
      ? `Opens ${p} with the ${link.numberLabel} filled in: type the CAPTCHA and click Submit, and Sahayi updates the status from it.`
      : `Opens ${p}: type the ${link.numberLabel} and the CAPTCHA there, then change the status in Sahayi to match, or ${INSTALL} (version 1.4.0 or newer).`;
  }
  if (data.portal === 'pearl') {
    if (!data.numberOk) return `Add the ${p} transaction ID (P and 8 digits, like P40163621) as the application number to check it.`;
    return helper
      ? `Opens ${p} with the ${link.numberLabel} filled in: type the CAPTCHA and click Check Status, and Sahayi updates the status from it.`
      : `Opens ${p}: click Application Status/Download, type the ${link.numberLabel} and the CAPTCHA there, then change the status in Sahayi to match, or ${INSTALL} (version 1.5.0 or newer).`;
  }
  if (data.portal === 'fssai') {
    if (!data.numberOk) return `Add the 17-digit ${p} Application Reference No. as the application number to check it (not the 14-digit licence number on a certificate).`;
    return helper
      ? `Opens ${p} with the ${link.numberLabel} filled in: type the CAPTCHA and click Submit, and Sahayi updates the status from it.`
      : `Opens ${p}: type the ${link.numberLabel} and the CAPTCHA there, then change the status in Sahayi to match, or ${INSTALL} (version 1.6.0 or newer).`;
  }
  if (!data.numberOk) return `Add the ${p} application number to open its status directly.`;
  if (!link.direct) {
    return `Opens ${p}'s Track Application page: the certificate type couldn't be worked out from the sub-category, so pick it there.`;
  }
  return helper
    ? `Shows its status on ${p} (${link.certificate} certificate), and Sahayi updates the status from it.`
    : `Shows its status on ${p} (${link.certificate} certificate). Then change the status in Sahayi to match, or ${INSTALL}.`;
}

// The Sahayi Portal Helper extension marks Sahayi pages it runs on
const helperInstalled = () => typeof document !== 'undefined' && !!document.documentElement.dataset.sahayiHelper;

// Portals the installed extension opens itself, reusing one tab (from version 1.2.0)
const helperOpens = (portal) => (document.documentElement.dataset.sahayiHelperTabs || '').split(' ').includes(portal);

// UTIITSL came with version 1.3.0, Civil Supplies with 1.4.0, PEARL with 1.5.0 and FSSAI with 1.6.0: an older extension can't read them
const helperReads = (portal) => (['utiitsl', 'civilsupplies', 'pearl', 'fssai'].includes(portal) ? helperOpens(portal) : helperInstalled());

/**
 * Portals Sahayi can't read itself (eDistrict turns away servers): a button that opens the
 * application's status on the portal in another tab, with the number and certificate type filled
 * in. With the Sahayi Portal Helper extension installed, the status shown there is read and
 * Sahayi updated by itself; this card then shows what it read.
 */
function PortalLink({ data, trackingId, phone, reload, onChanged, autoOpen, onRead }) {
  const { link } = data;
  const [helper, setHelper] = useState(helperReads(data.portal));
  const [helperGone, setHelperGone] = useState(false); // updated or turned off while this page was open
  // After "Open on …": watch for the extension's report, then refresh this card and the page
  // (Quick update, progress). The report lands a few seconds after the portal page loads,
  // often after staff are already back here, so keep looking for a while instead of once.
  const watch = useRef(null); // { since: checkedAt when opened, until: ms }
  const latest = useRef({ reload, onChanged, onRead, checkedAt: data.checkedAt });
  latest.current = { reload, onChanged, onRead, checkedAt: data.checkedAt };

  useEffect(() => {
    // The extension's script may run a moment after the page draws
    const t = setTimeout(() => setHelper(helperReads(data.portal)), 1500);
    return () => clearTimeout(t);
  }, [data.portal]);

  useEffect(() => {
    let busy = false;
    const look = async () => {
      const w = watch.current;
      if (!w || busy) return;
      if (Date.now() > w.until) { watch.current = null; return; }
      busy = true;
      try {
        const { data: fresh } = await api.get(`/tracking/${trackingId}`);
        if (fresh?.checkedAt && fresh.checkedAt !== w.since) {
          watch.current = null;
          latest.current.onChanged?.();
          latest.current.onRead?.();
          latest.current.reload();
        }
      } catch { /* try again next time */ } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => { if (document.visibilityState === 'visible') look(); }, 3000);
    const onBack = () => { if (document.visibilityState === 'visible') look(); };
    window.addEventListener('focus', onBack);
    document.addEventListener('visibilitychange', onBack);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onBack);
      document.removeEventListener('visibilitychange', onBack);
    };
  }, [trackingId]);

  // Tell the extension which application is being opened, so it can report back what it reads
  // Portals where the extension fills the number in (UIDAI) get a one-time code after "#" in the
  // link: the extension fills in only the application that code was made for, never an earlier
  // one. The number itself is never put in the address.
  // Without a click (autoOpen) there is no event, and only the extension may open the portal.
  const handOff = (e) => {
    if (!data.reportToken || !link.direct) return;
    const fills = !!link.numberKind;
    const handoff = fills ? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}` : null;
    const url = fills ? `${link.url}#sahayi=${handoff}` : link.url;
    if (e) e.currentTarget.href = url;
    if (helperReads(data.portal)) watch.current = { since: latest.current.checkedAt || null, until: Date.now() + 30 * 60_000 };

    // The extension opens it in the portal tab it already has. Ctrl/Shift + click still means
    // "a new tab", and so does an extension that doesn't answer (it was just updated or removed).
    const oneTab = helperOpens(data.portal) && !e?.ctrlKey && !e?.metaKey && !e?.shiftKey;
    const openId = `${Date.now()}-${Math.random()}`;
    if (oneTab) {
      e?.preventDefault();
      let timer = null;
      const opened = (ev) => {
        if (ev.source !== window || ev.data?.source !== 'sahayi-helper' || ev.data.openId !== openId) return;
        // Opening the portal anyway would give a page that can't fill in the number or report back
        if (ev.data.type === 'helper-gone') setHelperGone(true);
        clearTimeout(timer);
        window.removeEventListener('message', opened);
      };
      window.addEventListener('message', opened);
      timer = setTimeout(() => {
        window.removeEventListener('message', opened);
        window.open(url, '_blank', 'noopener,noreferrer');
      }, 3000); // the extension gives up after 2.5 s, so only one of the two opens it
    }
    window.postMessage({
      source: 'sahayi', type: 'portal-open', url: oneTab ? url : null, openId, clickedAt: Date.now(), portal: data.portal,
      applNo: link.applNo, numberKind: link.numberKind || null, dob: link.dob || null, handoff, token: data.reportToken,
      api: import.meta.env.VITE_API_URL, org: getOrgSlug() || null,
    }, window.location.origin);
  };

  const auto = useRef({ done: false });
  auto.current.open = handOff;
  useEffect(() => {
    if (!autoOpen) return undefined;
    // The extension's script may run a moment after the page draws
    const t = setTimeout(() => {
      if (auto.current.done || !helperOpens(data.portal)) return;
      auto.current.done = true;
      auto.current.open();
    }, 300);
    return () => clearTimeout(t);
  }, [autoOpen, data.portal]);

  const s = data.state;
  const site = link.site || data.portalLabel;
  // The portal still opens, but nothing can be filled in there: say so before staff click
  const badNumber = !data.numberOk && !link.site && !link.conversion;
  return (
    <div className={phone ? 'rounded-2xl bg-white p-4 shadow-sm' : 'rounded-xl border border-gray-200 p-4'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
          <FiGlobe className="text-navy-600" /> On {site}
        </h3>
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handOff}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${badNumber
            ? 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
            : 'border-navy-600 bg-navy-600 text-white hover:bg-navy-700'}`}
        >
          <FiExternalLink /> {badNumber ? `Open ${site} without a number` : `Open on ${site}`}
        </a>
      </div>

      {s && (
        <div className={`mt-2 rounded-lg border px-3 py-2 ${(TONE[s.outcome] || TONE.running).cls}`}>
          <p className="text-sm font-semibold">{s.label}</p>
          {data.checkedAt && <p className="mt-0.5 text-xs opacity-80">Seen on {data.portalLabel} {when(data.checkedAt)}</p>}
        </div>
      )}

      {helperGone ? (
        <div role="alert" className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <span className="min-w-0 flex-1">The Sahayi Portal Helper was updated or turned off while this page was open. Save your changes, reload the page, then click Open on {site} again.</span>
          <button type="button" onClick={() => window.location.reload()} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-semibold text-amber-800 hover:bg-amber-100">
            <FiRefreshCw /> Reload page
          </button>
        </div>
      ) : badNumber ? (
        <p role="alert" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {portalHint(data, link, helper)} Until then nothing is filled in on {site}, and Sahayi isn&apos;t updated.
        </p>
      ) : (
        <p className="mt-2 text-xs text-slate-500">
          {portalHint(data, link, helper)}
        </p>
      )}
    </div>
  );
}
