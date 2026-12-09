import React, { useMemo, useState } from 'react';
import { FiSearch } from 'react-icons/fi';
import { MEASURES, pivotServices, fmtCount, fmtRupee, pctText } from './serviceComparisonData';

// Service Comparison (report 33): which services each centre does.
// Rows arrive as one per centre and service: { centre_name, service_category, volume, revenue, service_charges }.

const TOP_ROWS = 20;
const FULL_SHADE_AT = 0.2; // a service that is 20% of a centre's work gets the darkest cell

// Plain sentences about what is unusual, worked out from the figures
const findHighlights = ({ centres, services, all }, measure) => {
    const out = [];
    const fmt = measure === 'charges' ? fmtRupee : fmtCount;
    const noun = MEASURES[measure].noun;
    if (!services.length || all <= 0) return out;
    const top10 = services.slice(0, 10);

    // A centre whose biggest service takes a large part of its work
    const leads = centres.map((c, i) => {
        const best = [...services].sort((a, b) => b.values[i] - a.values[i])[0];
        return best && c.total > 0 ? { c, s: best, v: best.values[i], share: best.values[i] / c.total } : null;
    }).filter((x) => x && x.share >= 0.15).sort((a, b) => b.share - a.share).slice(0, 2);
    leads.forEach(({ c, s, v, share }) => {
        const none = centres.filter((_, j) => s.values[j] === 0 && centres[j].total > all * 0.05).map((x) => x.short);
        out.push({
            title: `${s.name} is ${c.short}'s biggest service`,
            text: `${fmt(v)}, ${pctText(share)} of its ${noun}.${none.length ? ` ${none.join(' and ')} did none.` : ''}`,
        });
    });

    // Services one centre does almost alone
    services.filter((s) => s.busiest && s.busiest.share >= 0.8 && s.total >= Math.max(20, all * 0.01) && centres.length > 1)
        .slice(0, 2)
        .forEach((s) => out.push({
            title: `${s.name} is almost only ${s.busiest.centre}`,
            text: `${fmt(s.values[s.busiest.index])} of ${fmt(s.total)} across all centres.`,
        }));

    // A common service that a busy centre does not do at all
    if (out.length < 4) {
        for (const s of top10) {
            const j = s.values.findIndex((v, i) => v === 0 && centres[i].total > all * 0.05);
            if (j >= 0 && !out.some((o) => o.title.startsWith(s.name))) {
                out.push({ title: `${centres[j].short} did no ${s.name}`, text: `It is one of the 10 most common services at the other centres.` });
                break;
            }
        }
    }
    return out.slice(0, 4);
};

