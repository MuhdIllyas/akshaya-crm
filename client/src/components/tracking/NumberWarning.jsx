// Under an application number being typed: says when it doesn't look like the numbers the
// service's portal uses. Only a warning; the entry can still be saved.

import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { FiAlertTriangle } from 'react-icons/fi';

export default function NumberWarning({ serviceId, subcategoryId, number, phone = false }) {
  const [warning, setWarning] = useState(null);
  const n = String(number || '').trim();

  useEffect(() => {
    setWarning(null);
    if (!serviceId || !n) return undefined;
    let off = false;
    // Wait until typing stops: every number is wrong while it is half typed
    const t = setTimeout(() => {
      axios.post(
        `${import.meta.env.VITE_API_URL}/api/portal-agents/number-check`,
        { serviceId: Number(serviceId), subcategoryId: Number(subcategoryId) || null, number: n },
        { headers: { Authorization: `Bearer ${localStorage.getItem('token')?.trim()}` } }
      )
        .then((r) => { if (!off) setWarning(r.data?.warning || null); })
        .catch(() => { /* a missed warning never stops an entry */ });
    }, 900);
    return () => { off = true; clearTimeout(t); };
  }, [serviceId, subcategoryId, n]);

  return (
    <div aria-live="polite">
      {warning && (
        <p className={`mt-2 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900 ${phone ? 'text-sm' : 'text-xs'}`}>
          <FiAlertTriangle className="mt-0.5 shrink-0" aria-hidden="true" /> {warning}
        </p>
      )}
    </div>
  );
}
