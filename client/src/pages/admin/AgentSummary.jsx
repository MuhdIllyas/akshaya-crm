// What the portal agents and automatic tasks can't finish by themselves, per centre. Admins get a
// notification about it every Monday; the page itself always shows how things are now.

import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { FiCheckCircle, FiRefreshCw } from 'react-icons/fi';

const GROUPS = [
  { key: 'unchecked', label: 'Not checked for a week', hint: 'Open applications nobody has looked up on the portal for 7 days or more.' },
  { key: 'stuck', label: 'Stuck', hint: 'In the same status for longer than it usually takes.' },
  { key: 'numbers', label: 'Missing numbers', hint: 'Nobody can check these without a usable number.' },
  { key: 'tasks', label: 'Overdue tasks', hint: 'Automatic tasks past their due date.' },
];

const sum = (c) => Object.values(c.counts).reduce((a, b) => a + b, 0);

export default function AgentSummary() {
  const [centres, setCentres] = useState(null);
  const [error, setError] = useState('');
  const [centreId, setCentreId] = useState(null);
  const [group, setGroup] = useState('unchecked');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let off = false;
    setError('');
    axios.get(`${import.meta.env.VITE_API_URL}/api/portal-agents/summary`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('token')?.trim()}` },
    })
      .then((r) => {
        if (off) return;
        const list = r.data.centres || [];
        setCentres(list);
        const most = [...list].sort((a, b) => sum(b) - sum(a))[0];
        setCentreId((id) => (list.some((c) => c.id === id) ? id : most?.id ?? null));
      })
      .catch((e) => { if (!off) setError(e.response?.data?.error || 'Could not load the summary'); });
    return () => { off = true; };
  }, [reload]);

  const centre = centres?.find((c) => c.id === centreId);
  const meta = GROUPS.find((g) => g.key === group);
  const rows = centre?.lists[group] || [];
  const byStaff = Object.entries(rows.reduce((m, r) => ({ ...m, [r.staff]: (m[r.staff] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Agent summary</h1>
          <p className="mt-0.5 max-w-2xl text-sm text-slate-500">
            Applications and automatic tasks that need a person. You get a notification about this on Monday mornings.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setReload((n) => n + 1)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <FiRefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>

      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
      {!centres && !error && <div className="h-64 animate-pulse rounded-xl bg-slate-100" />}
      {centres && !centre && <p className="text-sm text-slate-500">No centre to show.</p>}

      {centre && (
        <>
          {centres.length > 1 && (
            <div>
              <label htmlFor="as-centre" className="mb-1 block text-sm font-medium text-slate-700">Centre</label>
              <select
                id="as-centre"
                value={centreId}
                onChange={(e) => setCentreId(Number(e.target.value))}
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-base sm:w-80 sm:text-sm"
              >
                {centres.map((c) => <option key={c.id} value={c.id}>{c.name} ({sum(c)})</option>)}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {GROUPS.map((g) => (
              <button
                key={g.key}
                type="button"
                aria-pressed={group === g.key}
                onClick={() => setGroup(g.key)}
                className={`rounded-xl border bg-white p-4 text-left transition ${group === g.key ? 'border-navy-700 ring-1 ring-navy-700' : 'border-slate-200 hover:border-slate-300'}`}
              >
                <span className="block text-2xl font-semibold tabular-nums text-slate-900">{centre.counts[g.key]}</span>
                <span className="mt-0.5 block text-sm text-slate-600">{g.label}</span>
              </button>
            ))}
          </div>

          <section aria-labelledby="as-list">
            <h2 id="as-list" className="text-base font-semibold text-slate-900">{meta.label}</h2>
            <p className="text-sm text-slate-500">{meta.hint}</p>
            {byStaff.length > 0 && <p className="mt-2 text-sm text-slate-600">{byStaff.map(([n, c]) => `${n}: ${c}`).join(' · ')}</p>}
            {rows.length === 0 ? (
              <p className="mt-4 flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-6 text-sm text-slate-600">
                <FiCheckCircle className="text-emerald-500" /> Nothing here.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                {rows.map((r) => (
                  <li key={r.taskId ? `t${r.taskId}` : r.trackingId} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium text-slate-900">{r.customer || 'Customer'}</p>
                      {r.service && <p className="text-xs text-slate-500">{r.service}</p>}
                      <p className="break-words text-xs text-slate-600">{r.detail} · {r.staff}</p>
                    </div>
                    {r.trackingId && (
                      <Link to={`/dashboard/staff/track_service/${r.trackingId}`} className="flex min-h-[44px] shrink-0 items-center text-sm font-semibold text-navy-700 hover:underline">
                        Open
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {centre.counts[group] > rows.length && (
              <p className="mt-2 text-xs text-slate-500">Showing the {rows.length} oldest of {centre.counts[group]}.</p>
            )}
          </section>
          <p className="text-sm text-slate-500">
            {centre.checksThisWeek} portal check{centre.checksThisWeek === 1 ? '' : 's'} in the last 7 days.
          </p>
        </>
      )}
    </div>
  );
}
