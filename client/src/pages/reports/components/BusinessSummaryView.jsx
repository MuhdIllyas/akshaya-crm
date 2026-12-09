import React from 'react';

// Business Summary (report 40): the day's figures, when the money came in, and
// what each centre and staff member earned per hour worked. The same figures go
// out as a WhatsApp / email message and a PDF from Scheduled Reports.

const n = (v) => Number(v) || 0;
const rupee = (v) => `${n(v) < 0 ? '-' : ''}₹${Math.abs(Math.round(n(v))).toLocaleString('en-IN')}`;
const hoursText = (h) => {
    const mins = Math.round(n(h) * 60);
    if (mins <= 0) return '0 h';
    const hs = Math.floor(mins / 60).toLocaleString('en-IN');
    return mins % 60 ? `${hs} h ${mins % 60} m` : `${hs} h`;
};
const hourLabel = (h) => (h === 0 ? '12 am' : h === 12 ? '12 pm' : h < 12 ? `${h} am` : `${h - 12} pm`);
const compareLabel = (p) => (p.days === 1 ? 'yesterday' : `the previous ${p.days} days`);

// Same rule as the message: % only when both figures are above zero
const change = (now, before, period, money = false) => {
    if (!n(before) && !n(now)) return null;
    if (n(before) <= 0 || n(now) < 0) {
        if (!money || n(now) === n(before)) return null;
        const diff = n(now) - n(before);
        return { up: diff > 0, text: `${rupee(Math.abs(diff))} vs ${compareLabel(period)}` };
    }
    const pct = Math.round(((n(now) - n(before)) / n(before)) * 100);
    if (pct === 0) return { up: null, text: `Same as ${compareLabel(period)}` };
    return { up: pct > 0, text: `${Math.abs(pct)}% vs ${compareLabel(period)}` };
};

const Card = ({ label, value, sub, delta, tone, goodWhenUp = true }) => (
    <div className="bg-white rounded-xl border border-slate-200 p-3">
        <div className="text-xs font-semibold text-slate-600">{label}</div>
        <div className={`text-xl font-bold mt-1 ${tone === 'bad' ? 'text-red-600' : tone === 'good' ? 'text-teal-700' : 'text-slate-900'}`}>{value}</div>
        {delta ? (
            <div className={`text-xs mt-0.5 ${delta.up === null ? 'text-slate-500' : (delta.up === goodWhenUp) ? 'text-teal-700' : 'text-red-600'}`}>
                {delta.up === null ? '' : delta.up ? '▲ ' : '▼ '}{delta.text}
            </div>
        ) : sub ? <div className="text-xs text-slate-500 mt-0.5">{sub}</div> : null}
    </div>
);

// *bold* as WhatsApp shows it
const WhatsAppText = ({ text }) => (
    <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-slate-800">
        {String(text || '').split(/(\*[^*\n]+\*)/g).map((part, i) => (
            part.startsWith('*') && part.endsWith('*') && part.length > 2
                ? <b key={i}>{part.slice(1, -1)}</b>
                : <React.Fragment key={i}>{part}</React.Fragment>
        ))}
    </div>
);

