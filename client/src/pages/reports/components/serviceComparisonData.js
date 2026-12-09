// Service Comparison (report 33) data: one row per service with a value per centre

export const MEASURES = {
    count: { label: 'Number done', key: 'volume', noun: 'work' },
    charges: { label: 'Service charges', key: 'service_charges', noun: 'service charges' },
};

export const shortCentre = (name) => String(name || 'No centre').replace(/^akshaya\s+e[-\s]*centre\s+/i, '');
export const fmtCount = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
export const fmtRupee = (n) => `₹${fmtCount(n)}`;
export const pctText = (p) => (p > 0 && p < 0.01 ? '<1%' : `${Math.round(p * 100)}%`);

// One row per service with a value per centre, for the chosen measure
export const pivotServices = (rows, measure = 'count') => {
    const key = MEASURES[measure].key;
    const centreTotals = new Map();
    const services = new Map();
    rows.forEach((r) => {
        const c = r.centre_name || 'No centre';
        const v = Number(r[key]) || 0;
        centreTotals.set(c, (centreTotals.get(c) || 0) + v);
        if (!services.has(r.service_category)) services.set(r.service_category, new Map());
        const m = services.get(r.service_category);
        m.set(c, (m.get(c) || 0) + v);
    });
    const centres = [...centreTotals.entries()].sort((a, b) => b[1] - a[1]).map(([name, total]) => ({ name, short: shortCentre(name), total }));
    const all = centres.reduce((t, c) => t + c.total, 0);
    const list = [...services.entries()].map(([name, m]) => {
        const values = centres.map((c) => m.get(c.name) || 0);
        const total = values.reduce((t, v) => t + v, 0);
        const bi = values.indexOf(Math.max(...values));
        return { name, values, total, busiest: total > 0 ? { centre: centres[bi].short, share: values[bi] / total, index: bi } : null };
    }).filter((s) => s.total > 0).sort((a, b) => b.total - a.total);
    return { centres, services: list, all };
};