const MeasureSwitch = ({ measure, onChange }) => (
    <div role="group" aria-label="Show" className="inline-flex bg-slate-100 rounded-xl p-1">
        {Object.entries(MEASURES).map(([k, m]) => (
            <button
                key={k}
                type="button"
                onClick={() => onChange(k)}
                aria-pressed={measure === k}
                className={`min-h-[36px] px-3 rounded-lg text-sm font-semibold transition-colors ${measure === k ? 'bg-white text-navy-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
                {m.label}
            </button>
        ))}
    </div>
);

const cellStyle = (value, centreTotal) => {
    if (!value) return { background: '#ffffff', color: '#94a3b8', border: '1px dashed #e2e8f0' };
    const a = Math.min((value / (centreTotal || 1)) / FULL_SHADE_AT, 1) * 0.85 + 0.06;
    return { background: `rgba(47,111,184,${a.toFixed(2)})`, color: a > 0.5 ? '#ffffff' : '#0f172a' };
};

export const ServiceComparisonSummary = ({ rows, onOpenTable }) => {
    const [measure, setMeasure] = useState('count');
    const pivot = useMemo(() => pivotServices(rows, measure), [rows, measure]);
    const counts = useMemo(() => (measure === 'count' ? pivot : pivotServices(rows, 'count')), [rows, measure, pivot]);
    const highlights = useMemo(() => findHighlights(pivot, measure), [pivot, measure]);
    const { centres, services, all } = pivot;
    const fmt = measure === 'charges' ? fmtRupee : fmtCount;

    if (!services.length) return <p className="py-16 text-center text-sm text-slate-500">No completed services in this period.</p>;

    const top = services.slice(0, TOP_ROWS);
    const rest = services.slice(TOP_ROWS);
    const restValues = centres.map((_, i) => rest.reduce((t, s) => t + s.values[i], 0));

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-slate-600">
                    {fmtCount(counts.all)} services of {fmtCount(counts.services.length)} kinds across {centres.length} centres
                    {measure === 'charges' ? ` · ${fmtRupee(all)} in service charges` : ''}
                </p>
                <MeasureSwitch measure={measure} onChange={setMeasure} />
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
                {centres.map((c, i) => {
                    const best = [...services].sort((a, b) => b.values[i] - a.values[i])[0];
                    return (
                        <div key={c.name} className="bg-white rounded-xl border border-slate-200 p-3">
                            <div className="text-xs font-semibold text-slate-600 truncate" title={c.name}>{c.short}</div>
                            <div className="text-xl font-bold text-slate-900 mt-1">{fmt(c.total)}</div>
                            <div className="h-1.5 bg-slate-200 rounded mt-1.5">
                                <div className="h-1.5 rounded bg-[#2f6fb8]" style={{ width: `${all ? (c.total / all) * 100 : 0}%` }} />
                            </div>
                            <div className="text-xs text-slate-600 mt-1.5">{pctText(all ? c.total / all : 0)} of all {MEASURES[measure].noun}</div>
                            {best && best.values[i] > 0 && (
                                <div className="text-xs text-slate-700 mt-0.5 truncate" title={best.name}>Most: <b>{best.name}</b></div>
                            )}
                        </div>
                    );
                })}
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
                <h3 className="font-semibold text-slate-800 text-sm">Which services each centre does</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                    The {top.length} biggest services by {measure === 'charges' ? 'service charges' : 'number done'}. Darker = a bigger part of that centre's own {MEASURES[measure].noun}.
                </p>
                <div className="overflow-x-auto mt-3">
                    <table className="w-full text-sm border-separate" style={{ borderSpacing: 0 }}>
                        <thead>
                            <tr>
                                <th scope="col" className="text-left px-2 py-2 text-xs font-semibold text-slate-500 border-b border-slate-300 min-w-[180px]">Service</th>
                                {centres.map((c) => (
                                    <th key={c.name} scope="col" title={c.name} className="text-center px-1 py-2 text-xs font-semibold text-slate-500 border-b border-slate-300 min-w-[84px]">{c.short}</th>
                                ))}
                                <th scope="col" className="text-right px-2 py-2 text-xs font-semibold text-slate-500 border-b border-slate-300 min-w-[80px]">All centres</th>
                            </tr>
                        </thead>
                        <tbody>
                            {top.map((s) => (
                                <tr key={s.name}>
                                    <th scope="row" className="text-left px-2 font-medium text-slate-900 border-b border-slate-100 h-9 max-w-[240px] truncate" title={s.name}>{s.name}</th>
                                    {s.values.map((v, i) => (
                                        <td key={centres[i].name} className="p-0.5 border-b border-slate-100">
                                            <div
                                                className="h-8 rounded-md flex items-center justify-center font-semibold text-[13px]"
                                                style={cellStyle(v, centres[i].total)}
                                                title={`${centres[i].short}: ${fmt(v)} ${s.name}, ${pctText(v / (centres[i].total || 1))} of its ${MEASURES[measure].noun}`}
                                            >
                                                {v ? fmt(v) : '—'}
                                            </div>
                                        </td>
                                    ))}
                                    <td className="text-right px-2 font-bold text-slate-900 border-b border-slate-100">{fmt(s.total)}</td>
                                </tr>
                            ))}
                            {rest.length > 0 && (
                                <tr>
                                    <th scope="row" className="text-left px-2 font-medium text-slate-600 h-9">{rest.length} other services</th>
                                    {restValues.map((v, i) => (
                                        <td key={centres[i].name} className="p-0.5">
                                            <div className="h-8 rounded-md flex items-center justify-center text-[13px] text-slate-600 bg-slate-50">{v ? fmt(v) : '—'}</div>
                                        </td>
                                    ))}
                                    <td className="text-right px-2 font-bold text-slate-700">{fmt(restValues.reduce((t, v) => t + v, 0))}</td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 mt-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        <span>Part of the centre's {MEASURES[measure].noun}:</span>
                        <span className="w-6 h-3.5 rounded-sm" style={{ background: 'rgba(47,111,184,0.08)' }} /><span>small</span>
                        <span className="w-6 h-3.5 rounded-sm" style={{ background: 'rgba(47,111,184,0.45)' }} />
                        <span className="w-6 h-3.5 rounded-sm" style={{ background: 'rgba(47,111,184,0.91)' }} /><span>20% or more</span>
                        <span className="w-6 h-3.5 rounded-sm bg-white border border-dashed border-slate-300" /><span>none</span>
                    </div>
                    {onOpenTable && (
                        <button type="button" onClick={onOpenTable} className="text-sm font-semibold text-navy-700 hover:underline">
                            All {services.length} services in Table →
                        </button>
                    )}
                </div>
            </div>

            {highlights.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
                    <h3 className="font-semibold text-slate-800 text-sm">What stands out</h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5 mt-3 text-sm text-slate-700 leading-relaxed">
                        {highlights.map((h) => (
                            <p key={h.title}><b className="text-slate-900">{h.title}</b>: {h.text}</p>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
};

export const ServiceComparisonTable = ({ rows }) => {
    const [measure, setMeasure] = useState('count');
    const [query, setQuery] = useState('');
    const [sort, setSort] = useState({ col: 'all', dir: -1 });
    const pivot = useMemo(() => pivotServices(rows, measure), [rows, measure]);
    const { centres, services, all } = pivot;
    const fmt = measure === 'charges' ? fmtRupee : fmtCount;

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        const list = q ? services.filter((s) => s.name.toLowerCase().includes(q)) : [...services];
        const val = (s) => (sort.col === 'name' ? s.name.toLowerCase() : sort.col === 'all' ? s.total : s.values[sort.col]);
        return list.sort((a, b) => {
            const x = val(a); const y = val(b);
            return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
        });
    }, [services, query, sort]);

    const head = (label, col, align, title) => (
        <th key={String(col)} scope="col" title={title} className={`px-3 py-3 text-xs font-semibold uppercase tracking-wide whitespace-nowrap ${align} ${sort.col === col ? 'text-slate-900' : 'text-slate-500'}`}>
            <button
                type="button"
                onClick={() => setSort((p) => ({ col, dir: p.col === col ? -p.dir : col === 'name' ? 1 : -1 }))}
                className="uppercase hover:text-slate-900"
            >
                {label}{sort.col === col ? (sort.dir < 0 ? ' ▾' : ' ▴') : ''}
            </button>
        </th>
    );

    if (!services.length) return <p className="p-12 text-center text-sm text-slate-500">No completed services in this period.</p>;

    return (
        <div>
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b border-slate-200">
                <label className="relative">
                    <span className="sr-only">Find a service</span>
                    <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" aria-hidden="true" />
                    <input
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Find a service"
                        className="pl-9 pr-3 py-2 w-64 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500"
                    />
                </label>
                <MeasureSwitch measure={measure} onChange={setMeasure} />
            </div>
            <div className="overflow-x-auto">
                <table className="w-full text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                            {head('Service', 'name', 'text-left')}
                            {centres.map((c, i) => head(c.short, i, 'text-right', c.name))}
                            {head('All', 'all', 'text-right')}
                            <th scope="col" className="px-3 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide text-left whitespace-nowrap">Busiest at</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {shown.map((s) => (
                            <tr key={s.name} className="hover:bg-slate-50">
                                <th scope="row" className="px-3 py-2.5 text-left font-medium text-slate-900">{s.name}</th>
                                {s.values.map((v, i) => (
                                    <td key={centres[i].name} className={`px-3 py-2.5 text-right ${!v ? 'text-slate-400' : s.busiest?.index === i ? 'font-bold text-slate-900' : 'text-slate-700'}`}>
                                        {v ? fmt(v) : '—'}
                                    </td>
                                ))}
                                <td className="px-3 py-2.5 text-right font-bold text-slate-900">{fmt(s.total)}</td>
                                <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{s.busiest ? `${s.busiest.centre} · ${pctText(s.busiest.share)}` : '—'}</td>
                            </tr>
                        ))}
                        {shown.length === 0 && (
                            <tr><td colSpan={centres.length + 3} className="px-3 py-10 text-center text-slate-500">No service matches “{query}”.</td></tr>
                        )}
                    </tbody>
                    <tfoot className="bg-slate-50 border-t border-slate-300">
                        <tr>
                            <th scope="row" className="px-3 py-3 text-left font-bold text-slate-900">All {services.length} services</th>
                            {centres.map((c) => <td key={c.name} className="px-3 py-3 text-right font-bold text-slate-900">{fmt(c.total)}</td>)}
                            <td className="px-3 py-3 text-right font-bold text-slate-900">{fmt(all)}</td>
                            <td className="px-3 py-3 text-slate-600 whitespace-nowrap">{centres[0] ? `${centres[0].short} · ${pctText(centres[0].total / (all || 1))}` : ''}</td>
                        </tr>
                    </tfoot>
                </table>
            </div>
            <p className="px-4 py-3 text-xs text-slate-500 border-t border-slate-100">
                The busiest centre's figure is bold in each row; a dash means the centre did none. Click a heading to sort.
            </p>
        </div>
    );
};
