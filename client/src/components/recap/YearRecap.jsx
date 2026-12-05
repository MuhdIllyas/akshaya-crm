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
/* finale: a flower and a New Year wish */
.yr-fw{display:flex;flex-wrap:wrap;align-items:center;gap:clamp(8px,3vw,48px);position:relative}
.yr-fw-bg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0}
.yr-fw-scene{flex:0 1 380px;min-width:220px;max-height:58vh;overflow:visible;position:relative;z-index:1}
.yr-fw-text{flex:1 1 420px;min-width:0;display:flex;flex-direction:column;gap:16px;position:relative;z-index:1}
.yr-fw-ml{font-family:'Noto Sans Malayalam','Nirmala UI',Kartika,Inter,sans-serif;font-size:clamp(20px,2.4vw,30px);font-weight:700;color:#f5b544}
.yr-fw-walk{animation:yr-fw-walk 2.4s cubic-bezier(.2,.7,.3,1) both}
.yr-fw-bob{animation:yr-fw-bob .4s ease-in-out 6 alternate both}
.yr-fw-arm{transform-box:view-box;transform-origin:318px 352px;animation:yr-fw-arm 1s 2.5s cubic-bezier(.3,.7,.3,1.2) both}
.yr-fw-bloom{transform-box:fill-box;transform-origin:center;animation:yr-fw-bloom .9s 3.3s ease-out both}
.yr-fw-glow{animation:yr-fw-glow 2.4s 3.4s ease-in-out infinite alternate both}
.yr-fw-dawn{transform-box:fill-box;transform-origin:center bottom;animation:yr-fw-dawn 4s ease-out both}
.yr-fw-star{animation:yr-fw-tw 2.6s ease-in-out infinite alternate}
.yr-fw-petal{animation:yr-fw-fall 7s linear infinite both}
.yr-fw-in{animation:yr-rise .9s cubic-bezier(.2,.7,.3,1) both}
@keyframes yr-fw-walk{from{transform:translateX(-460px);opacity:0}15%{opacity:1}to{transform:none;opacity:1}}
@keyframes yr-fw-bob{from{transform:none}to{transform:translateY(-7px)}}
@keyframes yr-fw-arm{from{transform:none}to{transform:rotate(-98deg)}}
@keyframes yr-fw-bloom{from{transform:scale(.2);opacity:0}to{transform:none;opacity:1}}
@keyframes yr-fw-glow{from{opacity:.35}to{opacity:.85}}
@keyframes yr-fw-dawn{from{transform:scaleY(.2);opacity:0}to{transform:none;opacity:1}}
@keyframes yr-fw-tw{from{opacity:.25}to{opacity:1}}
@keyframes yr-fw-fall{0%{transform:translate(0,-60px) rotate(0);opacity:0}10%{opacity:.9}100%{transform:translate(-90px,780px) rotate(320deg);opacity:0}}
@media (max-width:640px),(max-height:560px){.yr-fw{gap:4px}.yr-fw-scene{flex:0 0 auto;width:auto;height:min(30vh,260px);min-width:0}.yr-fw-text{gap:10px}}
@media (prefers-reduced-motion: reduce){.yr-fw-walk,.yr-fw-bob,.yr-fw-arm,.yr-fw-bloom,.yr-fw-glow,.yr-fw-dawn,.yr-fw-in{animation-duration:1ms!important;animation-delay:0s!important;animation-iteration-count:1!important}.yr-fw-star,.yr-fw-petal{animation:none!important;opacity:0}}

`;

const Medal = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#f5b544" strokeWidth="2" aria-hidden="true">
    <circle cx="12" cy="9" r="6" /><path d="M8.5 14.5 7 22l5-3 5 3-1.5-7.5" />
  </svg>
);

/* Finale backdrop: stars, the new year's dawn over the backwaters, palms, falling petals. */
const STARS = [[120, 80, 2, 0], [260, 150, 1.5, 0.6], [430, 60, 2, 1.2], [610, 120, 1.5, 0.3], [820, 70, 2, 1.6], [1010, 140, 1.5, 0.9], [1180, 90, 2, 2], [720, 220, 1.2, 1.4]];
const PETALS = [[520, 3.8, '#fbbf24'], [700, 4.6, '#f59e0b'], [860, 5.3, '#fbbf24'], [1020, 4.1, '#fde68a'], [1180, 6, '#f59e0b'], [420, 6.7, '#fde68a'], [620, 7.4, '#fbbf24'], [960, 8.1, '#f59e0b']];
const WishBackdrop = () => (
  <svg className="yr-fw-bg" viewBox="0 0 1280 720" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs>
      <radialGradient id="yrFwSun" cx="50%" cy="100%" r="70%"><stop offset="0" stopColor="#fbbf24" stopOpacity=".5" /><stop offset=".5" stopColor="#f97316" stopOpacity=".16" /><stop offset="1" stopColor="#0b1b3a" stopOpacity="0" /></radialGradient>
    </defs>
    <g fill="#fff">{STARS.map(([x, y, r, d]) => <circle key={x} className="yr-fw-star" cx={x} cy={y} r={r} style={{ animationDelay: `${d}s` }} />)}</g>
    <rect className="yr-fw-dawn" x="0" y="300" width="1280" height="300" fill="url(#yrFwSun)" />
    <rect x="0" y="600" width="1280" height="120" fill="#0f2147" />
    <path d="M0 600 H1280" stroke="#fbbf24" strokeOpacity=".35" strokeWidth="2" />
    <g stroke="#fbbf24" strokeOpacity=".18" strokeWidth="2" strokeLinecap="round"><path d="M640 630 H760" /><path d="M700 660 H860" /><path d="M560 690 H660" /></g>
    <g fill="none" stroke="#06102a" strokeWidth="10" strokeLinecap="round"><path d="M1130 600 C1120 520 1135 450 1170 380" /><path d="M1060 600 C1065 540 1050 490 1020 440" /></g>
    <g fill="#06102a">
      <path d="M1170 380 C1120 360 1090 380 1070 410 C1110 385 1140 385 1170 380 Z" /><path d="M1170 380 C1210 350 1250 360 1270 390 C1235 372 1205 372 1170 380 Z" /><path d="M1170 380 C1160 340 1175 315 1200 300 C1185 330 1180 350 1170 380 Z" /><path d="M1170 380 C1140 395 1125 425 1125 455 C1140 420 1150 400 1170 380 Z" />
      <path d="M1020 440 C985 420 955 430 940 455 C970 440 995 438 1020 440 Z" /><path d="M1020 440 C1050 415 1085 418 1100 440 C1072 430 1045 432 1020 440 Z" /><path d="M1020 440 C1015 410 1028 390 1048 380 C1036 405 1030 420 1020 440 Z" />
    </g>
    {PETALS.map(([x, d, c]) => <ellipse key={x} className="yr-fw-petal" cx={x} cy="0" rx="5" ry="9" fill={c} style={{ animationDelay: `${d}s` }} />)}
  </svg>
);

/* A person walks in and raises a flower that opens and glows. */
const FLOWER = [[404, 452, 9, 15, 0, '#fbbf24'], [404, 484, 9, 15, 0, '#fbbf24'], [388, 468, 15, 9, 0, '#fbbf24'], [420, 468, 15, 9, 0, '#fbbf24'],
  [393, 457, 8, 13, -45, '#f59e0b'], [415, 457, 8, 13, 45, '#f59e0b'], [393, 479, 8, 13, 45, '#f59e0b'], [415, 479, 8, 13, -45, '#f59e0b']];
const FlowerGiver = () => (
  <svg className="yr-fw-scene" viewBox="200 200 300 420" aria-hidden="true">
    <defs><radialGradient id="yrFwHalo" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#fde68a" stopOpacity=".9" /><stop offset="1" stopColor="#fde68a" stopOpacity="0" /></radialGradient></defs>
    <g className="yr-fw-walk"><g className="yr-fw-bob">
      <ellipse cx="300" cy="604" rx="70" ry="8" fill="#000" fillOpacity=".25" />
      <rect x="280" y="480" width="14" height="118" rx="7" fill="#7c4a2d" />
      <rect x="306" y="480" width="14" height="118" rx="7" fill="#7c4a2d" />
      <path d="M262 600 h34 v-8 h-30 z" fill="#1e293b" /><path d="M302 600 h36 v-8 h-32 z" fill="#1e293b" />
      <path d="M270 352 Q300 336 330 352 L350 500 Q300 512 250 500 Z" fill="#0d9488" />
      <path d="M262 420 Q300 430 340 420" stroke="#fbbf24" strokeWidth="5" fill="none" strokeLinecap="round" />
      <rect x="276" y="352" width="16" height="104" rx="8" fill="#0f766e" transform="rotate(8 284 352)" />
      <rect x="292" y="318" width="16" height="22" rx="6" fill="#8d5a3b" />
      <circle cx="300" cy="296" r="34" fill="#8d5a3b" />
      <path d="M266 294 C266 262 286 252 304 254 C326 256 338 272 336 292 C326 280 310 276 292 278 C280 280 272 286 266 294 Z" fill="#1c1917" />
      <circle cx="276" cy="262" r="14" fill="#1c1917" />
      <circle cx="314" cy="296" r="3.2" fill="#1c1917" />
      <path d="M306 312 Q314 318 322 312" stroke="#1c1917" strokeWidth="3" fill="none" strokeLinecap="round" />
      <g className="yr-fw-arm">
        <rect x="310" y="352" width="16" height="110" rx="8" fill="#0f766e" />
        <circle cx="318" cy="468" r="10" fill="#8d5a3b" />
        <path d="M326 468 C350 466 368 470 392 468" stroke="#16a34a" strokeWidth="4" fill="none" strokeLinecap="round" />
        <path d="M352 468 C356 456 368 454 372 458 C366 462 360 466 352 468 Z" fill="#16a34a" />
        <g className="yr-fw-bloom">
          <circle className="yr-fw-glow" cx="404" cy="468" r="40" fill="url(#yrFwHalo)" />
          {FLOWER.map(([cx, cy, rx, ry, rot, fill]) => (
            <ellipse key={`${cx}-${cy}`} cx={cx} cy={cy} rx={rx} ry={ry} fill={fill} transform={rot ? `rotate(${rot} ${cx} ${cy})` : undefined} />
          ))}
          <circle cx="404" cy="468" r="7" fill="#b45309" />
        </g>
      </g>
    </g></g>
  </svg>
);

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

  // The finale: someone brings a flower, then the New Year wish and the centre's note.
  add('wish', () => (
    <>
      <WishBackdrop />
      <div className="yr-fw">
        <FlowerGiver />
        <div className="yr-fw-text">
          <div className="yr-fw-in yr-fw-ml" lang="ml" style={{ animationDelay: '3.6s' }}>പുതുവത്സരാശംസകൾ</div>
          <h2 className="yr-fw-in yr-h2" style={{ animationDelay: '4.1s', fontSize: 'clamp(36px,5.6vw,76px)' }}>Happy New Year, {name}.</h2>
          <p className="yr-fw-in yr-body" style={{ animationDelay: '4.9s', whiteSpace: 'pre-line' }}>{message?.text}</p>
          {message?.signature && (
            <div className="yr-fw-in yr-amber" style={{ animationDelay: '5.7s', fontSize: 20, fontWeight: 600 }}>— {message.signature}</div>
          )}
        </div>
      </div>
    </>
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
