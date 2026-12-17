// "Ask customer" on a task about a service: shows the WhatsApp message first, staff change the
// text if they like, then it goes as the application's usual status message with that note.

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'react-toastify';
import { FiMessageCircle, FiX } from 'react-icons/fi';

const url = (id) => `${import.meta.env.VITE_API_URL}/api/tasks/${id}/ask-customer`;
const headers = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` });
const call = async (id, options = {}) => {
  const res = await fetch(url(id), { ...options, headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
};
export const askedWhen = (at) => new Date(at).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
});

const QUICK = ['Please bring the original documents to the centre.', 'Please send a clear photo of the document.', 'Please call us about your application.'];

/** May this person message the customer from this task? The server checks again. */
export const canAskCustomer = (task, user) =>
  !!task?.related_service_entry_id && ['pending', 'in_progress'].includes(task.status || 'pending')
  && (String(task.assigned_to) === String(user.id) || ['admin', 'superadmin'].includes(String(user.role || '').toLowerCase()));

export default function AskCustomerDialog({ task, onClose, onSent }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let off = false;
    call(task.id)
      .then((d) => { if (!off) { setInfo(d); setText(d.draft || ''); } })
      .catch((e) => { if (!off) setError(e.message); });
    return () => { off = true; };
  }, [task.id]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const send = async () => {
    setSending(true);
    setError('');
    try {
      const r = await call(task.id, { method: 'POST', body: JSON.stringify({ message: text }) });
      toast.success('WhatsApp message sent to the customer');
      onSent?.(r.asked);
      onClose();
    } catch (e) {
      setError(e.message);
      setSending(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={(e) => { e.stopPropagation(); onClose(); }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ask-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-xl"
        style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
      >
        <div className="flex items-start justify-between gap-3">
          <h3 id="ask-title" className="text-lg font-bold text-slate-900">Ask the customer</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="-m-2 flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
            <FiX size={18} />
          </button>
        </div>

        {!info && !error && <div className="mt-4 h-40 animate-pulse rounded-lg bg-slate-100" />}
        {info && (
          <>
            <p className="mt-1 break-words text-sm text-slate-600">
              To {[info.customer, info.phone].filter(Boolean).join(', ') || 'the customer'}
              <br />
              About {info.service}{info.applicationNumber ? `, no. ${info.applicationNumber}` : ''}
            </p>
            {info.asked && (
              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Already asked on {askedWhen(info.asked.at)}{info.asked.by ? ` by ${info.asked.by}` : ''}: “{info.asked.text}”
              </p>
            )}
            {info.blocked ? (
              <p role="alert" className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-700">{info.blocked}</p>
            ) : (
              <>
                <label htmlFor="ask-text" className="mt-4 block text-sm font-semibold text-slate-800">What do you need from them?</label>
                <textarea
                  id="ask-text"
                  autoFocus
                  rows={5}
                  value={text}
                  maxLength={info.max}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="For example: Please bring your original ration card."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30 sm:text-sm"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {QUICK.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setText((t) => `${t.trim()}${t.trim() ? ' ' : ''}${q}`.slice(0, info.max))}
                      className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-100"
                    >
                      {q}
                    </button>
                  ))}
                </div>
                <p className="mt-3 text-xs text-slate-500">
                  It goes as the usual WhatsApp status message{info.statusLabel ? ` (status “${info.statusLabel}”)` : ''}, with your text as the note.
                </p>
              </>
            )}
          </>
        )}
        {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="min-h-[44px] rounded-lg px-4 text-sm font-medium text-slate-600 hover:bg-slate-100 sm:min-h-[38px]">Close</button>
          {info && !info.blocked && (
            <button
              type="button"
              onClick={send}
              disabled={sending || text.trim().length < 5}
              className="min-h-[44px] rounded-lg bg-navy-700 px-4 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-50 sm:min-h-[38px]"
            >
              {sending ? 'Sending…' : 'Send on WhatsApp'}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

/** The button with its dialog. `className` styles the button for where it stands. */
export function AskCustomerButton({ task, user, className, iconSize = 14, onSent }) {
  const [open, setOpen] = useState(false);
  if (!canAskCustomer(task, user)) return null;
  return (
    <>
      <button type="button" className={className} onClick={(e) => { e.stopPropagation(); setOpen(true); }}>
        <FiMessageCircle size={iconSize} /> Ask customer
      </button>
      {open && <AskCustomerDialog task={task} onClose={() => setOpen(false)} onSent={onSent} />}
    </>
  );
}
