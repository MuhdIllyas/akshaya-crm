// src/components/files/formFieldDetect.js
// Finds the spots to fill on a PDF form from its text, for the filler's side panel.
// Free and offline: it looks for a printed label followed by a dotted/underscored line
// ("Name of father ..........", "Mobile: ______"), for "[  ]" tick boxes, and for a short
// label ending in a colon with blank space after it.
//
// Real forms are messier than that, so it also copes with:
// - dotted lines stored as many separate pieces ("…", "…", ".", "…"), as on the Ration Card form;
// - labels split into several text pieces ("Name of the minor" + " child:"), common in
//   Malayalam PDFs where pdf.js breaks words between glyph clusters;
// - labels printed after the blank ("……………(name of the father/mother)");
// - follow-on lines of a multi-line blank (Address), named "Address (line 2)";
// - old ASCII Malayalam fonts (ML-TT etc.) whose text reads back as "Pn Ã bn se": the blanks
//   are still found, but the garbled labels are left out.
// Scanned forms have no text at all; for those the filler learns the spots from where staff
// type (see the template "learn" route), or an admin draws them in "Edit fields".
//
// Positions are PDF points at scale 1 from the page's top-left (pdf.js viewport space),
// the same space the filler uses for everything else.
import { Util } from 'pdfjs-dist';

// A field's text sits on this fraction of the box height (just above the dots or line).
export const FIELD_BASELINE = 0.78;

// Any mix of dot characters ("……..…" is common), underscores, long dashes or box lines.
// Dot runs must add up to at least 4 dots (see isBlankRun).
const LEADER_RE = /((?:[.․‥…⋯·•∙]\s?){2,}[.․‥…⋯·•∙]|_{3,}|-{6,}|─{3,})/g;
const DOT_WEIGHT = { '…': 3, '⋯': 3, '‥': 2 };
const isBlankRun = (run) => {
  if (/[_─-]/.test(run[0])) return true;
  return [...run].reduce((n, ch) => n + (ch === ' ' ? 0 : DOT_WEIGHT[ch] || 1), 0) >= 4;
};
const LEADER_ONLY_RE = /^[.․‥…⋯_\-─·•∙\s]+$/;
const TICK_RE = /\[\s*\]|☐|□|❑/g;
const MIN_LEADER_WIDTH = 24;   // shorter runs are punctuation, not a blank to fill
const LINE_TOLERANCE = 0.45;   // two items are on one line when their baselines are this close (× font size)
const WORD_GAP = 1.2;          // pieces further apart than this (× font size) are not one label
const GOOD_LABEL_RE = /[A-Za-z\p{Script=Malayalam}]{3,}/u;
// Typical widths of leader characters, in em, to place a dotted run that ends a text piece.
const LEADER_EM = { '.': 0.28, '․': 0.28, '‥': 0.56, '…': 1, '⋯': 1, '_': 0.5, '-': 0.33, '─': 1, '·': 0.28, '•': 0.35, '∙': 0.28, ' ': 0.25 };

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

// "1. Name of the applicant :-" → "Name of the applicant"; "(name of the father)" → "name of the father"
// Old-style chillu letters (consonant + virama + ZWJ, or a bare virama as many PDFs store them)
// → the atomic chillu, so "വില്ലേജില്‍" reads as "വില്ലേജിൽ".
const CHILLU = [['ണ', 'ൺ'], ['ന', 'ൻ'], ['ര', 'ർ'], ['ല', 'ൽ'], ['ള', 'ൾ']];
const normaliseMalayalam = (s) => CHILLU.reduce(
  (t, [c, ch]) => t
    .replace(new RegExp(c + '\\u0D4D\\u200D', 'gu'), ch)                          // with a joiner: anywhere
    .replace(new RegExp(c + '\\u0D4D(?=$|[^\\u0D00-\\u0D7F])', 'gu'), ch), // bare: at a word's end
  s);

export const cleanLabel = (s) => {
  // PDFs with broken Malayalam text maps put control characters and "!" in place of glyphs.
  // eslint-disable-next-line no-control-regex
  let t = normaliseMalayalam(String(s || '').replace(/[\u0000-\u001F\u007F!]/g, ''))
    .replace(/((?:[.․‥]\s?){2,}|[…⋯]+|_{2,}|-{3,}|─+|\[\s*\]|☐|□|❑)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s/.,:;\-–—)]+/, '')
    .replace(/^(\(?[0-9]{1,2}[).]|\(?[a-z][).]|\(?[ivx]{1,4}[).])\s+/i, '')
    .replace(/[\s:;,\-–—=(]+$/, '')
    .replace(/^[([]\s*/, '')
    .replace(/\s*[)\]]$/, '')
    .trim();
  if (t.length > 60) {
    t = t.slice(-60);
    const sp = t.indexOf(' ');
    if (sp > 0 && sp < 20) t = t.slice(sp + 1);
  }
  return t;
};

