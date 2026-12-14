// The status list of a service or sub-category, shown on Service Management, with an editor.
// A service without a list uses the default list; a sub-category without one uses its service's.

import React, { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import {
  FiList, FiEdit2, FiX, FiPlus, FiTrash2, FiArrowUp, FiArrowDown, FiBellOff,
} from 'react-icons/fi';
import { saveStatusList } from '@/services/serviceService';
import {
  STAGES, STAGE_LABELS, STAGE_HINTS, DEFAULT_STATUS_LIST, stageStyle,
} from '@/utils/statusLists';

const inputCls =
  'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 focus:border-navy-500 focus:outline-none focus:ring-2 focus:ring-navy-500/20';

const hasList = (l) => Array.isArray(l) && l.length > 0;

export function StatusChips({ list, max = 12 }) {
  const shown = list.slice(0, max);
  return (
    <ul className="flex flex-wrap items-center gap-1.5">
      {shown.map((s, i) => {
        const st = stageStyle(s.stage);
        return (
          <li
            key={s.key || i}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium ${st.bg} ${st.color} ${st.border}`}
            title={`${STAGE_LABELS[s.stage] || s.stage}${s.days ? ` · usually ${s.days} days` : ''}${s.notify === false ? ' · no WhatsApp' : ''}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
            {s.label}
            {s.days ? <span className="opacity-60">{s.days}d</span> : null}
            {s.notify === false && <FiBellOff className="h-3 w-3 opacity-60" />}
          </li>
        );
      })}
      {list.length > max && <li className="text-xs text-slate-500">+{list.length - max} more</li>}
    </ul>
  );
}

/**
 * service: the service row (status_list may be null).
 * subcategory: set when this is a sub-category's list.
 * canEdit: admins and the superadmin.
 * onSaved(): reload the page's services.
 */
export default function StatusListSection({ service, subcategory = null, canEdit = true, onSaved, compact = false }) {
  const [editing, setEditing] = useState(false);
  const own = subcategory ? subcategory.status_list : service.status_list;
  const inherited = subcategory
    ? (hasList(service.status_list) ? service.status_list : DEFAULT_STATUS_LIST)
    : DEFAULT_STATUS_LIST;
  const effective = hasList(own) ? own : inherited;
  const sourceNote = hasList(own)
    ? null
    : subcategory ? 'Same as the service' : 'Default list';

  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className={`${compact ? 'text-[11px]' : 'text-xs'} flex items-center gap-1.5 font-semibold uppercase tracking-wide text-slate-500`}>
          <FiList className="h-3.5 w-3.5" /> Statuses
          {sourceNote && <span className="font-medium normal-case tracking-normal text-slate-400">· {sourceNote}</span>}
        </h3>
        {canEdit && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1 text-xs font-medium text-navy-700 hover:underline"
          >
            <FiEdit2 className="h-3.5 w-3.5" /> {hasList(own) ? 'Edit' : 'Set own list'}
          </button>
        )}
      </div>
      <StatusChips list={effective} />
      {editing && (
        <StatusListEditor
          title={subcategory ? `${service.name} · ${subcategory.name}` : service.name}
          initial={hasList(own) ? own : null}
          inherited={inherited}
          inheritLabel={subcategory ? 'Same as the service' : 'Use the default list'}
          onClose={() => setEditing(false)}
          onSave={async (list) => {
            await saveStatusList(service.id, subcategory?.id || null, list);
            toast.success('Status list saved');
            setEditing(false);
            onSaved?.();
          }}
        />
      )}
    </section>
  );
}