const Heatmap = ({ hm }) => {
    if (!hm?.rows?.length) return <p className="text-sm text-slate-500 py-6 text-center">No completed services in this period.</p>;
    const max = Math.max(1, ...hm.rows.flatMap((r) => r.values));
    const short = (v) => (v >= 100000 ? `${(v / 100000).toFixed(1)}L` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v)));
    const kind = hm.rowKind === 'weekday' ? 'Day' : hm.rowKind === 'staff' ? 'Staff' : 'Centre';
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-sm border-separate" style={{ borderSpacing: 0 }}>
                <thead>
                    <tr>
                        <th scope="col" className="text-left px-2 py-2 text-xs font-semibold text-slate-500 border-b border-slate-300 min-w-[120px]">{kind}</th>
                        {hm.hours.map((h) => (
                            <th key={h} scope="col" className="text-center px-0.5 py-2 text-xs font-semibold text-slate-500 border-b border-slate-300 min-w-[52px] whitespace-nowrap">{hourLabel(h)}</th>
                        ))}
                        <th scope="col" className="text-right px-2 py-2 text-xs font-semibold text-slate-500 border-b border-slate-300">Total</th>
                    </tr>
                </thead>
                <tbody>
                    {hm.rows.map((r) => (
                        <tr key={r.name}>
                            <th scope="row" className="text-left px-2 font-medium text-slate-900 h-9 truncate max-w-[180px]" title={r.name}>{r.name}</th>
                            {r.values.map((v, i) => {
                                const a = Math.min(v / max, 1) * 0.85 + 0.1;
                                return (
                                    <td key={hm.hours[i]} className="p-0.5">
                                        <div
                                            className="h-8 rounded-md flex items-center justify-center text-[12px] font-semibold"
                                            style={v > 0
                                                ? { background: `rgba(47,111,184,${a.toFixed(2)})`, color: a > 0.5 ? '#fff' : '#0f172a' }
                                                : { border: '1px dashed #e2e8f0', color: '#94a3b8' }}
                                            title={`${r.name}, ${hourLabel(hm.hours[i])}: ${rupee(v)} from ${r.services?.[i] ?? 0} service${(r.services?.[i] ?? 0) === 1 ? "" : "s"}`}
                                        >
                                            {v > 0 ? short(v) : '—'}
                                        </div>
                                    </td>
                                );
                            })}
                            <td className="text-right px-2 font-bold text-slate-900 whitespace-nowrap">{rupee(r.values.reduce((t, v) => t + v, 0))}</td>
                        </tr>
                    ))}
                    {hm.rows.length > 1 && (
                        <tr>
                            <th scope="row" className="text-left px-2 font-bold text-slate-900 h-9 border-t border-slate-300">All</th>
                            {hm.byHour.map((v, i) => (
                                <td key={hm.hours[i]} className="p-0.5 border-t border-slate-300">
                                    <div className={`h-8 rounded-md flex items-center justify-center text-[12px] font-bold ${hm.busiest?.hour === hm.hours[i] ? 'bg-amber-100 text-amber-900' : 'bg-slate-50 text-slate-700'}`}>{v > 0 ? short(v) : '—'}</div>
                                </td>
                            ))}
                            <td className="text-right px-2 font-bold text-slate-900 border-t border-slate-300 whitespace-nowrap">{rupee(hm.byHour.reduce((t, v) => t + v, 0))}</td>
                        </tr>
                    )}
                </tbody>
            </table>
        </div>
    );
};

const PerHourBars = ({ items }) => {
    const max = Math.max(1, ...items.map((x) => x.value));
    return (
        <div className="space-y-1.5">
            {items.map((x) => (
                <div key={x.label} className="grid grid-cols-[140px_1fr_80px] items-center gap-2 text-sm">
                    <span className="truncate text-slate-700" title={x.label}>{x.label}</span>
                    <div className="h-3 bg-slate-100 rounded"><div className="h-3 rounded bg-[#2f6fb8]" style={{ width: `${(x.value / max) * 100}%` }} /></div>
                    <span className="text-right font-semibold text-slate-900">{rupee(x.value)}</span>
                </div>
            ))}
        </div>
    );
};

