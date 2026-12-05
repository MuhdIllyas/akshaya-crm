// src/components/files/formFieldDetect.js
// Finds the spots to fill on a PDF form from its text, for the filler's side panel.
// Free and offline: it looks for a printed label followed by a dotted/underscored line
// ("Name of father ..........", "Mobile: ______"), for "[  ]" tick boxes, and for a short
// label ending in a colon with blank space after it. Scanned forms have no text, and many
// Malayalam PDFs use old fonts whose text can't be read back; for those the filler learns
// the spots from where staff type instead (see the template "learn" route).
//
// Positions are PDF points at scale 1 from the page's top-left (pdf.js viewport space),
// the same space the filler uses for everything else.
import { Util } from 'pdfjs-dist';

// A field's text sits on this fraction of the box height (just above the dots or line).
export const FIELD_BASELINE = 0.78;

const LEADER_RE = /(\.{4,}|…{2,}|_{3,}|-{6,}|─{3,})/g;
const TICK_RE = /\[\s*\]|☐|□|❑/g;
const MIN_LEADER_WIDTH = 24;   // shorter runs are punctuation, not a blank to fill
const LINE_TOLERANCE = 0.45;   // two items are on one line when their baselines are this close (× font size)

// The page's text as [{ str, x, y (baseline), w, size, family }].
export const readPageText = async (page, viewport) => {
  const content = await page.getTextContent();
  const out = [];
  for (const item of content.items) {
    if (!item.str || !item.str.trim()) continue;
    const m = Util.transform(viewport.transform, item.transform);
    const size = Math.hypot(m[2], m[3]) || item.height || 10;
    const family = content.styles?.[item.fontName]?.fontFamily || 'sans-serif';
    out.push({ str: item.str, x: m[4], y: m[5], w: (item.width || 0) * viewport.scale, size, family });
  }
  return out;
};

// Width of text in a font family, in any unit (only ratios are used). In the browser this
// measures on a canvas; without one, every character counts the same.
let measureCtx;
export const browserMeasure = (text, family) => {
  if (typeof document === 'undefined') return text.length;
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx.font = `100px ${family || 'sans-serif'}`;
  return measureCtx.measureText(text).width;
};

// "1. Name of the applicant :-" → "Name of the applicant"
export const cleanLabel = (s) => {
  let t = String(s || '')
    .replace(/(\.{2,}|…+|_{2,}|-{3,}|─+|\[\s*\]|☐|□|❑)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(\(?[0-9]{1,2}[).]|\(?[a-z][).]|\(?[ivx]{1,4}[).])\s+/i, '')
    .replace(/[\s:;,\-–—=]+$/, '')
    .trim();
  if (t.length > 60) {
    t = t.slice(-60);
    const sp = t.indexOf(' ');
    if (sp > 0 && sp < 20) t = t.slice(sp + 1);
  }
  return t;
};

const sameLine = (a, b) => Math.abs(a.y - b.y) < Math.max(a.size, b.size) * LINE_TOLERANCE;

// The text just left of x on the same line (a label printed as its own item).
const labelLeftOf = (texts, ref, x) => {
  let best = null;
  for (const t of texts) {
    if (t === ref || !sameLine(t, ref)) continue;
    const right = t.x + t.w;
    if (right > x + 2 || x - right > 60) continue;
    if (!best || right > best.x + best.w) best = t;
  }
  return best ? cleanLabel(best.str) : '';
};

// For a spot staff filled by hand: the nearest printed text to its left on the same line,
// otherwise just above it.
export const guessLabel = (texts, box) => {
  const baseline = box.y + box.h * FIELD_BASELINE;
  const ref = { y: baseline, size: box.h / 1.3 };
  let left = null;
  for (const t of texts) {
    if (!sameLine(t, ref)) continue;
    const right = t.x + t.w;
    if (right > box.x + 6 || box.x - right > 160) continue;
    if (!left || right > left.x + left.w) left = t;
  }
  const fromLeft = left ? cleanLabel(left.str) : '';
  if (fromLeft) return fromLeft;
  let above = null;
  for (const t of texts) {
    const dy = baseline - t.y;
    if (dy <= ref.size * 0.5 || dy > ref.size * 2.2) continue;
    if (t.x > box.x + box.w || t.x + t.w < box.x - 20) continue;
    if (!above || t.y > above.y) above = t;
  }
  return above ? cleanLabel(above.str) : '';
};

