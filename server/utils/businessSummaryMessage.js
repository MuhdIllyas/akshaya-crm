// The Business Summary (report 40) as a message: the WhatsApp template's
// values, a plain-text version and an HTML block for the email.
//
// WhatsApp template for event 'scheduled_report' (Utility, English):
// header DOCUMENT (the report PDF), body:
//
//   📊 *{{1}} – Business summary*
//   📅 {{2}}
//
//   💰 Service charges: *{{3}}*
//   🧾 Expenses: *{{4}}*
//   ✅ Profit: *{{5}}*
//
//   👥 Staff worked: {{6}}
//   ⏱️ Hours worked: {{7}}
//   ⚡ Earned per hour worked: *{{8}}*
//   🛠️ Services done: {{9}}
//
//   🏆 Top performer: {{10}}
//   🔥 Busiest hour: {{11}}
//
//   The full report with charts is attached above.
//
// Footer: Akshaya Sahayi. Values must not contain line breaks (Meta's rule).

export const SUMMARY_TEMPLATE_BODY = [
  '📊 *{{1}} – Business summary*',
  '📅 {{2}}',
  '',
  '💰 Service charges: *{{3}}*',
  '🧾 Expenses: *{{4}}*',
  '✅ Profit: *{{5}}*',
  '',
  '👥 Staff worked: {{6}}',
  '⏱️ Hours worked: {{7}}',
  '⚡ Earned per hour worked: *{{8}}*',
  '🛠️ Services done: {{9}}',
  '',
  '🏆 Top performer: {{10}}',
  '🔥 Busiest hour: {{11}}',
  '',
  'The full report with charts is attached above.',
].join('\n');

const n = (v) => Number(v) || 0;
export const rupee = (v) => `${n(v) < 0 ? '-' : ''}₹${Math.abs(Math.round(n(v))).toLocaleString('en-IN')}`;
export const hoursText = (h) => {
  const mins = Math.round(n(h) * 60);
  if (mins <= 0) return '0 h';
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;
  const hs = hh.toLocaleString('en-IN');
  return mm ? `${hs} h ${mm} m` : `${hs} h`;
};
export const hourLabel = (h) => {
  const x = ((h % 24) + 24) % 24;
  if (x === 0) return '12 am';
  if (x === 12) return '12 pm';
  return x < 12 ? `${x} am` : `${x - 12} pm`;
};
export const hourRange = (h) => `${hourLabel(h)} – ${hourLabel(h + 1)}`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fmtDay = (ymd, withYear = true) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  const core = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return withYear ? `${DAYS[d.getUTCDay()]}, ${core} ${d.getUTCFullYear()}` : core;
};
export const periodLabel = ({ from, to }) => (from === to
  ? fmtDay(from)
  : `${fmtDay(from, false)} – ${fmtDay(to, false)} ${to.slice(0, 4)}`);
export const compareLabel = ({ days }) => (days === 1 ? 'yesterday' : days === 7 ? 'the previous 7 days' : `the previous ${days} days`);

// "▲ 8% vs yesterday". A percentage only means something when both figures are
// above zero; otherwise money figures show the difference ("▼ ₹6,700 vs yesterday").
export const changeText = (now, before, period, { money = false } = {}) => {
  if (!n(before) && !n(now)) return '';
  if (n(before) <= 0 || n(now) < 0) {
    if (!money || n(now) === n(before)) return '';
    const diff = n(now) - n(before);
    return `${diff > 0 ? '▲' : '▼'} ${rupee(Math.abs(diff))} vs ${compareLabel(period)}`;
  }
  const pct = Math.round(((n(now) - n(before)) / Math.abs(n(before))) * 100);
  if (pct === 0) return `same as ${compareLabel(period)}`;
  return `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs ${compareLabel(period)}`;
};
const withChange = (value, change) => (change ? `${value} (${change})` : value);

const topPerformer = (s) => {
  const best = (s.staff || []).filter((x) => x.service_charges > 0)[0];
  if (!best) return '-';
  return `${best.staff_name} · ${rupee(best.service_charges)}${best.hours > 0 ? ` · ${rupee(best.charges_per_hour)}/hour` : ''}`;
};
const busiestHour = (s) => (s.heatmap?.busiest ? `${hourRange(s.heatmap.busiest.hour)} · ${rupee(s.heatmap.busiest.charges)}` : '-');

/** The template's 11 values, in order. */
export const summaryTemplateValues = (s, centreLabel) => {
  const t = s.totals;
  const p = s.previous;
  return [
    centreLabel || 'All centres',
    periodLabel(s.period),
    withChange(rupee(t.serviceCharges), changeText(t.serviceCharges, p.serviceCharges, s.period)),
    rupee(t.expenses),
    withChange(rupee(t.profit), changeText(t.profit, p.profit, s.period, { money: true })),
    t.staffWorked.toLocaleString('en-IN'),
    hoursText(t.hoursWorked),
    t.hoursWorked > 0 ? withChange(rupee(t.chargesPerHour), changeText(t.chargesPerHour, p.chargesPerHour, s.period)) : '-',
    `${t.services.toLocaleString('en-IN')}${t.hoursWorked > 0 ? ` · ${t.servicesPerHour} per hour` : ''} · ${t.customers.toLocaleString('en-IN')} customer${t.customers === 1 ? '' : 's'}`,
    topPerformer(s),
    busiestHour(s),
  ].map((v) => String(v || '-').replace(/\s*\n\s*/g, ' ').trim() || '-');
};