export const BusinessSummaryView = ({ summary }) => {
    if (!summary?.totals) return <p className="py-16 text-center text-sm text-slate-500">No figures for this period.</p>;
    const { totals: t, previous: p, period, heatmap: hm, centres = [], staff = [] } = summary;
    const perHourOk = t.hoursWorked > 0;
    const staffRates = staff.filter((x) => x.hours > 0).map((x) => ({ label: x.staff_name, value: x.charges_per_hour })).sort((a, b) => b.value - a.value).slice(0, 10);

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-4">
                <div className="space-y-3">
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                        <Card label="Service charges" value={rupee(t.serviceCharges)} delta={change(t.serviceCharges, p.serviceCharges, period)} />
                        <Card label="Expenses" value={rupee(t.expenses)} delta={change(t.expenses, p.expenses, period)} goodWhenUp={false} />
                        <Card label="Profit" value={rupee(t.profit)} tone={t.profit >= 0 ? 'good' : 'bad'} delta={change(t.profit, p.profit, period, true)} />
                        <Card label="Hours worked" value={hoursText(t.hoursWorked)} sub={`${t.staffWorked} staff`} />
                        <Card label="Earned per hour worked" value={perHourOk ? rupee(t.chargesPerHour) : '-'} delta={perHourOk ? change(t.chargesPerHour, p.chargesPerHour, period) : null} sub={perHourOk ? '' : 'No hours recorded'} />
                        <Card label="Services done" value={t.services.toLocaleString('en-IN')} sub={`${perHourOk ? `${t.servicesPerHour} per hour · ` : ''}${t.customers.toLocaleString('en-IN')} customers`} />
                    </div>
                    <p className="text-xs text-slate-500">
                        Profit is service charges minus expenses. Earned per hour = service charges ÷ hours worked, counting only work done on days the staff member has attendance recorded{n(t.chargesWithHours) < n(t.serviceCharges) ? ` (${rupee(t.chargesWithHours)} of the ${rupee(t.serviceCharges)})` : ''}. An open shift counts up to now.
                    </p>
                </div>
                <div className="bg-[#e7f6ea] rounded-xl border border-emerald-200 p-3">
                    <div className="text-xs font-semibold text-emerald-800 mb-2">WhatsApp message</div>
                    <div className="bg-white rounded-lg rounded-tl-none shadow-sm p-3">
                        <WhatsAppText text={summary.whatsappText} />
                        <div className="text-[11px] text-slate-400 mt-2">Akshaya Sahayi</div>
                    </div>
                    <p className="text-[11px] text-emerald-900 mt-2">Every scheduled report sends this on WhatsApp, with the PDF attached. Email gets the same figures.</p>
                </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
                <h3 className="font-semibold text-slate-800 text-sm">When the service charges came in</h3>
                <p className="text-xs text-slate-500 mt-0.5 mb-3">
                    Service charges in each hour{hm?.rowKind === 'weekday' ? ', by day of the week' : hm?.rowKind === 'staff' ? ', by staff' : ', by centre'}. Darker = more.
                    {hm?.busiest ? <> Busiest hour: <b className="text-slate-700">{hourLabel(hm.busiest.hour)} – {hourLabel(hm.busiest.hour + 1)}</b>, {rupee(hm.busiest.charges)}.</> : null}
                </p>
                <Heatmap hm={hm} />
                {hm?.outside > 0 && <p className="text-xs text-slate-500 mt-2">{rupee(hm.outside)} came in before 7 am or after 10 pm and is not shown.</p>}
            </div>

            <div className={`grid grid-cols-1 ${centres.length > 1 ? 'lg:grid-cols-2' : ''} gap-4`}>
                {centres.length > 1 && (
                    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
                        <h3 className="font-semibold text-slate-800 text-sm mb-3">Centres</h3>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="text-xs text-slate-500 border-b border-slate-200">
                                        <th scope="col" className="text-left py-2 pr-2 font-semibold">Centre</th>
                                        <th scope="col" className="text-right py-2 px-2 font-semibold">Charges</th>
                                        <th scope="col" className="text-right py-2 px-2 font-semibold">Expenses</th>
                                        <th scope="col" className="text-right py-2 px-2 font-semibold">Profit</th>
                                        <th scope="col" className="text-right py-2 px-2 font-semibold">Hours</th>
                                        <th scope="col" className="text-right py-2 pl-2 font-semibold">Per hour</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {centres.map((c) => (
                                        <tr key={c.centre_name}>
                                            <th scope="row" className="text-left py-2 pr-2 font-medium text-slate-900">{c.centre_name}</th>
                                            <td className="text-right py-2 px-2">{rupee(c.service_charges)}</td>
                                            <td className="text-right py-2 px-2">{rupee(c.expenses)}</td>
                                            <td className={`text-right py-2 px-2 font-semibold ${c.profit < 0 ? 'text-red-600' : 'text-slate-900'}`}>{rupee(c.profit)}</td>
                                            <td className="text-right py-2 px-2 whitespace-nowrap">{hoursText(c.hours)}</td>
                                            <td className="text-right py-2 pl-2 font-bold">{c.hours > 0 ? rupee(c.charges_per_hour) : '-'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
                <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
                    <h3 className="font-semibold text-slate-800 text-sm">Earned per hour worked, by staff</h3>
                    <p className="text-xs text-slate-500 mt-0.5 mb-3">Service charges on days with attendance ÷ hours worked. Full list in Table.</p>
                    {staffRates.length ? <PerHourBars items={staffRates} /> : <p className="text-sm text-slate-500">No hours recorded in this period.</p>}
                </div>
            </div>
        </div>
    );
};

export const BusinessSummaryTable = ({ summary }) => {
    const staff = summary?.staff || [];
    if (!staff.length) return <p className="p-12 text-center text-sm text-slate-500">No staff worked in this period.</p>;
    const showCentre = (summary.centres || []).length > 1;
    const total = (k) => staff.reduce((a, x) => a + n(x[k]), 0);
    const t = summary.totals || {};
    const hrs = n(t.hoursWorked);
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200">
                    <tr className="text-xs text-slate-500 uppercase tracking-wide">
                        <th scope="col" className="px-4 py-3 text-left font-semibold">Staff</th>
                        {showCentre && <th scope="col" className="px-4 py-3 text-left font-semibold">Centre</th>}
                        <th scope="col" className="px-4 py-3 text-right font-semibold">Services</th>
                        <th scope="col" className="px-4 py-3 text-right font-semibold">Service charges</th>
                        <th scope="col" className="px-4 py-3 text-right font-semibold">Hours</th>
                        <th scope="col" className="px-4 py-3 text-right font-semibold">Per hour</th>
                        <th scope="col" className="px-4 py-3 text-right font-semibold">Services / hour</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                    {staff.map((x) => (
                        <tr key={`${x.staff_name}-${x.centre_name}`} className="hover:bg-slate-50">
                            <th scope="row" className="px-4 py-2.5 text-left font-medium text-slate-900">{x.staff_name}</th>
                            {showCentre && <td className="px-4 py-2.5 text-slate-600">{x.centre_name}</td>}
                            <td className="px-4 py-2.5 text-right">{x.services}</td>
                            <td className="px-4 py-2.5 text-right">{rupee(x.service_charges)}</td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">{hoursText(x.hours)}</td>
                            <td className="px-4 py-2.5 text-right font-bold text-slate-900">{x.hours > 0 ? rupee(x.charges_per_hour) : '-'}</td>
                            <td className="px-4 py-2.5 text-right">{x.hours > 0 ? x.services_per_hour : '-'}</td>
                        </tr>
                    ))}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-300 font-bold text-slate-900">
                    <tr>
                        <th scope="row" className="px-4 py-3 text-left">All {staff.length} staff</th>
                        {showCentre && <td />}
                        <td className="px-4 py-3 text-right">{total('services').toLocaleString('en-IN')}</td>
                        <td className="px-4 py-3 text-right">{rupee(total('service_charges'))}</td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">{hoursText(hrs)}</td>
                        <td className="px-4 py-3 text-right">{hrs > 0 ? rupee(t.chargesPerHour) : '-'}</td>
                        <td className="px-4 py-3 text-right">{hrs > 0 ? t.servicesPerHour : '-'}</td>
                    </tr>
                </tfoot>
            </table>
        </div>
    );
};
