// What the portal agents and automatic tasks can't finish by themselves, person by person (admins,
// and supervisors for their centre). Admins get a notification about it every Monday; the page
// itself always shows how things are now. With `mine` it is the "My checks" tab of Service Tracking:
// the signed-in person's own applications only, with nothing about anyone else.

import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { toast } from 'react-toastify';
import { FiCheckCircle, FiChevronDown, FiDownload, FiRefreshCw, FiSearch, FiX } from 'react-icons/fi';
import CheckRoundButton from '@/components/tracking/CheckRound';
import AgentsStartDate from '@/components/tracking/AgentsStartDate';
import TrackingTabs from '@/components/tracking/TrackingTabs';
import StaffName from '@/components/staff/StaffName';
import { loadStaffDirectory, taskContext } from '@/components/staff/staffDirectory';
import ChatAvatar from '@/components/chat/ChatAvatar';
import { getAvatarUrl } from '@/components/chat/chatUtils';

const KINDS = [
  { key: 'unchecked', label: 'Not checked for a week', one: 'Not checked', color: '#3b6ea5', hint: 'Open applications nobody has looked up on the portal for 7 days or more' },
  { key: 'stuck', label: 'Stuck', one: 'Stuck', color: '#d97706', hint: 'In the same status for longer than it usually takes' },
  { key: 'numbers', label: 'Missing numbers', one: 'Missing number', color: '#7c5cbf', hint: 'Nobody can check these without a usable number' },
  { key: 'tasks', label: 'Overdue tasks', one: 'Overdue task', color: '#0f9f8f', hint: 'Automatic tasks past their due date' },
];
const KIND = Object.fromEntries(KINDS.map((k) => [k.key, k]));
const AGES = { a: ['1 to 14 days', 0, 14], b: ['15 to 30 days', 15, 30], c: ['31 to 90 days', 31, 90], d: ['Over 90 days', 91, Infinity] };
const NO_FILTERS = { q: '', kind: '', portal: '', age: '' };
const FIRST = 5;
const MORE = 20;
const MINE_FIRST = 20;

const sum = (c) => Object.values(c.counts).reduce((a, b) => a + b, 0);
const days = (n) => `${n} day${n === 1 ? '' : 's'}`;
const box = 'rounded-2xl border border-slate-200 bg-white';
const control = 'min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900 focus:border-navy-500 focus:outline-none focus:ring-2 focus:ring-navy-200 sm:text-sm';
const button = 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50';

// What "Message about…" attaches to the chat: the application's card, or the task's
const contextOf = (r) =>
  r.taskId
    ? taskContext({ id: r.taskId, title: r.customer, conversation_id: r.conversationId })
    : { type: 'tracking', id: r.trackingId, label: [`TR-${r.trackingId}`, r.customer, r.service].filter(Boolean).join(' · '), short: `TR-${r.trackingId}` };

const Kind = ({ kind }) => (
  <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm text-slate-700">
    <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: KIND[kind].color }} aria-hidden="true" />
    {KIND[kind].one}
  </span>
);

const OpenLink = ({ r, mine }) =>
  r.trackingId ? (
    <Link to={`/dashboard/staff/track_service/${r.trackingId}`} aria-label={`Open ${r.customer || 'application'}`} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-navy-700 hover:underline">
      Open
    </Link>
  ) : mine ? (
    <Link to="/dashboard/staff/tasks" aria-label={`Open the task ${r.customer}`} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-navy-700 hover:underline">
      My tasks
    </Link>
  ) : null;