/** The same message as plain text (for the email's text part and logs). */
export const summaryPlainText = (s, centreLabel) => {
  const v = summaryTemplateValues(s, centreLabel);
  let text = SUMMARY_TEMPLATE_BODY.replace(/\{\{(\d+)\}\}/g, (_, i) => v[Number(i) - 1]).replace(/\*/g, '');
  if ((s.centres || []).length > 1) {
    text += `\n\n🏢 By centre\n${s.centres.map((c) => `• ${c.centre_name}: ${rupee(c.service_charges)} charges, ${rupee(c.profit)} profit, ${c.hours > 0 ? `${rupee(c.charges_per_hour)}/hour` : 'no hours'}`).join('\n')}`;
  }
  return text.replace('The full report with charts is attached above.', 'The full report with charts is attached as a PDF.');
};

const esc = (x) => String(x ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** An HTML block for the email: the figures as cards, then centres and top staff. */
export const summaryEmailHTML = (s, centreLabel) => {
  const t = s.totals;
  const p = s.previous;
  const card = (icon, label, value, sub = '', color = '#172a45') => `
    <td style="width:33%;padding:5px;vertical-align:top;">
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px;">
        <div style="font-size:12px;color:#64748b;">${icon} ${esc(label)}</div>
        <div style="font-size:20px;font-weight:bold;color:${color};margin-top:4px;">${esc(value)}</div>
        ${sub ? `<div style="font-size:11px;color:#64748b;margin-top:2px;">${esc(sub)}</div>` : ''}
      </div>
    </td>`;
  const row = (cells, head = false) => `<tr>${cells.map((c, i) => `<${head ? 'th' : 'td'} style="padding:7px 8px;border-bottom:1px solid #e5e7eb;text-align:${i ? 'right' : 'left'};${head ? 'font-size:11px;color:#64748b;text-transform:uppercase;' : ''}">${esc(c)}</${head ? 'th' : 'td'}>`).join('')}</tr>`;

  const centres = (s.centres || []).length > 1 ? `
    <h3 style="font-size:14px;margin:18px 0 6px;color:#172a45;">🏢 By centre</h3>
    <table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px;">
      ${row(['Centre', 'Service charges', 'Expenses', 'Profit', 'Hours', 'Per hour'], true)}
      ${s.centres.map((c) => row([c.centre_name, rupee(c.service_charges), rupee(c.expenses), rupee(c.profit), hoursText(c.hours), c.hours > 0 ? rupee(c.charges_per_hour) : '-'])).join('')}
    </table>` : '';
  const staff = (s.staff || []).length ? `
    <h3 style="font-size:14px;margin:18px 0 6px;color:#172a45;">👥 Staff</h3>
    <table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px;">
      ${row(['Staff', 'Services', 'Service charges', 'Hours', 'Per hour'], true)}
      ${s.staff.slice(0, 10).map((x) => row([x.staff_name, String(x.services), rupee(x.service_charges), hoursText(x.hours), x.hours > 0 ? rupee(x.charges_per_hour) : '-'])).join('')}
    </table>` : '';

  return `
    <div style="margin:16px 0 4px;font-size:15px;font-weight:bold;color:#172a45;">📊 ${esc(centreLabel || 'All centres')} · ${esc(periodLabel(s.period))}</div>
    <table role="presentation" style="width:100%;border-collapse:collapse;"><tr>
      ${card('💰', 'Service charges', rupee(t.serviceCharges), changeText(t.serviceCharges, p.serviceCharges, s.period))}
      ${card('🧾', 'Expenses', rupee(t.expenses))}
      ${card('✅', 'Profit', rupee(t.profit), changeText(t.profit, p.profit, s.period, { money: true }), t.profit >= 0 ? '#0d9488' : '#dc2626')}
    </tr><tr>
      ${card('⏱️', 'Hours worked', hoursText(t.hoursWorked), `${t.staffWorked} staff`)}
      ${card('⚡', 'Earned per hour worked', t.hoursWorked > 0 ? rupee(t.chargesPerHour) : '-', t.hoursWorked > 0 ? `${t.servicesPerHour} services per hour` : 'No hours recorded')}
      ${card('🛠️', 'Services done', t.services.toLocaleString('en-IN'), `${t.customers.toLocaleString('en-IN')} customers`)}
    </tr></table>
    <p style="font-size:13px;color:#374151;margin:10px 0 0;">🏆 Top performer: <b>${esc(topPerformer(s))}</b><br>🔥 Busiest hour: <b>${esc(busiestHour(s))}</b></p>
    ${centres}
    ${staff}`;
};