const goodLabel = (s) => GOOD_LABEL_RE.test(s || '') && !looksBrokenLabel(s);

// Malayalam vowel signs, virama, anusvara etc.: they never start a word in real text.
const isMalayalamMark = (cp) => (cp >= 0x0D00 && cp <= 0x0D03) || (cp >= 0x0D3B && cp <= 0x0D44)
  || (cp >= 0x0D46 && cp <= 0x0D4D) || cp === 0x0D57 || cp === 0x0D62 || cp === 0x0D63;

// A label read from a PDF whose Malayalam text is broken ("വർഷ ായി", "പേ$"): show "Field N" instead.
export const looksBrokenLabel = (label) => {
  const s = String(label || '').trim();
  if (!s) return true;
  if (/[$!\uFFFD]/.test(s) || [...s].some(ch => ch.codePointAt(0) < 0x20)) return true;
  return s.split(/\s+/).some(word => word && isMalayalamMark(word.codePointAt(0)));
};

// Field numbers in form order (page, line, left to right), for "Field 7" in the panel and on the form.
export const fieldNumbers = (fields) => {
  const map = new Map();
  [...fields].sort(readingOrder).forEach((f, i) => map.set(f.id, i + 1));
  return map;
};

// What staff see for a field: its label, or "Field N" when it has none or the label is broken.
// Malayalam read back from a PDF is often wrong in ways no check can catch (a vowel sign stored as
// another letter: "ചെയ്യുന്ന" → "ണെയ്യുന്ന"), so Malayalam labels the system found itself are
// not shown; a name an admin typed in "Edit fields" (source 'manual') is.
const autoMalayalam = (f) => f.source !== 'manual' && /\p{Script=Malayalam}/u.test(f.label || '');

export const fieldTitle = (f, number, multiPage = false) => (looksBrokenLabel(f.label) || autoMalayalam(f)
  ? `Field ${number}${multiPage ? ` (page ${f.page + 1})` : ''}`
  : f.label.trim());

// Old Malayalam fonts map glyphs onto Latin-1 codes ("Pn Ã bn se"): such a page's text can't be
// shown as labels.
export const looksGarbled = (texts) => {
  let letters = 0, odd = 0;
  for (const t of texts) {
    for (const ch of t.str) {
      if (/[A-Za-z\u00C0-\u00FF\p{Script=Malayalam}]/u.test(ch)) letters++;
      if (/[\u00A1-\u00FF]/.test(ch)) odd++;
    }
  }
  return letters > 20 && odd / letters > 0.04;
};

const sameLine = (a, b) => Math.abs(a.y - b.y) < Math.max(a.size, b.size) * LINE_TOLERANCE;

// The page's text in lines (top to bottom), each left to right, with runs of dot-only pieces
// joined into one piece.
const toLines = (texts) => {
  const sorted = [...texts].filter(t => t.w > 0.5 || t.str.trim().length > 1).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const t of sorted) {
    const line = lines.find(l => sameLine(l[0], t));
    if (line) line.push(t); else lines.push([t]);
  }
  return lines.map(line => {
    line.sort((a, b) => a.x - b.x);
    const merged = [];
    for (const t of line) {
      const prev = merged[merged.length - 1];
      const leaderOnly = LEADER_ONLY_RE.test(t.str);
      const touching = prev && t.x - (prev.x + prev.w) <= Math.max(3, t.size * 0.4);
      // dots continuing a dotted run: one piece (also when the run started inside a text piece)
      if (touching && leaderOnly && (prev.leaderOnly || /[.․‥…⋯_·•∙]$/.test(prev.str))) {
        prev.str += t.str;
        prev.w = t.x + t.w - prev.x;
        continue;
      }
      merged.push({ ...t, leaderOnly });
    }
    return merged;
  });
};

const hasLeader = (s) => {
  LEADER_RE.lastIndex = 0;
  let m;
  while ((m = LEADER_RE.exec(s))) if (isBlankRun(m[0])) return true;
  return false;
};
const hasTick = (s) => { TICK_RE.lastIndex = 0; return TICK_RE.test(s); };

