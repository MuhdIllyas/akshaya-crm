// The tracking details a service (or sub-category) asks for: date of birth, file number…
// Shown on Service Management with an editor. A sub-category's fields are added to
// its service's.

import React, { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { FiClipboard, FiEdit2, FiX, FiPlus, FiTrash2, FiArrowUp, FiArrowDown } from 'react-icons/fi';
import { saveTrackingFields } from '@/services/serviceService';
import {
  FIELD_TYPES, FIELD_TYPE_LABELS, REQUIRED_LABELS, REQUIRED_HINTS, APPLICATION_NUMBER,
} from '@/utils/trackingFields';

const inputCls =
  'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 focus:border-navy-500 focus:outline-none focus:ring-2 focus:ring-navy-500/20';

const hasList = (l) => Array.isArray(l) && l.length > 0;

export function FieldChips({ list }) {
  if (!hasList(list)) return <p className="text-xs text-slate-400">None</p>;
  return (
    <ul className="flex flex-wrap items-center gap-1.5">
      {list.map((f) => (
        <li
          key={f.key}
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${
            f.required ? 'border-navy-200 bg-navy-50 text-navy-800' : 'border-slate-200 bg-white text-slate-700'
          }`}
          title={`${FIELD_TYPE_LABELS[f.type] || 'Text'} · ${REQUIRED_LABELS[f.required || '']}${f.hint ? ` · ${f.hint}` : ''}`}
        >
          {f.label}
          {f.required === 'entry' && <span className="text-rose-600">*</span>}
          {f.required === 'tracking' && <span className="opacity-60">before tracking</span>}
        </li>
      ))}
    </ul>
  );
}

/**
 * service: the service row (tracking_fields may be null).
 * subcategory: set when this is a sub-category's list.
 */
export default function TrackingFieldsSection({ service, subcategory = null, canEdit = true, onSaved, compact = false }) {
  const [editing, setEditing] = useState(false);
  const own = subcategory ? subcategory.tracking_fields : service.tracking_fields;
  const fromService = subcategory && hasList(service.tracking_fields) ? service.tracking_fields : [];

  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className={`${compact ? 'text-[11px]' : 'text-xs'} flex items-center gap-1.5 font-semibold uppercase tracking-wide text-slate-500`}>
          <FiClipboard className="h-3.5 w-3.5" /> Tracking details
          {subcategory && fromService.length > 0 && (
            <span className="font-medium normal-case tracking-normal text-slate-400">· plus the service's {fromService.length}</span>
          )}
        </h3>
        {canEdit && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1 text-xs font-medium text-navy-700 hover:underline"
          >
            <FiEdit2 className="h-3.5 w-3.5" /> {hasList(own) ? 'Edit' : 'Add'}
          </button>
        )}
      </div>
      <FieldChips list={own} />
      {editing && (
        <TrackingFieldsEditor
          title={subcategory ? `${service.name} · ${subcategory.name}` : service.name}
          initial={hasList(own) ? own : []}
          fromService={fromService}
          onClose={() => setEditing(false)}
          onSave={async (list) => {
            await saveTrackingFields(service.id, subcategory?.id || null, list);
            toast.success('Tracking details saved');
            setEditing(false);
            onSaved?.();
          }}
        />
      )}
    </section>
  );
}

function TrackingFieldsEditor({ title, initial, fromService, onClose, onSave }) {
  const [rows, setRows] = useState(() =>
    initial.map((f) => ({ ...f, options: Array.isArray(f.options) ? f.options.join(', ') : '', required: f.required || '' }))
  );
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
  const add = () => setRows((r) => [...r, { label: '', type: 'text', required: '', options: '', hint: '' }]);
  const appNoTaken = (i) => rows.some((r, j) => j !== i && r.key === APPLICATION_NUMBER);
  const serviceHasAppNo = fromService.some((f) => f.key === APPLICATION_NUMBER);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const list = rows.map((r) => ({
      ...(r.key ? { key: r.key } : {}),
      label: (r.label || '').trim(),
      type: r.key === APPLICATION_NUMBER ? 'text' : r.type,
      required: r.required || null,
      ...(r.type === 'select' && r.key !== APPLICATION_NUMBER ? { options: r.options.split(',').map((o) => o.trim()).filter(Boolean) } : {}),
      ...(r.hint?.trim() ? { hint: r.hint.trim() } : {}),
    }));
    if (list.some((f) => !f.label)) return setError('Every field needs a name.');
    if (list.some((f) => f.type === 'select' && (f.options?.length || 0) < 2)) return setError('A choice field needs at least two choices, separated by commas.');
    setSaving(true);
    try {
      await onSave(list.length ? list : null);
    } catch (err) {
      setError(err.response?.data?.error || err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label={`Tracking details for ${title}`}>
      <form onSubmit={submit} className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-2xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Tracking details · {title}</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              What staff must note to follow the application up on the portal, e.g. date of birth or file number. Saved on each application.
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-slate-500 hover:bg-slate-100" aria-label="Close">
            <FiX className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {fromService.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="mb-1.5 text-xs font-semibold text-slate-600">From the service (asked for every sub-category)</p>
              <FieldChips list={fromService} />
              <p className="mt-1.5 text-[11px] text-slate-500">Fields below are added for this sub-category only.</p>
            </div>
          )}

          {rows.length === 0 && <p className="text-sm text-slate-500">No fields yet.</p>}
          <ul className="space-y-2">
            {rows.map((r, i) => {
              const isAppNo = r.key === APPLICATION_NUMBER;
              return (
                <li key={i} className="space-y-2 rounded-xl border border-slate-200 p-3">
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_120px_190px_88px]">
                    <input
                      className={inputCls}
                      value={r.label}
                      maxLength={60}
                      placeholder="e.g. Date of birth"
                      onChange={(e) => set(i, { label: e.target.value })}
                      aria-label="Field name"
                    />
                    <select
                      className={inputCls}
                      value={isAppNo ? 'text' : r.type}
                      disabled={isAppNo}
                      onChange={(e) => set(i, { type: e.target.value })}
                      aria-label="Type"
                    >
                      {FIELD_TYPES.map((t) => <option key={t} value={t}>{FIELD_TYPE_LABELS[t]}</option>)}
                    </select>
                    <select
                      className={inputCls}
                      value={r.required || ''}
                      onChange={(e) => set(i, { required: e.target.value })}
                      aria-label="Required"
                      title={REQUIRED_HINTS[r.required || '']}
                    >
                      {Object.entries(REQUIRED_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                    <div className="flex items-center justify-end gap-0.5">
                      <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30" aria-label="Move up"><FiArrowUp className="h-4 w-4" /></button>
                      <button type="button" onClick={() => move(i, 1)} disabled={i === rows.length - 1} className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30" aria-label="Move down"><FiArrowDown className="h-4 w-4" /></button>
                      <button type="button" onClick={() => remove(i)} className="rounded p-1.5 text-rose-500 hover:bg-rose-50" aria-label="Remove"><FiTrash2 className="h-4 w-4" /></button>
                    </div>
                  </div>
                  {r.type === 'select' && !isAppNo && (
                    <input
                      className={inputCls}
                      value={r.options}
                      placeholder="Choices, separated by commas: Normal, Tatkal"
                      onChange={(e) => set(i, { options: e.target.value })}
                      aria-label="Choices"
                    />
                  )}
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_auto]">
                    <input
                      className={inputCls}
                      value={r.hint || ''}
                      maxLength={120}
                      placeholder="Hint for staff (optional), e.g. Arrives by email after the PSK visit"
                      onChange={(e) => set(i, { hint: e.target.value })}
                      aria-label="Hint"
                    />
                    {!serviceHasAppNo && (
                      <label className="flex items-center gap-1.5 text-xs text-slate-600" title="Saved as the application's application number, so search finds it">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-slate-300 text-navy-700"
                          checked={isAppNo}
                          disabled={!isAppNo && appNoTaken(i)}
                          onChange={(e) => set(i, { key: e.target.checked ? APPLICATION_NUMBER : undefined })}
                        />
                        This is the application number
                      </label>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <button type="button" onClick={add} className="inline-flex items-center gap-1 text-sm font-medium text-navy-700 hover:underline">
            <FiPlus className="h-4 w-4" /> Add field
          </button>
          <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
            <ul className="space-y-1">
              {Object.entries(REQUIRED_LABELS).map(([v, l]) => (
                <li key={v}><b>{l}</b>: {REQUIRED_HINTS[v]}</li>
              ))}
            </ul>
            <p className="mt-2">Renaming a field keeps what was saved. Removing one hides it; the saved values stay on the applications.</p>
          </div>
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
