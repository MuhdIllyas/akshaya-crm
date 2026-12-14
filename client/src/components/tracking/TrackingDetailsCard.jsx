// An application's tracking details (date of birth, file number…), with an edit form.
// mode="card": all fields, read view with an Edit button (tracking page, phone).
// mode="missing": an amber box asking only for the required details still empty;
// the status can't change until they are filled.

import React, { useEffect, useState } from 'react';
import { FiAlertTriangle, FiClipboard, FiEdit2 } from 'react-icons/fi';
import TrackingFieldsInputs from './TrackingFieldsInputs';
import { displayValue, missingFields, valueOf } from '@/utils/trackingFields';

export default function TrackingDetailsCard({
  fields, values, onSave, canEdit = true, mode = 'card', variant = 'desk', idPrefix = 'td',
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(values || {});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const phone = variant === 'phone';

  // values is often rebuilt on every render, so compare by content
  const valuesKey = JSON.stringify(values || {});
  useEffect(() => { if (!editing) setDraft(JSON.parse(valuesKey)); }, [valuesKey, editing]);

  if (!fields?.length) return null;
  const missing = missingFields(fields, values);
  if (mode === 'missing' && !missing.length) return null;

  const shownFields = mode === 'missing' ? missing : fields;
  const open = mode === 'missing' || editing;

  const save = async (e) => {
    e.preventDefault();
    setError('');
    const still = missingFields(shownFields, draft);
    if (mode === 'missing' && still.length) {
      setError(`Enter ${still.map((f) => f.label).join(', ')}.`);
      return;
    }
    setSaving(true);
    try {
      const changed = {};
      for (const f of shownFields) if (valueOf(f, draft) !== valueOf(f, values)) changed[f.key] = valueOf(f, draft).trim();
      if (Object.keys(changed).length) await onSave(changed);
      setEditing(false);
    } catch (err) {
      setError(err.response?.data?.error || err.message);
    } finally {
      setSaving(false);
    }
  };

  const btn = phone
    ? 'min-h-[44px] rounded-lg px-4 text-sm font-semibold'
    : 'rounded-lg px-3 py-1.5 text-xs font-semibold';

  if (mode === 'missing') {
    return (
      <form onSubmit={save} className={`rounded-xl border border-amber-300 bg-amber-50 ${phone ? 'p-4' : 'p-3'}`}>
        <p className={`mb-2 flex items-start gap-1.5 font-semibold text-amber-900 ${phone ? 'text-sm' : 'text-xs'}`}>
          <FiAlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          Add {missing.length === 1 ? 'this detail' : 'these details'} before changing the status
        </p>
        {canEdit ? (
          <>
            <TrackingFieldsInputs fields={shownFields} values={draft} variant={variant} idPrefix={`${idPrefix}-m`}
              onChange={(k, v) => setDraft((d) => ({ ...d, [k]: v }))} />
            {error && <p className="mt-2 text-sm text-rose-700">{error}</p>}
            <div className="mt-3 flex justify-end">
              <button type="submit" disabled={saving} className={`${btn} bg-navy-700 text-white hover:bg-navy-800 disabled:opacity-60`}>
                {saving ? 'Saving…' : 'Save details'}
              </button>
            </div>
          </>
        ) : (
          <p className="text-sm text-amber-900">{missing.map((f) => f.label).join(', ')}</p>
        )}
      </form>
    );
  }

  return (
    <section className={phone ? '' : 'rounded-xl border border-gray-200 p-4'}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className={`flex items-center gap-1.5 font-bold text-gray-900 ${phone ? 'text-base' : 'text-sm'}`}>
          <FiClipboard className="h-4 w-4" /> Tracking details
        </h3>
        {canEdit && !open && (
          <button type="button" onClick={() => setEditing(true)} className={`inline-flex items-center gap-1 font-medium text-navy-700 hover:underline ${phone ? 'min-h-[44px] text-sm' : 'text-xs'}`}>
            <FiEdit2 className="h-3.5 w-3.5" /> Edit
          </button>
        )}
      </div>
      {open ? (
        <form onSubmit={save} className="space-y-3">
          <TrackingFieldsInputs fields={fields} values={draft} variant={variant} idPrefix={idPrefix}
            onChange={(k, v) => setDraft((d) => ({ ...d, [k]: v }))} />
          {error && <p className="text-sm text-rose-700">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setEditing(false); setError(''); }} className={`${btn} border border-gray-200 text-gray-700 hover:bg-gray-50`}>Cancel</button>
            <button type="submit" disabled={saving} className={`${btn} bg-navy-700 text-white hover:bg-navy-800 disabled:opacity-60`}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      ) : (
        <dl className={`divide-y divide-gray-100 ${phone ? 'text-base' : 'text-sm'}`}>
          {fields.map((f) => {
            const v = valueOf(f, values);
            return (
              <div key={f.key} className="flex justify-between gap-4 py-1.5">
                <dt className="text-gray-500">{f.label}</dt>
                <dd className={`text-right font-medium ${v ? 'text-gray-900' : f.required ? 'text-amber-700' : 'text-gray-400'}`}>
                  {v ? displayValue(f, v) : f.required ? 'Needed' : 'Not added'}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}