// Text printed just left of piece i on its line, joined across pieces (stops at a blank or a gap).
const textLeftOf = (line, i) => {
  let out = '', right = line[i].x;
  for (let j = i - 1; j >= 0; j--) {
    const t = line[j];
    if (t.leaderOnly || hasLeader(t.str) || hasTick(t.str)) break;
    const gap = right - (t.x + t.w);
    if (gap > t.size * WORD_GAP) break;
    out = t.str + (gap > t.size * 0.12 && !/\s$/.test(t.str) && !/^\s/.test(out) ? ' ' : '') + out;
    right = t.x;
    if (out.length > 90) break;
  }
  return out;
};

// Is the text just left of piece i itself preceded by another blank on the line?
const blankBeforeText = (line, i) => {
  let right = line[i].x;
  for (let j = i - 1; j >= 0; j--) {
    const t = line[j];
    if (t.leaderOnly || hasLeader(t.str)) return true;
    if (right - (t.x + t.w) > t.size * WORD_GAP) return false;
    right = t.x;
  }
  return false;
};

// Text printed just right of piece i on its line.
const textRightOf = (line, i) => {
  let out = '', left = line[i].x + line[i].w;
  for (let j = i + 1; j < line.length; j++) {
    const t = line[j];
    if (t.leaderOnly) break;
    const gap = t.x - left;
    if (gap > t.size * WORD_GAP) break;
    LEADER_RE.lastIndex = 0;
    let m;
    while ((m = LEADER_RE.exec(t.str)) && !isBlankRun(m[0]));
    const part = m ? t.str.slice(0, m.index) : t.str;
    out += (gap > t.size * 0.12 && out && !/\s$/.test(out) ? ' ' : '') + part;
    if (m || out.length > 90) break;
    left = t.x + t.w;
  }
  return out;
};

// Malayalam linking words that follow a blank without naming it ("……… എന്ന" = "… called").
const LINK_WORDS = new Set(['എന്ന', 'എന്നീ', 'എന്നിവ', 'ആണ്', 'ആയ', 'ആയി', 'ഉള്ള', 'മുതൽ', 'വരെ', 'ഞാൻ', 'എന്നും', 'ആകുന്നു']);
const firstWords = (s, n) => s.split(' ').slice(0, n).join(' ');
// Text ending like this is the label of the blank that follows it ("വീട്ടു നം ………", "Name: ………").
const ENDS_AS_LABEL_RE = /(നം|നമ്പർ|നമ്പര്|പേര്|തീയതി|വയസ്സ്|No\.?|:|：)\s*$/u;

// A label from the text around a blank. English forms put it before the blank, falling back to
// text after it ("……(name of the father)"). Malayalam forms usually put it after
// ("……… വില്ലേജിൽ" = "in ……… village"), unless that is only a linking word.
// beforeTaken: the text before is preceded by another blank, so on a Malayalam form it most
// likely names that blank ("……… വില്ലേജിൽ ……… എന്ന").
const pickLabel = (before, after, malayalam, beforeTaken = false) => {
  const b = cleanLabel(before);
  const a = cleanLabel(after);
  if (malayalam) {
    const tail = b.split(' ').slice(-3).join(' ');
    // "വീട്ടു നം ……… റേഷൻ കാർഡ് നം ………": the text before is a label, the text after belongs
    // to the next blank.
    if (goodLabel(b) && (ENDS_AS_LABEL_RE.test(before.trim()) || ENDS_AS_LABEL_RE.test(after.trim()))) return tail;
    const lead = firstWords(a, 2);
    if (goodLabel(lead) && !LINK_WORDS.has(firstWords(a, 1))) return lead;
    return goodLabel(b) && !beforeTaken ? tail : '';
  }
  if (goodLabel(b)) return b;
  if (goodLabel(a)) return a;
  return '';
};

// pdf.js reads some Malayalam PDFs as glyph pieces with no width and out of order
// ("സ്ഥലത്ത്" → "ലത്ത്" + "സ്ഥ" at one spot). Labels from such a page would be jumbled.
const unreliableMalayalam = (texts) => {
  const ml = texts.filter(t => /\p{Script=Malayalam}/u.test(t.str));
  if (!ml.length) return false;
  const zero = ml.filter(t => t.w < 1).length;
  return zero >= 3 || zero / ml.length > 0.1;
};

