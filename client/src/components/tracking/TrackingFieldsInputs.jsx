// Inputs for a service's tracking fields (date of birth, file number…).
// Used at service entry (desk and phone) and on the tracking pages.

import React from 'react';
import { valueOf } from '@/utils/trackingFields';

const deskInput =
  'w-full px-3 py-2 text-base sm:text-xs border rounded-md focus:ring-2 focus:ring-navy-500/30 bg-white shadow-sm';
const phoneInput =
  'min-h-[48px] w-full rounded-lg border bg-white px-3 text-base focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30';

/**
 * fields: resolved field list.  values: { key: value } (application_number included).
 * onChange(key, value).  requiredNow: 'entry' marks only entry fields as required,
 * 'tracking' marks all required ones.  highlight: keys to outline in red.
 * variant: 'desk' (small) or 'phone' (large touch targets).
 */
export default function TrackingFieldsInputs({
  fields, values, onChange, requiredNow = 'tracking', highlight = [], variant = 'desk', idPrefix = 'tf',
}) {
  if (!fields?.length) return null;
  const phone = variant === 'phone';
  const base = phone ? phoneInput : deskInput;
  const labelCls = phone
    ? 'mb-1 block text-sm font-semibold text-slate-800'
    : 'block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wide';

  return (
    <div className={phone ? 'space-y-4' : 'grid grid-cols-1 gap-3 sm:grid-cols-2'}>
      {fields.map((f) => {
        const id = `${idPrefix}-${f.key}`;
        const required = requiredNow === 'entry' ? f.required === 'entry' : !!f.required;
        const bad = highlight.includes(f.key);
        const cls = `${base} ${bad ? 'border-rose-400 ring-1 ring-rose-300' : phone ? 'border-slate-400' : 'border-slate-300'}`;
        const v = valueOf(f, values);
        const set = (e) => onChange(f.key, e.target.value);
        return (
          <div key={f.key}>
            <label htmlFor={id} className={labelCls}>
              {f.label}
              {required ? <span className="text-rose-600"> *</span> : null}
              {!required && f.required === 'tracking' && (
                <span className="ml-1 font-normal normal-case tracking-normal text-slate-400">(needed before tracking)</span>
              )}
            </label>
            {f.type === 'select' ? (
              <select id={id} value={v} onChange={set} className={cls} required={required}>
                <option value="">Choose…</option>
                {(f.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <input
                id={id}
                type={f.type === 'date' ? 'date' : f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : 'text'}
                inputMode={f.type === 'number' ? 'decimal' : f.type === 'phone' ? 'tel' : undefined}
                value={v}
                onChange={set}
                className={cls}
                required={required}
                maxLength={200}
                autoComplete="off"
              />
            )}
            {f.hint && <p className={`mt-1 ${phone ? 'text-sm' : 'text-[11px]'} text-slate-500`}>{f.hint}</p>}
          </div>
        );
      })}
    </div>
  );
}