const Rows = ({ rows, mine }) => (
  <>
    <div className="hidden overflow-x-auto rounded-xl border border-slate-200 xl:block">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
          <tr>
            <th scope="col" className="w-[22%] px-4 py-2.5">Customer</th>
            <th scope="col" className="w-[20%] px-4 py-2.5">Application</th>
            <th scope="col" className="px-4 py-2.5">Problem</th>
            <th scope="col" className="px-4 py-2.5">What happened</th>
            <th scope="col" className="px-4 py-2.5 text-right">Waiting</th>
            {!mine && <th scope="col" className="px-4 py-2.5">Staff</th>}
            <th scope="col" className="px-4 py-2.5"><span className="sr-only">Open</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row" className="px-4 py-2.5 font-normal">
                <p className="break-words font-medium text-slate-900">{r.customer || 'Customer'}</p>
                {r.trackingId && <p className="text-xs text-slate-500">TR-{r.trackingId}</p>}
              </th>
              <td className="px-4 py-2.5 text-slate-700">
                <p>{r.service || '—'}</p>
                {r.number && <p className="break-all text-xs text-slate-500">{r.number}</p>}
              </td>
              <td className="px-4 py-2.5"><Kind kind={r.kind} /></td>
              <td className="px-4 py-2.5 text-slate-600"><p className="break-words">{r.detail}</p></td>
              <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums text-slate-900">{days(r.days)}</td>
              {!mine && <td className="max-w-[170px] px-4 py-2.5 font-medium text-slate-900"><StaffName id={r.staffId} name={r.staff} context={contextOf(r)} showBadges={false} /></td>}
              <td className="whitespace-nowrap px-4 py-1 text-right"><OpenLink r={r} mine={mine} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>

    <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 xl:hidden">
      {rows.map((r) => (
        <li key={r.key} className="px-3 py-3">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 break-words text-sm font-medium text-slate-900">{r.customer || 'Customer'}</p>
            <p className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{days(r.days)}</p>
          </div>
          <p className="mt-0.5 break-words text-xs text-slate-500">{[r.service, r.trackingId && `TR-${r.trackingId}`, r.number].filter(Boolean).join(' · ')}</p>
          <div className="mt-1.5"><Kind kind={r.kind} /></div>
          <p className="mt-0.5 break-words text-sm text-slate-600">{r.detail}</p>
          <div className={`mt-1 flex items-center gap-3 text-sm font-medium text-slate-900 ${mine ? 'justify-end' : 'justify-between'}`}>
            {!mine && <StaffName id={r.staffId} name={r.staff} context={contextOf(r)} showBadges={false} className="min-h-[44px]" />}
            <OpenLink r={r} mine={mine} />
          </div>
        </li>
      ))}
    </ul>
  </>
);

/** The oldest few, and the rest on request. */
const OldestFirst = ({ rows, first = FIRST, mine }) => {
  const [shown, setShown] = useState(first);
  return (
    <>
      <Rows rows={rows.slice(0, shown)} mine={mine} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          {rows.length > shown ? `Showing the ${shown} oldest of ${rows.length}` : `${rows.length} in all`}
        </p>
        {rows.length > shown && <button type="button" onClick={() => setShown((n) => n + MORE)} className={button}>Show more</button>}
      </div>
    </>
  );
};