// Is a page's text mostly Malayalam?
const isMalayalamPage = (texts) => {
  let ml = 0, latin = 0;
  for (const t of texts) {
    for (const ch of t.str) {
      if (/\p{Script=Malayalam}/u.test(ch)) ml++;
      else if (/[A-Za-z]/.test(ch)) latin++;
    }
  }
  return ml > latin;
};

// For a spot staff filled by hand: the printed text to its left on the same line, otherwise
// just above it.
export const guessLabel = (texts, box) => {
  if (looksGarbled(texts) || unreliableMalayalam(texts)) return '';
  const baseline = box.y + box.h * FIELD_BASELINE;
  const ref = { y: baseline, size: Math.max(6, box.h / 1.3) };
  const lines = toLines(texts);
  const line = lines.find(l => sameLine(l[0], ref));
  if (line) {
    // pieces ending left of the box, nearest last
    const idx = line.reduce((best, t, j) => (t.x + t.w <= box.x + 6 && box.x - (t.x + t.w) < 160 ? j : best), -1);
    if (idx >= 0 && !line[idx].leaderOnly) {
      const label = cleanLabel(textLeftOf(line, idx) + line[idx].str);
      if (goodLabel(label)) return label;
    }
  }
  let above = null;
  for (const l of lines) {
    const dy = baseline - l[0].y;
    if (dy <= ref.size * 0.5 || dy > ref.size * 2.2) continue;
    const near = l.filter(t => !t.leaderOnly && t.x <= box.x + box.w && t.x + t.w >= box.x - 20);
    if (near.length && (!above || l[0].y > above[0].y)) above = near;
  }
  const label = above ? cleanLabel(above.map(t => t.str).join(' ')) : '';
  return goodLabel(label) ? label : '';
};

const boxFor = (page, x0, x1, t, kind) => {
  const size = Math.min(12, Math.max(8, t.size));
  if (kind === 'tick') {
    const s = Math.max(8, Math.min(16, x1 - x0, t.size * 1.1));
    return { page, kind, x: (x0 + x1) / 2 - s / 2, y: t.y - t.size * 0.8, w: s, h: s, size };
  }
  const h = size * 1.35;
  return { page, kind, x: x0, y: t.y - 1 - h * FIELD_BASELINE, w: Math.max(10, x1 - x0), h, size };
};

const overlaps = (a, b) => {
  if (a.page !== b.page) return false;
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return ix * iy > 0.5 * Math.min(a.w * a.h, b.w * b.h);
};

