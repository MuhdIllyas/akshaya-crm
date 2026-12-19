// Service Management: which government portal Sahayi checks this service's applications on.
// A type (sub-category) follows its service unless it has a portal of its own ("none" = not checked).

import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { toast } from 'react-toastify';
import { FiGlobe } from 'react-icons/fi';

const api = axios.create({ baseURL: `${import.meta.env.VITE_API_URL}/api/portal-agents` });
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token')?.trim();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

let portalsCache = null;

export default function PortalSection({ service, subcategory = null, canEdit, onSaved }) {
  const [portals, setPortals] = useState(portalsCache || []);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (portalsCache) return;
    api.get('/portals').then((r) => { portalsCache = r.data.portals || []; setPortals(portalsCache); }).catch(() => {});
  }, []);

  const current = (subcategory ? subcategory.portal : service.portal) || '';
  const inherited = portals.find((p) => p.key === service.portal)?.label;
  const chosen = portals.find((p) => p.key === current);
  const label = chosen?.label;
  const linkOnly = chosen?.kind === 'link';

  const change = async (e) => {
    const portal = e.target.value || null;
    setSaving(true);
    try {
      await api.put(subcategory ? `/services/${service.id}/types/${subcategory.id}` : `/services/${service.id}`, { portal });
      const p = portals.find((x) => x.key === portal);
      toast.success(subcategory && !portal ? 'Same as the service now'
        : !p ? 'Portal checks turned off'
        : p.kind === 'link' ? `Applications get an "Open on ${p.label}" button`
          : `Applications will be checked on ${p.label}`);
      onSaved?.();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section>
      <h3 className={`mb-2 flex items-center gap-1.5 font-semibold uppercase tracking-wide text-slate-500 ${subcategory ? 'text-[11px]' : 'text-xs'}`}>
        <FiGlobe /> Portal check
      </h3>
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={current}
            aria-label={`Portal check for ${subcategory?.name || service.name}`}
            onChange={change}
            disabled={saving}
            className="w-full max-w-xs rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 focus:border-navy-500 focus:outline-none focus:ring-2 focus:ring-navy-500/20"
          >
            {subcategory
              ? <><option value="">Same as the service ({inherited || 'not checked'})</option>{(service.portal || current === 'none') && <option value="none">Not checked on a portal</option>}</>
              : <option value="">Not checked on a portal</option>}
            {portals.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
          {current && current !== 'none' && (
            <p className="text-xs text-slate-500">
              {linkOnly
                ? `Not checked automatically (${label} needs a person to open it). Each application gets an "Open on ${label}" button that shows its status there.`
                : current === 'passport'
                  ? 'Checked daily once an application has its file number and date of birth. The status moves forward by itself, and the customer gets a message when the passport is dispatched.'
                  : 'Checked daily by application number. Approved: completed, and the customer gets the message. Returned: resubmit, and staff get a task.'}
            </p>
          )}
        </div>
      ) : (
        <p className="text-sm text-slate-600">
          {subcategory && !current ? 'Same as the service' : !label ? 'Not checked on a portal' : linkOnly ? `"Open on ${label}" button on each application` : `Checked daily on ${label}`}
        </p>
      )}
    </section>
  );
}
