import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { FiArrowLeft, FiX, FiDatabase, FiCheck } from 'react-icons/fi';
import {
    LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend,
} from 'recharts';
import * as XLSX from 'xlsx';
import { toast } from 'react-toastify';
import BadgeIcon from '@/components/staff/badges/BadgeIcon';

// Staff A is blue, staff B orange, everywhere on this panel
const COLOR_A = '#2f6fb8';
const COLOR_B = '#cf6a0a';

const API = import.meta.env.VITE_API_URL;
const authHeaders = () => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${localStorage.getItem('token')}`,
});

const rupee = (n) => `${Number(n) < 0 ? '−' : ''}₹${Math.abs(Number(n || 0)).toLocaleString('en-IN')}`;
const hours = (h) => {
    if (h == null) return '—';
    if (h < 1) return 'under 1 h';
    if (h < 24) return `${h} h`;
    const d = Math.round((h / 24) * 10) / 10;
    return `${d} ${d === 1 ? 'day' : 'days'}`;
};
const shortDate = (ymd) => new Date(`${ymd}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

// [label, read value, format, higher is better?]
const METRICS = [
    ['Services completed', (s) => s.services_completed, (v) => v.toLocaleString('en-IN'), true],
    ['Service charges earned', (s) => s.service_charges, rupee, true],
    ['Billed to customers', (s) => s.revenue, rupee, true],
    ['Department charges', (s) => s.department_charges, rupee, null],
    ['Customers served', (s) => s.customers, (v) => v.toLocaleString('en-IN'), true],
    ['Service charge per service', (s) => s.avg_charge_per_service, rupee, true],
    ['Days worked', (s) => s.days_worked, (v) => `${v}`, true],
    ['Services per day worked', (s) => s.services_per_day, (v) => `${v}`, true],
    ['Service charges per day worked', (s) => s.service_charges_per_day, rupee, true],
    ['Typical time to complete', (s) => s.completion.median_hours, hours, false],
    ['Average time to complete', (s) => s.completion.avg_hours, hours, false],
    ['Late days', (s) => s.attendance.late_days, (v) => `${v}`, false],
    ['Absent days', (s) => s.attendance.absent, (v) => `${v}`, false],
];

const MetricRow = ({ label, a, b, format, higherBetter }) => {
    const va = a ?? null;
    const vb = b ?? null;
    const max = Math.max(Number(va) || 0, Number(vb) || 0) || 1;
    let better = null;
    if (higherBetter !== null && va != null && vb != null && va !== vb) {
        better = (higherBetter ? va > vb : va < vb) ? 'a' : 'b';
    }
    const bar = (v, color) => (
        <div className="h-2 bg-slate-100 rounded">
            {v != null && Number(v) > 0 && (
                <div className="h-2 rounded" style={{ width: `${Math.max((Number(v) / max) * 100, 2)}%`, backgroundColor: color }} />
            )}
        </div>
    );
    const cell = (v, color, side) => (
        <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm">
                <span className={`font-semibold ${better === side ? 'text-slate-900' : 'text-slate-700'}`}>{v == null ? '—' : format(v)}</span>
                {better === side && (
                    <span className="inline-flex items-center text-[11px] font-semibold text-slate-600">
                        <FiCheck className="h-3 w-3 mr-0.5" aria-hidden="true" />better
                    </span>
                )}
            </div>
            <div className="mt-1">{bar(v, color)}</div>
        </div>
    );
    return (
        <div className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-4 items-center py-2.5 border-b border-slate-100 last:border-0">
            <span className="text-sm text-slate-600">{label}</span>
            {cell(va, COLOR_A, 'a')}
            {cell(vb, COLOR_B, 'b')}
        </div>
    );
};