const Person = ({ p, most, photo, open, onToggle }) => {
  const panel = `as-person-${p.key}`;
  return (
    <li className={box}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 p-3 md:p-4 xl:gap-x-4 xl:grid-cols-[auto_11rem_minmax(0,1fr)_5rem_6.5rem_auto]">
        <ChatAvatar name={p.name} photo={photo} size="md" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900"><StaffName id={p.id} name={p.name} /></p>
          <p className="mt-0.5 text-xs text-slate-500">{p.id ? `${p.checks} check${p.checks === 1 ? '' : 's'} this week` : 'No active staff member'}</p>
        </div>
        <div className="order-last col-span-3 min-w-0 xl:order-none xl:col-span-1">
          <div className="flex gap-0.5" aria-hidden="true">
            {p.parts.map((k) => (
              <span key={k.key} title={`${k.one}: ${k.n}`} className="h-3.5 rounded-[3px]" style={{ background: k.color, width: `${(k.n / most) * 100}%`, minWidth: 4 }} />
            ))}
          </div>
          <p className="mt-1.5 text-xs text-slate-600">{p.parts.map((k) => `${k.n} ${k.one.toLowerCase()}`).join(' · ')}</p>
        </div>
        <p className="hidden text-right xl:block">
          <span className="block text-xl font-bold leading-tight tabular-nums text-slate-900">{p.rows.length}</span>
          <span className="text-xs text-slate-500">waiting</span>
        </p>
        <p className="hidden text-right xl:block">
          <span className="block text-xl font-bold leading-tight tabular-nums text-slate-900">{days(p.rows[0].days)}</span>
          <span className="text-xs text-slate-500">oldest</span>
        </p>
        <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={panel} aria-label={`${open ? 'Hide' : 'Show'} ${p.name}'s applications`} className={button}>
          <span className="tabular-nums xl:hidden">{p.rows.length}</span>
          <span className="hidden xl:inline">{open ? 'Hide' : 'Show'}</span>
          <FiChevronDown className={`h-4 w-4 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      </div>
      {open && (
        <div id={panel} className="px-3 pb-3 md:px-4 md:pb-4">
          <OldestFirst rows={p.rows} />
        </div>
      )}
    </li>
  );
};

export default function AgentSummary({ mine = false }) {
  const [centres, setCentres] = useState(null);
  const [start, setStart] = useState(null); // the day the agents started
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [centreId, setCentreId] = useState(null);
  const [reload, setReload] = useState(0);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [open, setOpen] = useState(undefined); // undefined: nobody chosen yet, so the first one is open
  const [staff, setStaff] = useState(new Map());

  useEffect(() => {
    let off = false;
    setError('');
    setLoading(true);
    axios.get(`${import.meta.env.VITE_API_URL}/api/portal-agents/${mine ? 'my-summary' : 'summary'}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('token')?.trim()}` },
    })
      .then((r) => {
        if (off) return;
        const list = mine ? [{ ...r.data, id: 'mine' }] : r.data.centres || [];
        setCentres(list);
        if (!mine) setStart({ date: r.data.startDate, canChange: r.data.canSetStart });
        const most = [...list].sort((a, b) => sum(b) - sum(a))[0];
        setCentreId((id) => (list.some((c) => c.id === id) ? id : most?.id ?? null));
      })
      .catch((e) => { if (!off) setError(e.response?.data?.error || mine ? 'Could not load your checks' : 'Could not load the summary'); })
      .finally(() => { if (!off) setLoading(false); });
    return () => { off = true; };
  }, [reload, mine]);

  useEffect(() => {
    if (mine) return undefined;
    let off = false;
    loadStaffDirectory().then((m) => { if (!off) setStaff(m); });
    return () => { off = true; };
  }, [mine]);

  const set = (patch) => setFilters((f) => ({ ...f, ...patch }));
  const filtered = Object.values(filters).some((v) => v.trim());

  const centre = centres?.find((c) => c.id === centreId);
  const all = useMemo(
    () => (centre ? KINDS.flatMap((k) => (centre.lists[k.key] || []).map((r) => ({ ...r, kind: k.key, key: `${k.key}-${r.taskId || r.trackingId}` }))) : []),
    [centre]
  );
  const portals = useMemo(() => [...new Map(all.filter((r) => r.portal).map((r) => [r.portal, r.portalLabel || r.portal]))].sort((a, b) => a[1].localeCompare(b[1])), [all]);

  // Everything but the problem filter, so the four totals stay useful while one of them is picked
  const matching = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    const age = AGES[filters.age];
    return all.filter((r) =>
      (!filters.portal || (filters.portal === 'none' ? !r.portal : r.portal === filters.portal)) &&
      (!age || (r.days >= age[1] && r.days <= age[2])) &&
      (!q || [r.customer, r.number, r.service, !mine && r.staff, r.trackingId && `TR-${r.trackingId}`].filter(Boolean).join(' ').toLowerCase().includes(q)));
  }, [all, mine, filters.q, filters.portal, filters.age]);
  const rows = useMemo(() => (filters.kind ? matching.filter((r) => r.kind === filters.kind) : matching), [matching, filters.kind]);

  const people = useMemo(() => {
    const map = new Map();
    rows.forEach((r) => {
      const key = r.staffId ?? 'nobody';
      if (!map.has(key)) map.set(key, { key, id: r.staffId ?? null, name: r.staffId ? r.staff : 'Nobody', checks: centre.checksByStaff?.[r.staffId] || 0, rows: [] });
      map.get(key).rows.push(r);
    });
    return [...map.values()]
      .map((p) => ({
        ...p,
        rows: [...p.rows].sort((a, b) => b.days - a.days),
        parts: KINDS.map((k) => ({ ...k, n: p.rows.filter((r) => r.kind === k.key).length })).filter((k) => k.n),
      }))
      .sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name));
  }, [rows, centre]);
  const most = people[0]?.rows.length || 1;
  // null: closed by hand. Otherwise the chosen person, or the first one while they're filtered out
  const openKey = open === null ? null : (people.find((p) => p.key === open) || people[0])?.key;

  const exportExcel = () => {
    const sheet = XLSX.utils.json_to_sheet(people.flatMap((p) => p.rows.map((r) => ({
      ...(mine ? {} : { Staff: p.name }), Customer: r.customer || '', Application: r.trackingId ? `TR-${r.trackingId}` : '', Service: r.service || '', Number: r.number || '',
      Portal: r.portalLabel || '', Problem: KIND[r.kind].one, 'What happened': r.detail, 'Days waiting': r.days,
    }))));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, mine ? 'My checks' : 'Agent summary');
    XLSX.writeFile(book, `${mine ? 'My_Checks' : 'Agent_Summary'}_${new Date().toLocaleDateString('en-CA')}.xlsx`);
    toast.success('Excel file saved');
  };

  return (
    <div className="min-h-screen md:bg-gradient-to-br md:from-gray-50 md:to-indigo-50 md:p-6">
      <div className="w-full space-y-4">
        {mine && <TrackingTabs active="checks" waiting={all.length} className="hidden md:flex" />}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="sr-only text-2xl font-bold text-slate-900 md:not-sr-only md:text-3xl">{/* the phone's top bar has it */}{mine ? 'My Checks' : 'Agent Summary'}</h1>
            <p className="mt-1 text-sm text-slate-500">
              {mine ? 'Your applications that need something from you.' : 'Who has applications waiting, and what to ask them about.'}
              {centre ? ` ${mine ? 'You did ' : ''}${centre.checksThisWeek} portal check${centre.checksThisWeek === 1 ? '' : 's'} in the last 7 days.` : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {mine && <CheckRoundButton refreshKey={reload} onDone={() => setReload((n) => n + 1)} className="min-h-[44px] rounded-xl px-4" />}
            <button type="button" onClick={exportExcel} disabled={!rows.length} className={`${button} disabled:cursor-not-allowed disabled:opacity-50`}>
              <FiDownload className="h-4 w-4" aria-hidden="true" /> Export
            </button>
            <button type="button" onClick={() => setReload((n) => n + 1)} disabled={loading} className={`${button} disabled:opacity-60`}>
              <FiRefreshCw className={`h-4 w-4 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" /> Refresh
            </button>
          </div>
        </div>

        {start && <AgentsStartDate {...start} onSaved={() => setReload((n) => n + 1)} />}

        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
        {!centres && !error && (
          <div className="animate-pulse space-y-4" aria-label="Loading">
            <div className="h-24 rounded-2xl bg-white" />
            <div className="h-96 rounded-2xl bg-white" />
          </div>
        )}
        {centres && !centre && <p className="text-sm text-slate-500">No centre to show.</p>}

        {centre && (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {KINDS.map((k) => {
                const on = filters.kind === k.key;
                return (
                  <button
                    key={k.key}
                    type="button"
                    title={k.hint}
                    aria-pressed={on}
                    onClick={() => set({ kind: on ? '' : k.key })}
                    className={`rounded-2xl border bg-white p-4 text-left transition-colors ${on ? 'border-navy-700 ring-1 ring-navy-700' : 'border-slate-200 hover:border-slate-300'}`}
                  >
                    <span className="flex items-center gap-2 text-sm text-slate-600">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: k.color }} aria-hidden="true" /> {k.label}
                    </span>
                    <span className="mt-1 block text-2xl font-bold tabular-nums text-slate-900">{matching.filter((r) => r.kind === k.key).length}</span>
                  </button>
                );
              })}
            </div>

            <div className={`${box} grid grid-cols-2 items-end gap-3 p-3 md:flex md:flex-wrap md:p-4`}>
              {centres.length > 1 && (
                <div className="col-span-2 min-w-0 md:flex-[1_1_180px]">
                  <label htmlFor="as-centre" className="mb-1 block text-xs font-medium text-slate-600">Centre</label>
                  <select id="as-centre" value={centreId} onChange={(e) => { setCentreId(Number(e.target.value)); setFilters(NO_FILTERS); setOpen(undefined); }} className={control}>
                    {centres.map((c) => <option key={c.id} value={c.id}>{c.name} ({sum(c)})</option>)}
                  </select>
                </div>
              )}
              <div className="col-span-2 min-w-0 md:flex-[2_1_220px]">
                <label htmlFor="as-search" className="mb-1 block text-xs font-medium text-slate-600">Search</label>
                <div className="relative">
                  <FiSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <input id="as-search" type="search" value={filters.q} onChange={(e) => set({ q: e.target.value })} placeholder={mine ? 'Customer, number or TR' : 'Staff, customer, number or TR'} className={`${control} pl-9`} />
                </div>
              </div>
              <div className="hidden min-w-0 flex-[1_1_140px] md:block">{/* on a phone the totals above do this */}
                <label htmlFor="as-kind" className="mb-1 block text-xs font-medium text-slate-600">Problem</label>
                <select id="as-kind" value={filters.kind} onChange={(e) => set({ kind: e.target.value })} className={control}>
                  <option value="">All problems</option>
                  {KINDS.map((k) => <option key={k.key} value={k.key}>{k.one}</option>)}
                </select>
              </div>
              <div className="min-w-0 md:flex-[1_1_140px]">
                <label htmlFor="as-portal" className="mb-1 block text-xs font-medium text-slate-600">Portal</label>
                <select id="as-portal" value={filters.portal} onChange={(e) => set({ portal: e.target.value })} className={control}>
                  <option value="">All portals</option>
                  {portals.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  {all.some((r) => !r.portal) && <option value="none">Other services</option>}
                </select>
              </div>
              <div className="min-w-0 md:flex-[1_1_140px]">
                <label htmlFor="as-age" className="mb-1 block text-xs font-medium text-slate-600">Waiting</label>
                <select id="as-age" value={filters.age} onChange={(e) => set({ age: e.target.value })} className={control}>
                  <option value="">Any time</option>
                  {Object.entries(AGES).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </div>
              {filtered && (
                <button type="button" onClick={() => setFilters(NO_FILTERS)} className={`${button} col-span-2`}><FiX className="h-4 w-4" aria-hidden="true" /> Clear</button>
              )}
            </div>

            <p className="sr-only" aria-live="polite">{rows.length} waiting{mine ? '' : `, ${people.length} staff`}</p>
            {people.length === 0 ? (
              <p className={`${box} flex items-center gap-2 px-4 py-8 text-sm text-slate-600`}>
                <FiCheckCircle className="text-emerald-500" aria-hidden="true" /> {filtered ? 'Nothing matches these filters.' : 'Nothing is waiting.'}
              </p>
            ) : mine ? (
              <div className={`${box} p-3 md:p-4`}>
                <OldestFirst key={JSON.stringify(filters)} rows={people[0].rows} first={MINE_FIRST} mine />
              </div>
            ) : (
              <ul className="space-y-3">
                {people.map((p) => (
                  <Person
                    key={p.key}
                    p={p}
                    most={most}
                    photo={getAvatarUrl(staff.get(String(p.id))?.photo)}
                    open={openKey === p.key}
                    onToggle={() => setOpen(openKey === p.key ? null : p.key)}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