// pagesText: one readPageText() result per page; pageWidths: each page's width in points.
// measure(text, family) gives relative text widths, to find where inside a piece a dotted
// line starts (dots are much narrower than letters).
export const detectFields = (pagesText, pageWidths = [], measure = browserMeasure) => {
  const fields = [];
  const add = (f) => {
    if (fields.some(o => overlaps(o, f))) return;
    // A dotted line split across two pieces: join it to the field just before it.
    const prev = fields[fields.length - 1];
    if (prev && f.kind === 'text' && prev.kind === 'text' && prev.page === f.page
      && Math.abs(prev.y - f.y) < 2 && f.x - (prev.x + prev.w) < 8 && f.x > prev.x) {
      prev.w = f.x + f.w - prev.x;
      if (!prev.label && f.label) prev.label = f.label;
      return;
    }
    fields.push(f);
  };

  pagesText.forEach((texts, page) => {
    const garbled = looksGarbled(texts) || unreliableMalayalam(texts);
    const malayalam = !garbled && isMalayalamPage(texts);
    const label = (before, after, beforeTaken) => (garbled ? '' : pickLabel(before, after, malayalam, beforeTaken));
    const pageRight = (pageWidths[page] || 595) - 36;

    for (const line of toLines(texts)) {
      line.forEach((t, i) => {
        // A piece that is nothing but dots: the whole piece is the blank.
        if (t.leaderOnly) {
          if (t.w >= MIN_LEADER_WIDTH && (/[^\s-]/.test(t.str) || /-{6,}/.test(t.str))) {
            add({ ...boxFor(page, t.x + 1.5, t.x + t.w, t, 'text'), label: label(textLeftOf(line, i), textRightOf(line, i), blankBeforeText(line, i)), lineStart: !malayalam && !cleanLabel(textLeftOf(line, i)) });
          }
          return;
        }

        const whole = measure(t.str, t.family) || t.str.length;
        const ratioX = (k) => t.x + t.w * (k === 0 ? 0 : measure(t.str.slice(0, k), t.family) / whole);

        // Dotted / underscored blanks inside a piece of text
        LEADER_RE.lastIndex = 0;
        let m, prevEnd = 0;
        const runs = [];
        while ((m = LEADER_RE.exec(t.str))) if (isBlankRun(m[0])) runs.push({ index: m.index, text: m[0] });
        runs.forEach((run, r) => {
          const end = run.index + run.text.length;
          const atEnd = t.str.slice(end).trim().length === 0;
          let x0 = ratioX(run.index), x1 = ratioX(end);
          if (atEnd) {
            // The run ends the piece: its end is exact; count back by the dots' own width,
            // which is more reliable than the measured share of the piece.
            x1 = t.x + t.w;
            const est = [...run.text].reduce((sum, ch) => sum + (LEADER_EM[ch] ?? 0.5), 0) * t.size;
            x0 = Math.max(x0, x1 - est);
          }
          const before = (prevEnd === 0 ? textLeftOf(line, i) : '') + t.str.slice(prevEnd, run.index);
          const nextStart = runs[r + 1]?.index ?? t.str.length;
          const after = t.str.slice(end, nextStart) + (atEnd ? textRightOf(line, i) : '');
          const beforeTaken = prevEnd > 0 || blankBeforeText(line, i);
          prevEnd = end;
          if (x1 - x0 < MIN_LEADER_WIDTH) return;
          add({ ...boxFor(page, x0 + 1.5, x1, t, 'text'), label: label(before, after, beforeTaken), lineStart: !malayalam && !t.str.slice(0, run.index).trim() && !cleanLabel(textLeftOf(line, i)) });
        });

        // [ ] tick boxes, labelled by the text before them (or after, for "[ ] Yes")
        TICK_RE.lastIndex = 0;
        let lastEnd = 0;
        while ((m = TICK_RE.exec(t.str))) {
          const x0 = ratioX(m.index), x1 = ratioX(m.index + m[0].length);
          const before = (lastEnd === 0 ? textLeftOf(line, i) : '') + t.str.slice(lastEnd, m.index);
          const after = t.str.slice(m.index + m[0].length).split(/\[|☐|□|❑/)[0];
          lastEnd = m.index + m[0].length;
          add({ ...boxFor(page, x0, x1, t, 'tick'), label: label(before, after) });
        }

        // "Mobile:" (or "Mobile" + ":") with nothing after it on the line: a blank right of the colon
        const str = t.str.trim();
        if (/[:：]$/.test(str) && !hasLeader(str)) {
          const text = cleanLabel((str.length <= 2 ? textLeftOf(line, i) : '') + str);
          if (text.length >= 2 && text.length <= 40) {
            const end = t.x + t.w;
            const next = line.slice(i + 1).find(o => o.x >= end - 1);
            const limit = Math.min(next ? next.x : pageRight, end + 6 + 240, pageRight);
            if (limit - (end + 6) >= 70) add({ ...boxFor(page, end + 6, limit, t, 'text'), label: garbled ? '' : text });
          }
        }
      });
    }
  });

  // Follow-on lines of a multi-line blank (Address): an unlabelled blank with no label text just
  // left of it (it starts its line or its column), right under a labelled one in the same column,
  // takes its label with "(line 2)", "(line 3)", … English forms only: Malayalam PDFs often report
  // their text positions too loosely to tell.
  const ordered = [...fields].sort(readingOrder);
  for (const f of ordered) {
    if (f.label || f.kind !== 'text' || !f.lineStart) continue;
    const above = ordered.filter(o => o !== f && o.kind === 'text' && o.page === f.page && o.label
      && f.y - o.y > 0 && f.y - o.y < o.h * 2.4
      && Math.min(o.x + o.w, f.x + f.w) - Math.max(o.x, f.x) > Math.min(o.w, f.w) * 0.5)
      .sort((a, b) => b.y - a.y)[0];
    if (!above) continue;
    const m = above.label.match(/^(.*) \(line (\d+)\)$/);
    f.label = m ? `${m[1]} (line ${Number(m[2]) + 1})` : `${above.label} (line 2)`;
  }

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
export function readingOrder(a, b) {
  return (a.page - b.page)
    || (Math.abs(a.y - b.y) > Math.min(a.h, b.h) * 0.5 ? a.y - b.y : a.x - b.x);
}
