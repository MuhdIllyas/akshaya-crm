// Year recap slideshow: a staff member's year, one slide at a time, moving on
// by itself like a story. Opens once after 31 December (YearRecapGate), can be
// replayed from My Profile, and the admin can preview it from Settings.
// Only the person's own figures — no rankings, no comparing with colleagues.
// Slides with nothing to show (no reviews, no badges…) are left out.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const SECONDS = 6;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const n0 = (v) => Math.round(Number(v) || 0).toLocaleString('en-IN');
const inr = (v) => `₹${n0(v)}`;
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';
const plural = (n, one, many = `${one}s`) => `${n0(n)} ${Number(n) === 1 ? one : many}`;
const WEEKDAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
// 'YYYY-MM-DD' → "13 May" / "Wednesday, 13 May"
const dayMonth = (d, weekday = false) => {
  const at = new Date(`${d}T12:00:00Z`);
  const dm = at.toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' });
  return weekday ? `${at.toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long' })}, ${dm}` : dm;
};
const hourLabel = (h) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
const ordinal = (n) => `${n0(n)}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

const CSS = `
.yr-root{position:fixed;inset:0;z-index:2147483000;background:#0b1b3a;color:#f4f6fb;font-family:Inter,system-ui,-apple-system,'Segoe UI',sans-serif;display:flex;flex-direction:column;overflow:hidden}
.yr-root *{box-sizing:border-box}
.yr-glow{position:absolute;inset:-20%;background:radial-gradient(circle at 80% 15%,rgba(245,181,68,.16),transparent 45%),radial-gradient(circle at 10% 90%,rgba(63,90,145,.45),transparent 50%);pointer-events:none}
.yr-top{position:relative;z-index:2;padding:16px clamp(16px,3vw,32px) 0}
.yr-segs{display:flex;gap:6px}
.yr-seg{flex:1;height:4px;border-radius:2px;background:rgba(255,255,255,.22);overflow:hidden}
.yr-seg i{display:block;height:100%;width:0;background:#f5b544}
.yr-seg.done i{width:100%}
.yr-seg.now i{animation:yr-fill var(--yr-s,${SECONDS}s) linear forwards}
.yr-root.paused .yr-seg.now i{animation-play-state:paused}
.yr-bar{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:14px}
.yr-label{font-size:13px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#b9c4dc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.yr-btns{display:flex;gap:8px;flex-shrink:0}
.yr-btn{min-height:44px;padding:0 18px;border-radius:22px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:#f4f6fb;font:600 14px Inter,system-ui,sans-serif;cursor:pointer}
.yr-btn:hover{background:rgba(255,255,255,.16)}
.yr-btn:focus-visible,.yr-round:focus-visible,.yr-cta:focus-visible{outline:3px solid #f5b544;outline-offset:2px}
.yr-stage{position:relative;z-index:1;flex:1;display:flex;flex-direction:column;justify-content:center;padding:24px clamp(20px,7vw,96px);overflow-y:auto}
.yr-foot{position:relative;z-index:2;display:flex;justify-content:space-between;align-items:center;padding:0 clamp(16px,3vw,32px) 24px}
.yr-round{width:48px;height:48px;border-radius:24px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:#f4f6fb;cursor:pointer;display:grid;place-items:center}
.yr-round:hover{background:rgba(255,255,255,.16)}
.yr-round:disabled{opacity:.35;cursor:default}
.yr-count{font-size:14px;color:#b9c4dc}
.yr-kicker{font-size:clamp(17px,1.8vw,22px);color:#b9c4dc}
.yr-huge{font:700 clamp(72px,13vw,168px)/1 'Space Grotesk',Inter,system-ui,sans-serif;letter-spacing:-.04em;color:#f5b544;font-variant-numeric:tabular-nums}
.yr-big{font:700 clamp(56px,10vw,140px)/1 'Space Grotesk',Inter,system-ui,sans-serif;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.yr-title{margin:0;font:700 clamp(48px,8.5vw,112px)/1.02 'Space Grotesk',Inter,system-ui,sans-serif;letter-spacing:-.03em}
.yr-h2{margin:0;font:700 clamp(40px,6.5vw,88px)/1.04 'Space Grotesk',Inter,system-ui,sans-serif;letter-spacing:-.02em}
.yr-sub{margin:0;font-size:clamp(19px,2.1vw,28px);font-weight:600}
.yr-body{margin:0;font-size:clamp(17px,1.9vw,25px);line-height:1.5;color:#dfe5f2;max-width:860px}
.yr-muted{color:#b9c4dc}
.yr-amber{color:#f5b544}
.yr-col{display:flex;flex-direction:column;gap:14px}
.yr-row{display:flex;flex-wrap:wrap;gap:clamp(24px,5vw,72px);align-items:flex-end}
.yr-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:clamp(16px,2.4vw,28px)}
.yr-card{padding:clamp(20px,2.6vw,32px);border-radius:22px;background:rgba(255,255,255,.06);display:flex;flex-direction:column;gap:10px}
.yr-card b{font:700 clamp(44px,6vw,88px)/1 'Space Grotesk',Inter,system-ui,sans-serif;color:#f5b544;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.yr-card b.sm{font-size:clamp(32px,3.8vw,60px)}
.yr-card span{font-size:clamp(16px,1.7vw,22px);font-weight:600}
.yr-pill{padding:12px 20px;border-radius:14px;background:rgba(255,255,255,.08);font-size:clamp(15px,1.6vw,20px)}
.yr-top3{display:flex;align-items:center;gap:clamp(14px,2.4vw,28px);padding:clamp(14px,1.8vw,22px) clamp(18px,2.4vw,28px);border-radius:18px;background:rgba(255,255,255,.06)}
.yr-top3 .n{font:700 clamp(36px,4.5vw,56px)/1 'Space Grotesk',Inter,sans-serif;color:#f5b544;width:1.2em}
.yr-top3 .name{flex:1;min-width:0;font-size:clamp(20px,2.6vw,32px);font-weight:600;overflow-wrap:anywhere}
.yr-top3 .c{font:700 clamp(26px,3.2vw,40px) 'Space Grotesk',Inter,sans-serif;font-variant-numeric:tabular-nums}
.yr-chart{display:flex;gap:clamp(4px,.8vw,10px);align-items:flex-end;height:clamp(140px,26vh,260px)}
.yr-chart div{display:flex;flex-direction:column;align-items:center;gap:8px;height:100%;justify-content:flex-end}
.yr-chart i{display:block;width:clamp(14px,2.2vw,30px);border-radius:6px 6px 2px 2px;background:#3f5a91;transform-origin:bottom;animation:yr-grow .9s cubic-bezier(.2,.7,.2,1) both}
.yr-chart i.best{background:#f5b544}
.yr-chart small{font-size:12px;color:#b9c4dc}
.yr-badges{display:flex;flex-wrap:wrap;gap:12px}
.yr-badge{display:flex;align-items:center;gap:10px;padding:12px 20px;border-radius:999px;background:rgba(245,181,68,.14);border:1px solid rgba(245,181,68,.4);font-size:clamp(15px,1.6vw,20px);font-weight:600}
.yr-quote{margin:0;flex:1;min-width:min(100%,320px);padding:clamp(22px,3vw,36px) clamp(24px,3.2vw,40px);border-radius:22px;background:rgba(255,255,255,.06);font-size:clamp(19px,2.3vw,30px);line-height:1.4}
.yr-quote footer{margin-top:16px;font-size:clamp(14px,1.4vw,18px);color:#b9c4dc}
.yr-switch{display:flex;border-radius:12px;overflow:hidden;border:1px solid rgba(255,255,255,.25);font-size:18px;font-weight:600}
.yr-switch span{padding:12px 20px;color:#b9c4dc}
.yr-switch span.on{background:#f5b544;color:#0b1b3a}
.yr-cta{min-height:52px;padding:0 28px;border-radius:26px;border:0;background:#f5b544;color:#0b1b3a;font:700 18px Inter,system-ui,sans-serif;cursor:pointer}
.yr-cta:hover{background:#ffd27a}
.yr-preview{position:absolute;left:50%;bottom:84px;transform:translateX(-50%);z-index:2;padding:6px 14px;border-radius:999px;background:rgba(245,181,68,.18);color:#ffd27a;font-size:13px;font-weight:600;white-space:nowrap}
.yr-in{animation:yr-rise .7s cubic-bezier(.2,.7,.2,1) both}
.yr-d1{animation-delay:.25s}.yr-d2{animation-delay:.5s}.yr-d3{animation-delay:.8s}.yr-d4{animation-delay:1.1s}
@keyframes yr-rise{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
@keyframes yr-fill{from{width:0}to{width:100%}}
@keyframes yr-grow{from{transform:scaleY(0)}to{transform:scaleY(1)}}
@media (prefers-reduced-motion: reduce){.yr-in,.yr-chart i{animation:none}}
.yr-miles{display:flex;align-items:center;flex-wrap:wrap;gap:clamp(12px,2vw,20px)}
.yr-miles .m{display:flex;flex-direction:column;gap:6px}
.yr-miles .m b{font:700 clamp(40px,6vw,84px)/1 'Space Grotesk',Inter,sans-serif;color:#f5b544;letter-spacing:-.02em}
.yr-miles .m span{font-size:clamp(15px,1.6vw,20px);color:#dfe5f2}
.yr-miles .line{flex:1 1 40px;min-width:40px;max-width:160px;height:2px;background:rgba(245,181,68,.5)}
/* finale: the year as a garden, one flower per month, then the New Year wish */
.yr-fw{display:flex;flex-wrap:wrap;align-items:center;gap:clamp(16px,4vw,64px)}
.yr-fw-text{flex:1 1 380px;min-width:0;display:flex;flex-direction:column;gap:16px}
.yr-ga{flex:1 1 440px;min-width:0;order:2;max-height:62vh;overflow:visible}
.yr-ga-grow{transform-box:fill-box;transform-origin:center bottom;animation:yr-ga-grow 1s cubic-bezier(.2,.7,.3,1) both}
.yr-ga-bloom{transform-box:fill-box;transform-origin:center;animation:yr-ga-bloom .8s cubic-bezier(.3,.7,.3,1.3) both}
.yr-ga-glow{animation:yr-ga-glow 2.2s 4s ease-in-out infinite alternate both}
.yr-ga-sway{transform-box:fill-box;transform-origin:center bottom;animation:yr-ga-sway 4s 4s ease-in-out infinite alternate}
.yr-ga-tag{animation:yr-rise .8s 3.4s ease-out both}
.yr-fw-in{animation:yr-rise .9s cubic-bezier(.2,.7,.3,1) both}
@keyframes yr-ga-grow{from{transform:scaleY(0)}to{transform:none}}
@keyframes yr-ga-bloom{from{transform:scale(0) rotate(-90deg)}to{transform:none}}
@keyframes yr-ga-glow{from{opacity:.4}to{opacity:1}}
@keyframes yr-ga-sway{from{transform:rotate(-1deg)}to{transform:rotate(1deg)}}
@media (max-width:640px),(max-height:560px){.yr-fw{gap:8px}.yr-ga{order:0;flex:0 0 auto;width:100%;height:min(30vh,240px)}.yr-fw-text{gap:10px}}
@media (prefers-reduced-motion: reduce){.yr-ga-grow,.yr-ga-bloom,.yr-ga-tag,.yr-fw-in{animation-duration:1ms!important;animation-delay:0s!important}.yr-ga-glow,.yr-ga-sway{animation:none!important}}

`;

const Medal = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#f5b544" strokeWidth="2" aria-hidden="true">
    <circle cx="12" cy="9" r="6" /><path d="M8.5 14.5 7 22l5-3 5 3-1.5-7.5" />
  </svg>
);

/* Finale: the year as a garden. One flower per month, as tall as that month's
   services; the busiest month glows and is labelled. A month with no services is a bud. */
const PETAL_COLOURS = ['#f472b6', '#fb923c', '#c084fc', '#60a5fa'];
const MonthGarden = ({ months, best }) => {
  const max = Math.max(...months, 1);
  const base = 430;
  return (
    <svg className="yr-ga" viewBox="0 0 680 470" role="img"
      aria-label={`Your year as a garden: ${months.map((v, k) => `${MONTHS[k]} ${v}`).join(', ')}`}>
      <defs><radialGradient id="yrGaHalo" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#fde68a" stopOpacity=".55" /><stop offset="1" stopColor="#fde68a" stopOpacity="0" /></radialGradient></defs>
      <path d="M0 434 C200 424 420 430 680 420 V470 H0 Z" fill="rgba(255,255,255,.06)" />
      <g className="yr-ga-sway">
        {months.map((v, k) => {
          const x = 40 + k * 54;
          const delay = 0.3 + k * 0.18;
          const label = <text x={x} y={458} textAnchor="middle" fontSize="15" fontWeight="600" fill="#b9c4dc">{MONTHS[k][0]}</text>;
          if (!v) {
            return (
              <g key={k}>
                <g className="yr-ga-grow" style={{ animationDelay: `${delay}s` }}>
                  <path d={`M${x} ${base} V${base - 26}`} stroke="#16a34a" strokeWidth="4" strokeLinecap="round" />
                  <ellipse cx={x} cy={base - 32} rx="6" ry="9" fill="#22c55e" />
                </g>
                {label}
              </g>
            );
          }
          // every month with work is a full flower, however small
          const share = v / max;
          const h = 80 + Math.round(240 * share);
          const top = base - h;
          const r = 11 + 13 * Math.sqrt(share);
          const isBest = k + 1 === best;
          const colour = isBest ? '#f5b544' : PETAL_COLOURS[k % PETAL_COLOURS.length];
          const leafY = Math.round(base - h * 0.45);
          return (
            <g key={k}>
              <g className="yr-ga-grow" style={{ animationDelay: `${delay}s` }}>
                <path d={`M${x} ${base} V${top}`} stroke="#16a34a" strokeWidth="4" strokeLinecap="round" />
                <path d={`M${x} ${leafY} C${x + 14} ${leafY - 14} ${x + 28} ${leafY - 8} ${x + 30} ${leafY} C${x + 18} ${leafY + 4} ${x + 8} ${leafY + 2} ${x} ${leafY} Z`} fill="#16a34a" />
              </g>
              <g className="yr-ga-bloom" style={{ animationDelay: `${delay + 0.9}s` }}>
                {isBest && <circle className="yr-ga-glow" cx={x} cy={top} r={r * 3} fill="url(#yrGaHalo)" />}
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <circle key={n} cx={x + r * 0.9 * Math.cos((n * Math.PI) / 3)} cy={top + r * 0.9 * Math.sin((n * Math.PI) / 3)} r={r * 0.62} fill={colour} />
                ))}
                <circle cx={x} cy={top} r={r * 0.45} fill="#7c2d12" />
              </g>
              {isBest && (
                <g className="yr-ga-tag">
                  <rect x={x - 70} y={top - r - 54} width="140" height="38" rx="19" fill="#f5b544" />
                  <text x={x} y={top - r - 29} textAnchor="middle" fontSize="16" fontWeight="800" fill="#0b1b3a">{MONTHS[k]} · {n0(v)}</text>
                </g>
              )}
              {label}
            </g>
          );
        })}
      </g>
    </svg>
  );
};

/** The slides this person gets, in order. Each: { key, render() }. */
const buildSlides = (r, message, { preview, onFinish }) => {
  const name = firstName(r.name);
  const year = r.year;
  const next = year + 1;
  const slides = [];
  const add = (key, render, seconds = SECONDS) => slides.push({ key, render, seconds });

  add('intro', () => (
    <div className="yr-col" style={{ gap: 20 }}>
      <div className="yr-in yr-kicker">Hi {name},</div>
      <h1 className="yr-in yr-d1 yr-title">{preview ? `${year} so far.` : `${year} is a wrap.`}</h1>
      <p className="yr-in yr-d2 yr-body yr-muted">
        {preview ? 'A look at the year so far — this is how the recap will look in January.' : 'Before we start the new year, here’s a look at everything you did for our customers this year.'}
      </p>
    </div>
  ));

  if (r.first?.service && r.services > 1) {
    add('first', () => (
      <div className="yr-col" style={{ gap: 18 }}>
        <div className="yr-in yr-kicker">Where it began</div>
        <h2 className="yr-in yr-d1 yr-h2">Your first service of {year}: <span className="yr-amber">{r.first.service}</span></h2>
        <div className="yr-in yr-d2 yr-sub yr-muted">on {dayMonth(r.first.date)}. {plural(r.services - 1, 'more', 'more')} followed.</div>
      </div>
    ));
  }

  if (r.services > 0) {
    const max = Math.max(...r.months, 1);
    const best = r.best_month?.month;
    add('services', () => (
      <div className="yr-row">
        <div className="yr-col" style={{ flex: '1 1 300px' }}>
          <div className="yr-in yr-kicker">This year you completed</div>
          <div className="yr-in yr-d1 yr-huge">{n0(r.services)}</div>
          <div className="yr-in yr-d2 yr-sub">{r.services === 1 ? 'service' : 'services'}</div>
          {r.per_day >= 1 && (
            <div className="yr-in yr-d3 yr-kicker">About {n0(r.per_day)} on every day you worked.</div>
          )}
        </div>
        <div className="yr-in yr-d2 yr-chart" role="img" aria-label={`Services by month: ${r.months.map((v, i) => `${MONTHS[i]} ${v}`).join(', ')}`}>
          {r.months.map((v, i) => (
            <div key={MONTHS[i]}>
              <i className={i + 1 === best ? 'best' : ''} style={{ height: `${Math.max(v ? 4 : 2, Math.round((v / max) * 100))}%`, animationDelay: `${0.5 + i * 0.04}s` }} />
              <small aria-hidden="true">{MONTHS[i][0]}</small>
            </div>
          ))}
        </div>
      </div>
    ));
  }

  if (r.milestones?.length) {
    add('milestones', () => (
      <div className="yr-col" style={{ gap: 26 }}>
        <div className="yr-in yr-kicker">Milestones</div>
        <div className="yr-miles">
          {r.milestones.map((m, k) => (
            <React.Fragment key={m.n}>
              {k > 0 && <div className={`yr-in yr-d${Math.min(k + 1, 4)} line`} aria-hidden="true" />}
              <div className={`yr-in yr-d${Math.min(k + 1, 4)} m`}><b>{ordinal(m.n)}</b><span>{dayMonth(m.date)} · {m.service}</span></div>
            </React.Fragment>
          ))}
        </div>
        <div className="yr-in yr-d3 yr-kicker">Every hundredth service is a little milestone.</div>
      </div>
    ));
  }

  if (r.biggest_day?.services >= 5) {
    add('biggest', () => (
      <div className="yr-col">
        <div className="yr-in yr-kicker">Your biggest day</div>
        <div className="yr-in yr-d1 yr-huge">{n0(r.biggest_day.services)}</div>
        <div className="yr-in yr-d2 yr-sub">services on {dayMonth(r.biggest_day.date, true)}</div>
        <div className="yr-in yr-d3 yr-kicker">One day, {plural(r.biggest_day.services, 'customer')} looked after.</div>
      </div>
    ));
  }

  if (r.top_services?.length) {
    add('top', () => (
      <div className="yr-col" style={{ gap: 'clamp(14px,2vw,24px)' }}>
        <div className="yr-in yr-kicker">{r.top_services.length === 1 ? 'Your most-done service' : 'Your most-done services'}</div>
        {r.top_services.map((t, i) => (
          <div key={t.name} className={`yr-in yr-d${i + 1} yr-top3`}>
            <div className="n">{i + 1}</div>
            <div className="name">{t.name}</div>
            <div className="c">{n0(t.count)}</div>
          </div>
        ))}
      </div>
    ));
  }

  const v = r.variety || {};
  if (v.services >= 5) {
    add('variety', () => (
      <div className="yr-col">
        <div className="yr-in yr-kicker">The all-rounder</div>
        <div className="yr-in yr-d1 yr-huge">{n0(v.services)}</div>
        <div className="yr-in yr-d2 yr-sub">different services{v.kinds > v.services ? `, ${n0(v.kinds)} kinds in all` : ''}</div>
        {v.from && v.to && v.from !== v.to && (
          <div className="yr-in yr-d3 yr-kicker">From {v.from} to {v.to}, you knew how.</div>
        )}
      </div>
    ));
  }

  if (r.customers > 0) {
    add('customers', () => (
      <div className="yr-grid" style={{ gap: 'clamp(28px,5vw,56px)' }}>
        <div className="yr-col">
          <div className="yr-in yr-kicker">You served</div>
          <div className="yr-in yr-d1 yr-big yr-amber">{n0(r.customers)}</div>
          <div className="yr-in yr-d2 yr-sub">{r.customers === 1 ? 'customer' : 'different customers'}</div>
        </div>
        {r.returning > 0 && (
          <div className="yr-col">
            <div className="yr-in yr-d2 yr-kicker">And</div>
            <div className="yr-in yr-d3 yr-big">{n0(r.returning)}</div>
            <div className="yr-in yr-d4 yr-sub">came back to you again</div>
          </div>
        )}
      </div>
    ));
  }

  if (r.reminders >= 3) {
    add('reminders', () => (
      <div className="yr-col">
        <div className="yr-in yr-kicker">Looking ahead</div>
        <div className="yr-in yr-d1 yr-huge">{n0(r.reminders)}</div>
        <div className="yr-in yr-d2 yr-sub">customers will be reminded before a document expires</div>
        <div className="yr-in yr-d3 yr-kicker">because you saved the expiry date.</div>
      </div>
    ));
  }

  if (r.collected?.total > 0) {
    add('collected', () => (
      <div className="yr-col">
        <div className="yr-in yr-kicker">Payments you collected</div>
        <div className="yr-in yr-d1 yr-huge" style={{ fontSize: 'clamp(56px,10.5vw,150px)' }}>{inr(r.collected.total)}</div>
        <div className="yr-in yr-d2" style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 16 }}>
          {r.collected.cash > 0 && <div className="yr-pill"><b>{inr(r.collected.cash)}</b> cash</div>}
          {r.collected.online > 0 && <div className="yr-pill"><b>{inr(r.collected.online)}</b> UPI and online</div>}
        </div>
      </div>
    ));
  }

  const a = r.attendance || {};
  const rh = r.rhythm || {};
  const rhythmPills = [
    rh.weekday && rh.weekday_services > 0 && `${plural(rh.weekday_services, 'service')} on ${WEEKDAYS[rh.weekday]}s`,
    rh.hour != null && `Busiest hour: ${hourLabel(rh.hour)} to ${hourLabel((rh.hour + 1) % 24)}`,
    rh.streak >= 3 && `${n0(rh.streak)} working days in a row`,
  ].filter(Boolean);
  const showRhythm = r.services >= 20 && rh.weekday && rhythmPills.length > 0;
  const Rhythm = ({ cls = 'yr-d3', big = false }) => (
    <div className={`yr-in ${cls} yr-col`} style={{ gap: big ? 22 : 14 }}>
      <div className={big ? 'yr-h2' : 'yr-sub'}><span className="yr-amber">{WEEKDAYS[rh.weekday]}s</span> were your day</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>{rhythmPills.map((t) => <div key={t} className="yr-pill">{t}</div>)}</div>
    </div>
  );
  if (a.present_days === 0 && showRhythm) {
    add('rhythm', () => (
      <div className="yr-col" style={{ gap: 24 }}>
        <div className="yr-in yr-kicker">Your rhythm</div>
        <Rhythm cls="yr-d1" big />
      </div>
    ));
  }
  if (a.present_days > 0) {
    add('attendance', () => (
      <div className="yr-col" style={{ gap: 24 }}>
        <div className="yr-in yr-kicker">Showing up, all year</div>
        <div className="yr-grid">
          <div className="yr-in yr-d1 yr-card"><b>{n0(a.present_days)}</b><span>{a.present_days === 1 ? 'day' : 'days'} at the centre</span></div>
          {a.on_time_pct != null && a.on_time_pct >= 80 && (
            <div className="yr-in yr-d2 yr-card"><b>{a.on_time_pct}%</b><span>of days on time</span></div>
          )}
          {a.full_weeks > 0 && (
            <div className="yr-in yr-d3 yr-card"><b>{n0(a.full_weeks)}</b><span>full-attendance {a.full_weeks === 1 ? 'week' : 'weeks'}</span></div>
          )}
        </div>
        {showRhythm && <Rhythm />}
      </div>
    ));
  }

  const b = r.badges || {};
  if (b.total > 0) {
    add('badges', () => (
      <div className="yr-col" style={{ gap: 24 }}>
        <div className="yr-in yr-kicker">Badges you earned in {year}</div>
        <div className="yr-in yr-d1 yr-h2" style={{ fontSize: 'clamp(36px,5vw,64px)' }}>
          {plural(b.total, 'badge')}{b.crowns > 0 ? ` · ${plural(b.crowns, 'crown')}` : ''}
        </div>
        <div className="yr-in yr-d2 yr-badges">
          {b.list.map((x) => (
            <div key={x.key} className="yr-badge"><Medal />{x.name}{x.count > 1 ? ` ×${x.count}` : ''}</div>
          ))}
        </div>
        {r.best_month?.services > 0 && (
          <div className="yr-in yr-d3 yr-kicker">Your busiest month: {MONTHS[r.best_month.month - 1]}, with {plural(r.best_month.services, 'service')}.</div>
        )}
      </div>
    ));
  }

  // Only good news here: the average shows when it's 4★ or more; otherwise
  // the count of 4★ and 5★ reviews (if any) and a kind comment.
  const rv = r.reviews || {};
  const showAvg = rv.count > 0 && rv.rating != null && rv.rating >= 4;
  const good = rv.good ?? 0;
  if (showAvg || good > 0) {
    add('reviews', () => (
      <div className="yr-row" style={{ alignItems: 'center' }}>
        <div className="yr-col" style={{ gap: 10 }}>
          {showAvg ? (
            <>
              <div className="yr-in yr-kicker">Customers rated you</div>
              <div className="yr-in yr-d1 yr-huge">{rv.rating.toFixed(1)}</div>
              <div className="yr-in yr-d2 yr-kicker">from {plural(rv.count, 'review')}</div>
            </>
          ) : (
            <>
              <div className="yr-in yr-kicker">Happy customers</div>
              <div className="yr-in yr-d1 yr-huge">{n0(good)}</div>
              <div className="yr-in yr-d2 yr-kicker">{good === 1 ? 'customer' : 'customers'} gave you 4 or 5 stars</div>
            </>
          )}
        </div>
        {rv.quote && (
          <blockquote className="yr-in yr-d3 yr-quote">
            “{rv.quote.text}”
            <footer>— a customer, {MONTHS[rv.quote.month - 1]}</footer>
          </blockquote>
        )}
      </div>
    ));
  }

  const c = r.centre;
  if (c && c.services > 0) {
    add('centre', () => (
      <div className="yr-col" style={{ gap: 24 }}>
        <div className="yr-in yr-kicker">Together, {c.name || 'your centre'} in {year}</div>
        <div className="yr-grid">
          <div className="yr-in yr-d1 yr-card"><b>{n0(c.services)}</b><span>services</span></div>
          <div className="yr-in yr-d1 yr-card"><b>{n0(c.customers)}</b><span>customers</span></div>
          {c.collected > 0 && <div className="yr-in yr-d2 yr-card"><b className={inr(c.collected).length > 7 ? 'sm' : ''}>{inr(c.collected)}</b><span>collected</span></div>}
          {c.team > 0 && <div className="yr-in yr-d2 yr-card"><b>{n0(c.team)}</b><span>people on the team</span></div>}
        </div>
        {c.reviews > 0 && c.rating != null && c.rating >= 4 && (
          <div className="yr-in yr-d3 yr-kicker">Customers gave the centre {c.rating.toFixed(1)} stars across {plural(c.reviews, 'review')}.</div>
        )}
      </div>
    ));
  }

  // The finale: their year as a garden, then the New Year wish and the centre's note.
  const garden = r.services > 0 && r.months?.some((m) => m > 0);
  add('wish', () => (
    <div className="yr-fw">
      {garden && <MonthGarden months={r.months} best={r.best_month?.month} />}
      <div className="yr-fw-text">
        <h2 className="yr-fw-in yr-h2" style={{ animationDelay: '.5s', fontSize: 'clamp(36px,5.2vw,72px)' }}>Happy New Year, {name}.</h2>
        {garden && (
          <div className="yr-fw-in yr-kicker yr-amber" style={{ animationDelay: '1.2s' }}>
            Your year as a garden: one flower for each month, as tall as the services you did in it.
          </div>
        )}
        <p className="yr-fw-in yr-body" style={{ animationDelay: '3.8s', whiteSpace: 'pre-line' }}>{message?.text}</p>
        {message?.signature && (
          <div className="yr-fw-in yr-amber" style={{ animationDelay: '4.6s', fontSize: 20, fontWeight: 600 }}>— {message.signature}</div>
        )}
      </div>
    </div>
  ), 11);

  add('welcome', () => (
    <div className="yr-col" style={{ gap: 22 }}>
      <h2 className="yr-in yr-title" style={{ fontSize: 'clamp(44px,8vw,104px)' }}>Welcome to <span className="yr-amber">{next}</span>.</h2>
      <p className="yr-in yr-d1 yr-body">
        Track Service, payments, expenses and the other year-based pages now start fresh for {next}. Anything
        still unfinished from {year} comes along with you, and customers and their documents are all still here.
        Need something from last year? Pick {year} in the year box on that page.
      </p>
      <div className="yr-in yr-d2" style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center' }}>
        <div className="yr-switch" aria-hidden="true"><span>{year}</span><span className="on">{next}</span></div>
        <button type="button" className="yr-cta" onClick={onFinish}>{preview ? 'Close preview' : `Start ${next}`}</button>
      </div>
    </div>
  ));

  return slides;
};

export default function YearRecap({ recap, message, onClose, preview = false }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const rootRef = useRef(null);
  const closedRef = useRef(false);

  const finish = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    onClose?.();
  }, [onClose]);

  const slides = useMemo(() => buildSlides(recap, message, { preview, onFinish: finish }), [recap, message, preview, finish]);
  const last = slides.length - 1;
  const go = useCallback((d) => setI((x) => Math.min(last, Math.max(0, x + d))), [last]);

  // Moves on by itself; stops on the last slide so the "Start" button stays.
  useEffect(() => {
    if (paused || i >= last) return undefined;
    const t = setTimeout(() => go(1), (slides[i]?.seconds || SECONDS) * 1000);
    return () => clearTimeout(t);
  }, [i, paused, last, go, slides]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const lastFocus = document.activeElement;
    rootRef.current?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
      if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
    };
  }, []);

  const onKey = (e) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(); }
    else if (e.key === ' ' && e.target === rootRef.current) { e.preventDefault(); setPaused((p) => !p); }
    else if (e.key === 'Tab') {
      // keep focus inside the recap
      const f = rootRef.current?.querySelectorAll('button:not([disabled])');
      if (!f?.length) return;
      const first = f[0], end = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === rootRef.current)) { e.preventDefault(); end.focus(); }
      else if (!e.shiftKey && document.activeElement === end) { e.preventDefault(); first.focus(); }
    }
  };

  const slide = slides[i];
  const label = `${recap.centre_name ? `${recap.centre_name} · ` : ''}${recap.year} recap`;

  return createPortal(
    <div
      ref={rootRef}
      className={`yr-root${paused ? ' paused' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Your ${recap.year} year recap`}
      tabIndex={-1}
      onKeyDown={onKey}
      style={{ outline: 'none' }}
    >
      <style>{CSS}</style>
      <div className="yr-glow" aria-hidden="true" />
      <div className="yr-top">
        <div className="yr-segs" aria-hidden="true">
          {slides.map((s, k) => (
            <div key={`${s.key}-${k === i ? i : 'x'}`} className={`yr-seg${k < i ? ' done' : k === i && i < last ? ' now' : k === i ? ' done' : ''}`} style={{ '--yr-s': `${s.seconds}s` }}><i /></div>
          ))}
        </div>
        <div className="yr-bar">
          <div className="yr-label">{label}</div>
          <div className="yr-btns">
            {i < last && (
              <button type="button" className="yr-btn" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
                {paused ? 'Play' : 'Pause'}
              </button>
            )}
            <button type="button" className="yr-btn" onClick={finish}>{preview ? 'Close' : 'Skip'}</button>
          </div>
        </div>
      </div>

      <div className="yr-stage" key={slide.key} aria-live="polite">
        {slide.render()}
      </div>

      <div className="yr-foot">
        <button type="button" className="yr-round" onClick={() => go(-1)} disabled={i === 0} aria-label="Previous slide">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="yr-count">{i + 1} / {slides.length}</div>
        <button type="button" className="yr-round" onClick={() => go(1)} disabled={i === last} aria-label="Next slide">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </button>
      </div>
      {preview && <div className="yr-preview">Preview · this year so far</div>}
    </div>,
    document.body,
  );
}