function StatusListEditor({ title, initial, inherited, inheritLabel, onClose, onSave }) {
  const [useOwn, setUseOwn] = useState(!!initial);
  const [rows, setRows] = useState(() => (initial || inherited).map((s) => ({ ...s })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const set = (i, patch) => setRows((r) => r.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  const move = (i, d) => setRows((r) => {
    const j = i + d;
    if (j < 0 || j >= r.length) return r;
    const next = [...r];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
  const remove = (i) => setRows((r) => r.filter((_, j) => j !== i));
  const add = () => setRows((r) => [...r, { label: '', stage: 'in_progress' }]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    let list = null;
    if (useOwn) {
      list = rows.map((r) => ({
        ...(r.key ? { key: r.key } : {}),
        label: (r.label || '').trim(),
        stage: r.stage,
        ...(r.days ? { days: Number(r.days) } : {}),
        ...(r.notify === false ? { notify: false } : {}),
      }));
      if (list.some((s) => !s.label)) return setError('Every status needs a name.');
      if (!list.some((s) => s.stage === 'completed')) return setError('At least one status must be in the Completed stage.');
    }
    setSaving(true);
    try {
      await onSave(list);
    } catch (err) {
      setError(err.response?.data?.error || err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label={`Statuses for ${title}`}>
      <form onSubmit={submit} className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-2xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Statuses · {title}</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              What staff pick on the tracking page and what the customer sees. The stage decides the colour and how reports count it.
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-slate-500 hover:bg-slate-100" aria-label="Close">
            <FiX className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <div className="flex rounded-lg bg-slate-100 p-1 text-sm">
            <button
              type="button"
              onClick={() => setUseOwn(false)}
              className={`flex-1 rounded-md py-1.5 font-medium ${!useOwn ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
            >
              {inheritLabel}
            </button>
            <button
              type="button"
              onClick={() => setUseOwn(true)}
              className={`flex-1 rounded-md py-1.5 font-medium ${useOwn ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
            >
              Own list
            </button>
          </div>

          {!useOwn ? (
            <div className="rounded-xl border border-slate-200 p-3">
              <StatusChips list={inherited} max={30} />
            </div>
          ) : (
            <>
              <div className="hidden grid-cols-[1fr_150px_80px_70px_88px] gap-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 md:grid">
                <span>Status name</span><span>Stage</span><span>Usual days</span><span>WhatsApp</span><span />
              </div>
              <ul className="space-y-2">
                {rows.map((r, i) => {
                  const st = stageStyle(r.stage);
                  return (
                    <li key={i} className="grid grid-cols-1 items-center gap-2 rounded-xl border border-slate-200 p-2 md:grid-cols-[1fr_150px_80px_70px_88px] md:border-0 md:p-0">
                      <div className="flex items-center gap-2">
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${st.dot}`} />
                        <input
                          className={inputCls}
                          value={r.label}
                          maxLength={60}
                          placeholder="e.g. Police verification"
                          onChange={(e) => set(i, { label: e.target.value })}
                          aria-label="Status name"
                        />
                      </div>
                      <select
                        className={inputCls}
                        value={r.stage}
                        onChange={(e) => set(i, { stage: e.target.value })}
                        aria-label="Stage"
                        title={STAGE_HINTS[r.stage]}
                      >
                        {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABELS[s]}</option>)}
                      </select>
                      <input
                        type="number"
                        min="1"
                        max="365"
                        className={inputCls}
                        value={r.days ?? ''}
                        placeholder="—"
                        onChange={(e) => set(i, { days: e.target.value === '' ? undefined : e.target.value })}
                        aria-label="Usual days in this status"
                        title="After this many days in this status, the application shows as overdue"
                      />
                      <label className="flex items-center justify-center gap-1.5 text-xs text-slate-600" title="Send the customer a WhatsApp message when the application reaches this status">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-slate-300 text-navy-700"
                          checked={r.notify !== false}
                          onChange={(e) => set(i, { notify: e.target.checked ? undefined : false })}
                        />
                        <span className="md:hidden">WhatsApp the customer</span>
                      </label>
                      <div className="flex items-center justify-end gap-0.5">
                        <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30" aria-label="Move up"><FiArrowUp className="h-4 w-4" /></button>
                        <button type="button" onClick={() => move(i, 1)} disabled={i === rows.length - 1} className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30" aria-label="Move down"><FiArrowDown className="h-4 w-4" /></button>
                        <button type="button" onClick={() => remove(i)} disabled={rows.length <= 1} className="rounded p-1.5 text-rose-500 hover:bg-rose-50 disabled:opacity-30" aria-label="Remove"><FiTrash2 className="h-4 w-4" /></button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <button type="button" onClick={add} className="inline-flex items-center gap-1 text-sm font-medium text-navy-700 hover:underline">
                <FiPlus className="h-4 w-4" /> Add status
              </button>
              <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                <p className="mb-1 font-semibold text-slate-700">Stages</p>
                <ul className="grid gap-1 sm:grid-cols-2">
                  {STAGES.map((s) => (
                    <li key={s} className="flex items-start gap-1.5">
                      <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${stageStyle(s).dot}`} />
                      <span><b>{STAGE_LABELS[s]}</b>: {STAGE_HINTS[s]}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2">Order matters: the progress bar follows the Pending and In progress statuses from top to bottom. Renaming a status keeps the applications that are in it.</p>
              </div>
            </>
          )}
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={saving} className="rounded-xl bg-navy-700 px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}