const StaffComparePanel = ({ onClose, period, fromDate, toDate, isSuperAdmin, onLogExport }) => {
    const [options, setOptions] = useState([]);
    const [catalogue, setCatalogue] = useState({});
    const [pick, setPick] = useState({ a: '', b: '' });
    const [result, setResult] = useState(null);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        fetch(`${API}/api/reports/staff-compare/options`, { headers: authHeaders() })
            .then((r) => (r.ok ? r.json() : []))
            .then((rows) => setOptions(Array.isArray(rows) ? rows : []))
            .catch(() => setOptions([]));
        fetch(`${API}/api/staffbadges/catalogue`, { headers: authHeaders() })
            .then((r) => (r.ok ? r.json() : { badges: [] }))
            .then((d) => setCatalogue(Object.fromEntries((d.badges || []).map((b) => [b.key, b]))))
            .catch(() => {});
    }, []);

    useEffect(() => {
        if (!pick.a || !pick.b || pick.a === pick.b) { setResult(null); return; }
        let cancelled = false;
        setLoading(true);
        fetch(`${API}/api/reports/staff-compare`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({ staffIds: [Number(pick.a), Number(pick.b)], period, fromDate, toDate }),
        })
            .then(async (r) => {
                const data = await r.json();
                if (!r.ok) throw new Error(data.error || 'Failed to compare');
                return data;
            })
            .then((data) => { if (!cancelled) setResult(data); })
            .catch((e) => { if (!cancelled) { setResult(null); toast.error(e.message); } })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [pick.a, pick.b, period, fromDate, toDate]);

    // Superadmin picks from every centre, grouped by centre
    const groups = useMemo(() => {
        const map = new Map();
        options.forEach((o) => {
            const key = o.centre_name || 'No centre';
            if (!map.has(key)) map.set(key, []);
            map.get(key).push(o);
        });
        return [...map.entries()];
    }, [options]);

    const [A, B] = result?.staff || [];

    const dailyMerged = useMemo(() => {
        if (!A || !B) return [];
        const byDate = new Map();
        A.daily.forEach((d) => byDate.set(d.date, { date: d.date, a: d.services, b: 0 }));
        B.daily.forEach((d) => byDate.set(d.date, { ...(byDate.get(d.date) || { date: d.date, a: 0 }), b: d.services }));
        return [...byDate.values()].sort((x, y) => x.date.localeCompare(y.date));
    }, [A, B]);

    const exportExcel = () => {
        if (!A || !B) return;
        const rows = METRICS.map(([label, read]) => ({ Measure: label, [A.name]: read(A) ?? '', [B.name]: read(B) ?? '' }));
        const top = [];
        for (let i = 0; i < 5; i++) {
            top.push({
                Rank: i + 1,
                [`${A.name} — service`]: A.top_services[i]?.service_name || '',
                [`${A.name} — count`]: A.top_services[i]?.count ?? '',
                [`${B.name} — service`]: B.top_services[i]?.service_name || '',
                [`${B.name} — count`]: B.top_services[i]?.count ?? '',
            });
        }
        const badges = [A, B].flatMap((s) => s.badges.map((b) => ({
            Staff: s.name, Badge: catalogue[b.key]?.name || b.key, Kind: b.kind, Period: `${b.period_type} of ${b.period_start}`, Detail: b.detail || '',
        })));
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Comparison');
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(top), 'Top services');
        if (badges.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(badges), 'Badges');
        const fileName = `Staff_Comparison_${A.name}_vs_${B.name}_${result.metadata.fromDate}_to_${result.metadata.toDate}.xlsx`.replace(/\s+/g, '_');
        XLSX.writeFile(wb, fileName);
        toast.success('Excel file downloaded');
        onLogExport?.(fileName);
    };

    const selectClass = 'w-full px-3 py-2.5 border border-slate-300 bg-white rounded-xl focus:outline-none focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500 text-sm';
    const renderSelect = (side, color, label) => (
        <label className="block">
            <span className="flex items-center text-xs font-semibold text-slate-600 mb-1.5">
                <span className="w-2.5 h-2.5 rounded-sm mr-1.5" style={{ backgroundColor: color }} />{label}
            </span>
            <select value={pick[side]} onChange={(e) => setPick((p) => ({ ...p, [side]: e.target.value }))} className={selectClass}>
                <option value="">Choose staff…</option>
                {isSuperAdmin
                    ? groups.map(([centre, list]) => (
                        <optgroup key={centre} label={centre}>
                            {list.map((o) => (
                                <option key={o.id} value={o.id} disabled={String(o.id) === pick[side === 'a' ? 'b' : 'a']}>
                                    {o.name} ({o.role}){o.status && o.status !== 'Active' ? ` · ${o.status}` : ''}
                                </option>
                            ))}
                        </optgroup>
                    ))
                    : options.map((o) => (
                        <option key={o.id} value={o.id} disabled={String(o.id) === pick[side === 'a' ? 'b' : 'a']}>
                            {o.name} ({o.role}){o.status && o.status !== 'Active' ? ` · ${o.status}` : ''}
                        </option>
                    ))}
            </select>
        </label>
    );

    const personHead = (s, color) => (
        <div className="min-w-0">
            <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: color }} />
                <span className="font-bold text-slate-900 truncate">{s.name}</span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 capitalize">{s.role} · {s.centre_name}</p>
        </div>
    );

    const badgeList = (s) => (
        <div className="min-w-0">
            <p className="text-xs text-slate-500 mb-2">
                {s.badges.length} in this period · {s.badge_totals.total} all time ({s.badge_totals.crowns} crowns)
            </p>
            {s.badges.length === 0 ? (
                <p className="text-sm text-slate-400">No badges in this period</p>
            ) : (
                <ul className="space-y-2">
                    {s.badges.slice(0, 12).map((b, i) => (
                        <li key={`${b.key}-${b.period_type}-${b.period_start}-${i}`} className="flex items-center gap-2">
                            <BadgeIcon badgeKey={b.key} kind={b.kind} periodType={b.period_type} size="sm" decorative />
                            <span className="min-w-0">
                                <span className="block text-sm font-medium text-slate-800 truncate">{catalogue[b.key]?.name || b.key}</span>
                                <span className="block text-xs text-slate-500 truncate">
                                    {b.kind === 'crown' ? (b.period_type === 'month' ? 'Monthly crown' : 'Weekly crown') : 'Milestone'}
                                    {' · '}{b.period_type === 'month' ? 'month' : 'week'} of {shortDate(b.period_start)}
                                    {b.detail ? ` · ${b.detail}` : ''}
                                </span>
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );

    const topList = (s, color) => {
        const max = s.top_services[0]?.count || 1;
        return s.top_services.length === 0 ? (
            <p className="text-sm text-slate-400">No completed services</p>
        ) : (
            <ol className="space-y-2.5">
                {s.top_services.map((t) => (
                    <li key={t.service_name}>
                        <div className="flex justify-between gap-3 text-sm">
                            <span className="text-slate-700 truncate">{t.service_name}</span>
                            <span className="font-semibold text-slate-900 whitespace-nowrap">{t.count} · {rupee(t.service_charges)}</span>
                        </div>
                        <div className="h-1.5 bg-slate-100 rounded mt-1">
                            <div className="h-1.5 rounded" style={{ width: `${(t.count / max) * 100}%`, backgroundColor: color }} />
                        </div>
                    </li>
                ))}
            </ol>
        );
    };

    return (
        <>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} className="fixed inset-0 bg-black/30 backdrop-blur-sm z-40" />
            <motion.div
                initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
                transition={{ type: 'spring', damping: 25, stiffness: 300 }}
                className="fixed top-0 right-0 h-full bg-white shadow-lg z-50 flex flex-col w-full max-w-4xl 2xl:max-w-5xl"
                role="dialog" aria-label="Staff Comparison"
            >
                <div className="border-b border-slate-200 bg-slate-50/80 p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                        <button onClick={onClose} className="p-2 hover:bg-slate-100 rounded-lg" aria-label="Back">
                            <FiArrowLeft className="h-4 w-4 text-slate-600" />
                        </button>
                        <div>
                            <h2 className="text-base font-bold text-slate-900">Staff Comparison</h2>
                            <p className="text-xs text-slate-600">
                                {isSuperAdmin ? 'Any two staff, in any centre' : 'Two staff of your centre'}
                                {result ? ` · ${result.metadata.fromDate} to ${result.metadata.toDate}` : ''}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={exportExcel}
                            disabled={!A || !B}
                            className="flex items-center gap-2 px-3 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-40 text-sm"
                        >
                            <FiDatabase className="h-4 w-4" /><span>Export Excel</span>
                        </button>
                        <button onClick={onClose} className="p-2 hover:bg-slate-100 rounded-lg border border-slate-200" aria-label="Close">
                            <FiX className="h-4 w-4 text-slate-600" />
                        </button>
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto p-6 space-y-5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {renderSelect('a', COLOR_A, 'First staff member')}
                        {renderSelect('b', COLOR_B, 'Second staff member')}
                    </div>
                    <p className="text-xs text-slate-500 -mt-2">Uses the period chosen on the Analytics page.</p>

                    {!A || !B ? (
                        <div className="rounded-2xl border border-dashed border-slate-300 py-16 text-center text-sm text-slate-500">
                            {loading ? 'Comparing…' : 'Choose two staff members to compare them.'}
                        </div>
                    ) : (
                        <>
                            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
                                <div className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-4 pb-3 border-b border-slate-200">
                                    <span className="text-xs font-semibold text-slate-500 self-end">Productivity</span>
                                    {personHead(A, COLOR_A)}
                                    {personHead(B, COLOR_B)}
                                </div>
                                {METRICS.map(([label, read, format, higherBetter]) => (
                                    <MetricRow key={label} label={label} a={read(A)} b={read(B)} format={format} higherBetter={higherBetter} />
                                ))}
                                <p className="text-xs text-slate-500 mt-3">
                                    Time to complete runs from the entry to its tracking being marked done
                                    ({A.completion.tracked} and {B.completion.tracked} tracked services). Days worked count a half day as 0.5.
                                </p>
                            </div>

                            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
                                <h3 className="font-semibold text-slate-800 text-sm mb-3">Services completed each day</h3>
                                {dailyMerged.length === 0 ? (
                                    <p className="py-10 text-center text-sm text-slate-500">No completed services in this period.</p>
                                ) : (
                                    <div className="h-56">
                                        <ResponsiveContainer width="100%" height="100%">
                                            <LineChart data={dailyMerged} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                                                <CartesianGrid stroke="#e2e8f0" vertical={false} />
                                                <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                                                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={32} />
                                                <Tooltip labelFormatter={shortDate} />
                                                <Legend wrapperStyle={{ fontSize: '12px' }} />
                                                <Line type="monotone" dataKey="a" name={A.name} stroke={COLOR_A} strokeWidth={2} dot={{ r: 3 }} />
                                                <Line type="monotone" dataKey="b" name={B.name} stroke={COLOR_B} strokeWidth={2} dot={{ r: 3 }} />
                                            </LineChart>
                                        </ResponsiveContainer>
                                    </div>
                                )}
                            </div>

                            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
                                <h3 className="font-semibold text-slate-800 text-sm mb-3">Services they do most</h3>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div>{personHead(A, COLOR_A)}<div className="mt-3">{topList(A, COLOR_A)}</div></div>
                                    <div>{personHead(B, COLOR_B)}<div className="mt-3">{topList(B, COLOR_B)}</div></div>
                                </div>
                            </div>

                            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
                                <h3 className="font-semibold text-slate-800 text-sm mb-3">Badges</h3>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div>{personHead(A, COLOR_A)}<div className="mt-3">{badgeList(A)}</div></div>
                                    <div>{personHead(B, COLOR_B)}<div className="mt-3">{badgeList(B)}</div></div>
                                </div>
                            </div>
                        </>
                    )}
                </div>
            </motion.div>
        </>
    );
};

export default StaffComparePanel;