const boxFor = (page, x0, x1, t, kind) => {
  const size = Math.min(12, Math.max(8, t.size));
  if (kind === 'tick') {
    const s = Math.max(8, Math.min(16, x1 - x0, t.size * 1.1));
    return { page, kind, x: (x0 + x1) / 2 - s / 2, y: t.y - t.size * 0.8, w: s, h: s, size };
  }
  const h = size * 1.35;
  return { page, kind, x: x0 + 1, y: t.y - 1 - h * FIELD_BASELINE, w: Math.max(10, x1 - x0 - 2), h, size };
};

const overlaps = (a, b) => {
  if (a.page !== b.page) return false;
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return ix * iy > 0.5 * Math.min(a.w * a.h, b.w * b.h);
};

// pagesText: one readPageText() result per page; pageWidths: each page's width in points.
// measure(text, family) gives relative text widths, to find where inside an item a dotted
// line starts (dots are much narrower than letters).
export const detectFields = (pagesText, pageWidths = [], measure = browserMeasure) => {
  const fields = [];
  const add = (f) => {
    if (fields.some(o => overlaps(o, f))) return;
    // A dotted line split across two text items: join it to the field just before it.
    const prev = fields[fields.length - 1];
    if (prev && f.kind === 'text' && prev.kind === 'text' && prev.page === f.page
      && Math.abs(prev.y - f.y) < 2 && f.x - (prev.x + prev.w) < 8 && f.x > prev.x) {
      prev.w = f.x + f.w - prev.x;
      return;
    }
    fields.push(f);
  };

  pagesText.forEach((texts, page) => {
    const sorted = [...texts].sort((a, b) => (sameLine(a, b) ? a.x - b.x : a.y - b.y));
    for (const t of sorted) {
      const whole = measure(t.str, t.family) || t.str.length;
      const charX = (i) => t.x + t.w * (i === 0 ? 0 : measure(t.str.slice(0, i), t.family) / whole);

      // Dotted / underscored blanks, labelled by the text before them
      LEADER_RE.lastIndex = 0;
      let m, prevEnd = 0;
      while ((m = LEADER_RE.exec(t.str))) {
        const x0 = charX(m.index), x1 = charX(m.index + m[0].length);
        const before = cleanLabel(t.str.slice(prevEnd, m.index));
        prevEnd = m.index + m[0].length;
        if (x1 - x0 < MIN_LEADER_WIDTH) continue;
        const label = before || labelLeftOf(texts, t, x0);
        add({ ...boxFor(page, x0, x1, t, 'text'), label });
      }

      // [ ] tick boxes, labelled by the text before them (or after, for "[ ] Yes")
      TICK_RE.lastIndex = 0;
      let lastEnd = 0;
      while ((m = TICK_RE.exec(t.str))) {
        const x0 = charX(m.index), x1 = charX(m.index + m[0].length);
        let label = cleanLabel(t.str.slice(lastEnd, m.index));
        if (!label) label = cleanLabel(t.str.slice(m.index + m[0].length).split(/\[|☐|□|❑/)[0]);
        if (!label) label = labelLeftOf(texts, t, x0);
        lastEnd = m.index + m[0].length;
        add({ ...boxFor(page, x0, x1, t, 'tick'), label });
      }

      // "Mobile:" with nothing after it on the line: a blank to the right of the colon
      const str = t.str.trim();
      if (/[:：]$/.test(str) && str.length >= 3 && str.length <= 40 && !/[:：].*[:：]$/.test(str.slice(0, -1))) {
        const end = t.x + t.w;
        const next = texts
          .filter(o => o !== t && sameLine(o, t) && o.x >= end - 1)
          .reduce((a, o) => (a == null || o.x < a ? o.x : a), null);
        const pageRight = (pageWidths[page] || 595) - 36;
        const limit = Math.min(next ?? pageRight, end + 6 + 240, pageRight);
        if (limit - (end + 6) >= 70) add({ ...boxFor(page, end + 6, limit, t, 'text'), label: cleanLabel(str) });
      }
    }
  });

  return fields.slice(0, 300).map((f, i) => ({
    id: `a${f.page}-${Math.round(f.x)}-${Math.round(f.y)}-${i}`,
    label: f.label || '',
    kind: f.kind,
    page: f.page,
    x: +f.x.toFixed(1), y: +f.y.toFixed(1), w: +f.w.toFixed(1), h: +f.h.toFixed(1),
    size: +f.size.toFixed(1),
    uses: 0,
    source: 'auto',
  }));
};

// Reading order: page, then line, then left to right.
export const readingOrder = (a, b) => (a.page - b.page)
  || (Math.abs(a.y - b.y) > Math.min(a.h, b.h) * 0.5 ? a.y - b.y : a.x - b.x);
