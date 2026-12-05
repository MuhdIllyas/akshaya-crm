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

const CSS = `
.yr-root{position:fixed;inset:0;z-index:1000;background:#0b1b3a;color:#f4f6fb;font-family:Inter,system-ui,-apple-system,'Segoe UI',sans-serif;display:flex;flex-direction:column;overflow:hidden}
.yr-root *{box-sizing:border-box}
.yr-glow{position:absolute;inset:-20%;background:radial-gradient(circle at 80% 15%,rgba(245,181,68,.16),transparent 45%),radial-gradient(circle at 10% 90%,rgba(63,90,145,.45),transparent 50%);pointer-events:none}
.yr-top{position:relative;z-index:2;padding:16px clamp(16px,3vw,32px) 0}
.yr-segs{display:flex;gap:6px}
.yr-seg{flex:1;height:4px;border-radius:2px;background:rgba(255,255,255,.22);overflow:hidden}
.yr-seg i{display:block;height:100%;width:0;background:#f5b544}
.yr-seg.done i{width:100%}
.yr-seg.now i{animation:yr-fill ${SECONDS}s linear forwards}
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
.yr-preview{position:absolute;left:50%;bottom:24px;transform:translateX(-50%);z-index:2;padding:6px 14px;border-radius:999px;background:rgba(245,181,68,.18);color:#ffd27a;font-size:13px;font-weight:600;white-space:nowrap}
.yr-in{animation:yr-rise .7s cubic-bezier(.2,.7,.2,1) both}
.yr-d1{animation-delay:.25s}.yr-d2{animation-delay:.5s}.yr-d3{animation-delay:.8s}.yr-d4{animation-delay:1.1s}
@keyframes yr-rise{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
@keyframes yr-fill{from{width:0}to{width:100%}}
@keyframes yr-grow{from{transform:scaleY(0)}to{transform:scaleY(1)}}
@media (prefers-reduced-motion: reduce){.yr-in,.yr-chart i{animation:none}}
@media (max-width:640px){.yr-preview{bottom:84px}}
`;

const Medal = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#f5b544" strokeWidth="2" aria-hidden="true">
    <circle cx="12" cy="9" r="6" /><path d="M8.5 14.5 7 22l5-3 5 3-1.5-7.5" />
  </svg>
);

/** The slides this person gets, in order. Each: { key, render() }. */
const buildSlides = (r, message, { preview, onFinish }) => {
  const name = firstName(r.name);
  const year = r.year;
  const next = year + 1;
  const slides = [];
  const add = (key, render) => slides.push({ key, render });

  add('intro', () => (
    <div className="yr-col" style={{ gap: 20 }}>
      <div className="yr-in yr-kicker">Hi {name},</div>
      <h1 className="yr-in yr-d1 yr-title">{preview ? `${year} so far.` : `${year} is a wrap.`}</h1>
      <p className="yr-in yr-d2 yr-body yr-muted">
        {preview ? 'A look at the year so far — this is how the recap will look in January.' : 'Before we start the new year, here’s a look at everything you did for our customers this year.'}
      </p>
    </div>
  ));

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

  add('thanks', () => (
    <div className="yr-col" style={{ gap: 24, maxWidth: 920 }}>
      <div className="yr-in yr-kicker">A note from the centre</div>
      <h2 className="yr-in yr-d1 yr-h2">Thank you, {name}.</h2>
      <p className="yr-in yr-d2 yr-body" style={{ whiteSpace: 'pre-line' }}>{message?.text}</p>
      {message?.signature && <div className="yr-in yr-d3 yr-amber" style={{ fontSize: 20, fontWeight: 600 }}>— {message.signature}</div>}
    </div>
  ));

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
    const t = setTimeout(() => go(1), SECONDS * 1000);
    return () => clearTimeout(t);
  }, [i, paused, last, go]);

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
            <div key={`${s.key}-${k === i ? i : 'x'}`} className={`yr-seg${k < i ? ' done' : k === i && i < last ? ' now' : k === i ? ' done' : ''}`}><i /></div>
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
