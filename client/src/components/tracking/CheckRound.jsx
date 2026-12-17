// "Check next": goes through the applications due for a look on a portal, one after the other.
// The Sahayi Portal Helper opens each one; staff type the CAPTCHA there and come back for the next.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'react-toastify';
import { FiCheckCircle, FiExternalLink, FiPlayCircle, FiX } from 'react-icons/fi';
import PortalStatusCard from './PortalStatusCard';

const load = () => axios.get(`${import.meta.env.VITE_API_URL}/api/portal-agents/round`, {
  headers: { Authorization: `Bearer ${localStorage.getItem('token')?.trim()}` },
}).then((r) => r.data);
const trackPath = (id) => `/dashboard/staff/track_service/${id}`;

/** Shows how many are due; nothing when none are, or on a phone (the helper only runs on a computer). */
export default function CheckRoundButton({ className = '', refreshKey, onDone }) {
  const [round, setRound] = useState(null);
  const [open, setOpen] = useState(null); // the list as it was when it was started
  const refresh = useCallback(() => load().then(setRound).catch(() => setRound(null)), []);
  useEffect(() => { refresh(); }, [refresh, refreshKey]);

  const start = async () => {
    try {
      const fresh = await load();
      setRound(fresh);
      if (fresh.items.length) setOpen(fresh);
      else toast.info('Nothing is due for a check now');
    } catch {
      toast.error('Could not load the applications to check');
    }
  };

  if (!open && !round?.items?.length) return null;
  return (
    <>
      <button
        type="button"
        onClick={start}
        className={`hidden items-center gap-1.5 rounded-lg bg-navy-700 px-3 py-2 text-sm font-semibold text-white hover:bg-navy-800 md:inline-flex ${className}`}
      >
        <FiPlayCircle className="h-4 w-4" /> Start checking ({round?.total ?? 0})
      </button>
      {open && <RoundDialog round={open} onClose={() => { setOpen(null); refresh(); onDone?.(); }} />}
    </>
  );
}

function RoundDialog({ round, onClose }) {
  const { items, waiting, total } = round;
  const [at, setAt] = useState(0);
  const [read, setRead] = useState(() => new Set());
  const nextRef = useRef(null);
  const item = items[at];
  const finished = at >= items.length;
  const isRead = !!item && read.has(item.trackingId);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  // The result came in: Enter goes on to the next one
  useEffect(() => { if (isRead) nextRef.current?.focus(); }, [isRead]);

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => e.stopPropagation()}>
      <div role="dialog" aria-modal="true" aria-labelledby="round-title" className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 id="round-title" className="text-base font-bold text-slate-900">Check on the portals</h2>
            {!finished && (
              <p className="text-sm tabular-nums text-slate-500">
                {at + 1} of {items.length} · {item.portalLabel}{total > items.length ? ` · ${total} due in all` : ''}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
            <FiX size={18} />
          </button>
        </div>
        <div className="h-1 bg-slate-100" aria-hidden="true">
          <div className="h-full bg-navy-600 transition-[width]" style={{ width: `${(Math.min(at + (isRead ? 1 : 0), items.length) / items.length) * 100}%` }} />
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {finished ? (
            <>
              <div className="py-4 text-center">
                <FiCheckCircle className="mx-auto text-emerald-500" size={32} aria-hidden="true" />
                <p className="mt-2 text-base font-semibold text-slate-900">{read.size} of {items.length} checked</p>
                {read.size < items.length && <p className="mt-1 text-sm text-slate-500">The ones you skipped stay due.</p>}
              </div>
              {waiting.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-slate-800">Can&apos;t be checked yet ({waiting.length})</h3>
                  <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {waiting.map((w) => (
                      <li key={w.trackingId} className="flex items-center justify-between gap-3 px-3 py-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-900">{w.customer || 'Customer'}</p>
                          <p className="text-xs text-slate-500">{w.portalLabel}: {w.why}</p>
                        </div>
                        <Link to={trackPath(w.trackingId)} onClick={onClose} className="shrink-0 text-sm font-semibold text-navy-700 hover:underline">Open</Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <>
              <div>
                <p className="break-words text-base font-semibold text-slate-900">{item.customer || 'Customer'}</p>
                <p className="text-sm text-slate-600">{item.service}</p>
                <p className="mt-1 break-all font-mono text-sm text-slate-700">{item.number}</p>
                {!isRead && (
                  <p className="mt-1 text-xs text-slate-500">
                    {item.everChecked ? `Last checked ${item.days} day${item.days === 1 ? '' : 's'} ago` : 'Not checked yet'}
                  </p>
                )}
              </div>
              {/* key: a new card each time, so the next application is opened afresh */}
              <PortalStatusCard
                key={item.trackingId}
                trackingId={item.trackingId}
                autoOpen
                onRead={() => setRead((s) => new Set(s).add(item.trackingId))}
              />
              <a href={trackPath(item.trackingId)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-navy-700 hover:underline">
                <FiExternalLink size={14} /> Open tracking
              </a>
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-4">
          <p aria-live="polite" className="text-sm font-medium text-emerald-700">{isRead ? 'Checked' : ''}</p>
          {finished ? (
            <button type="button" onClick={onClose} className="rounded-lg bg-navy-700 px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800">Done</button>
          ) : (
            <button
              ref={nextRef}
              type="button"
              onClick={() => setAt((n) => n + 1)}
              className={`rounded-lg px-4 py-2 text-sm font-semibold ${isRead ? 'bg-navy-700 text-white hover:bg-navy-800' : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
            >
              {isRead ? (at + 1 < items.length ? 'Next' : 'Finish') : 'Skip'}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
