/* Image work for Scan to desk (pages/staff/StaffScan.jsx). Everything here is plain
   maths on pixel arrays ({ data, width, height }, the shape of a canvas ImageData),
   so it runs the same in a test as in the browser. `data` is changed in place. */

const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

/** Colour → grey. */
export function toGrey(img) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const y = Math.round(lum(d, i));
    d[i] = d[i + 1] = d[i + 2] = y;
  }
  return img;
}

/** Auto levels: stretch so the darkest 1% becomes black and the lightest 1% white.
    Makes a dull phone photo of a page look like a scan. Keeps colours. */
export function enhance(img) {
  const d = img.data;
  const hist = new Uint32Array(256);
  const total = d.length / 4;
  for (let i = 0; i < d.length; i += 4) hist[Math.round(lum(d, i))] += 1;
  const cut = total * 0.01;
  let lo = 0, hi = 255, acc = 0;
  for (; lo < 255; lo += 1) { acc += hist[lo]; if (acc > cut) break; }
  acc = 0;
  for (; hi > 0; hi -= 1) { acc += hist[hi]; if (acc > cut) break; }
  if (hi - lo < 16) return img; // a flat image: nothing sensible to stretch
  const scale = 255 / (hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = (d[i] - lo) * scale;       // Uint8ClampedArray clamps to 0..255
    d[i + 1] = (d[i + 1] - lo) * scale;
    d[i + 2] = (d[i + 2] - lo) * scale;
  }
  return img;
}

/** Sharpen (3×3). `amount` 0..1. */
export function sharpen(img, amount = 0.6) {
  const { data: d, width: w, height: h } = img;
  if (w < 3 || h < 3) return img;
  const src = new Uint8ClampedArray(d);
  const centre = 1 + 4 * amount;
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        d[i + c] = centre * src[i + c]
          - amount * (src[i + c - 4] + src[i + c + 4] + src[i + c - w * 4] + src[i + c + w * 4]);
      }
    }
  }
  return img;
}

/** Pure black and white, decided against the local brightness (Bradley's method), so
    a shadow across the page doesn't turn half of it black. */
export function blackWhite(img, { window: win, threshold = 0.15 } = {}) {
  const { data: d, width: w, height: h } = img;
  const half = Math.max(4, Math.floor((win || Math.max(w, h) / 16) / 2));
  // integral image of the brightness
  const sum = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) {
    let row = 0;
    for (let x = 0; x < w; x += 1) {
      row += lum(d, (y * w + x) * 4);
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row;
    }
  }
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.max(0, y - half), y1 = Math.min(h, y + half + 1);
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.max(0, x - half), x1 = Math.min(w, x + half + 1);
      const area = (x1 - x0) * (y1 - y0);
      const local = sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0];
      const i = (y * w + x) * 4;
      const v = lum(d, i) * area < local * (1 - threshold) ? 0 : 255;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
  }
  return img;
}

/** Apply the chosen look. colour: "colour" | "grey" | "bw"; clarity: "original" | "enhance" | "clean" | "sharpen". */
export function applyLook(img, { colour = "colour", clarity = "enhance" } = {}) {
  if (clarity === "clean") cleanPage(img);
  if (clarity === "enhance" || clarity === "sharpen" || clarity === "clean") enhance(img);
  if (clarity === "sharpen") sharpen(img);
  if (colour === "grey") toGrey(img);
  if (colour === "bw") blackWhite(img);
  return img;
}

/** Keep a crop (fractions 0..1 of the picture) inside the picture and not too small. */
export function clampCrop(c, min = 0.08) {
  const x = Math.min(Math.max(c.x, 0), 1 - min);
  const y = Math.min(Math.max(c.y, 0), 1 - min);
  const w = Math.min(Math.max(c.w, min), 1 - x);
  const h = Math.min(Math.max(c.h, min), 1 - y);
  return { x, y, w, h };
}

export const SCALES = [1, 0.85, 0.7, 0.55, 0.42, 0.32, 0.24];

/** Find the best-looking file that is no larger than maxBytes.
    `encode(quality, scale)` returns (a promise of) something with a `size`.
    Tries full size first and lowers the JPEG quality; only then makes the picture
    smaller. With no limit it encodes once at high quality.
    Returns { file, quality, scale, fits }. If nothing fits, the smallest one tried. */
export async function fitToSize(encode, maxBytes, { top = 0.92, bottom = 0.35, steps = 5 } = {}) {
  if (!maxBytes || maxBytes <= 0) {
    return { file: await encode(top, 1), quality: top, scale: 1, fits: true };
  }
  let smallest = null;
  let skipAbove = 1; // sizes that are certainly too big are not tried
  for (const scale of SCALES) {
    if (scale > skipAbove && scale !== SCALES[SCALES.length - 1]) continue;
    const best = await encode(top, scale);
    if (best.size <= maxBytes) return { file: best, quality: top, scale, fits: true };
    const low = await encode(bottom, scale);
    if (!smallest || low.size < smallest.file.size) smallest = { file: low, quality: bottom, scale, fits: false };
    if (low.size > maxBytes) {
      // Even the lowest quality is too big here. A file shrinks about with the area, so
      // jump to roughly the size that should fit (with room to spare for the guess).
      skipAbove = scale * Math.sqrt(maxBytes / low.size) * 1.25;
      continue;
    }
    let lo = bottom, hi = top, found = { file: low, quality: bottom };
    for (let i = 0; i < steps; i += 1) {
      const mid = (lo + hi) / 2;
      const f = await encode(mid, scale);
      if (f.size <= maxBytes) { found = { file: f, quality: mid }; lo = mid; } else { hi = mid; }
    }
    return { ...found, scale, fits: true };
  }
  return smallest;
}

export const formatBytes = (n) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

// ---------- corners and straightening ----------
// A quad is four points in the order top left, top right, bottom right, bottom left.
// In the page they are fractions (0..1) of the photo; the warp takes pixels.

export const FULL_QUAD = [[0, 0], [1, 0], [1, 1], [0, 1]];

const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);

/** Area of a quad (positive when the points run clockwise on screen). */
export function quadArea(q) {
  let a = 0;
  for (let i = 0; i < 4; i += 1) {
    const p = q[i], n = q[(i + 1) % 4];
    a += p[0] * n[1] - n[0] * p[1];
  }
  return a / 2;
}

/** True when the four corners make a proper four-sided shape: no corner pushed past
    another, none folded inwards, and not too small to be a page. */
export function validQuad(q, minArea = 0.01) {
  for (let i = 0; i < 4; i += 1) {
    if (cross(q[i], q[(i + 1) % 4], q[(i + 2) % 4]) <= 1e-6) return false;
  }
  return quadArea(q) >= minArea;
}

export const isFullQuad = (q) => q.every((p, i) => Math.abs(p[0] - FULL_QUAD[i][0]) < 0.001 && Math.abs(p[1] - FULL_QUAD[i][1]) < 0.001);

/** True when the quad is an upright rectangle, so a plain crop does the job. */
export const isRectQuad = (q) =>
  Math.abs(q[0][1] - q[1][1]) < 0.002 && Math.abs(q[3][1] - q[2][1]) < 0.002
  && Math.abs(q[0][0] - q[3][0]) < 0.002 && Math.abs(q[1][0] - q[2][0]) < 0.002;

/** Put four points in the order top left, top right, bottom right, bottom left. */
export function orderQuad(pts) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4, cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  const round = [...pts].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let first = 0;
  for (let i = 1; i < 4; i += 1) if (round[i][0] + round[i][1] < round[first][0] + round[first][1]) first = i;
  return [0, 1, 2, 3].map((i) => round[(first + i) % 4]);
}

/** The quad after the photo is turned a quarter turn to the right. */
export const rotateQuad = (q) => {
  const r = (p) => [1 - p[1], p[0]];
  return [r(q[3]), r(q[0]), r(q[1]), r(q[2])];
};

/** Find the document in a small copy of the photo (about 240 px on the long side).
    It looks for the largest area that differs from the colour around the rim of the
    photo, so it needs the page to sit on a table of another colour with a little of
    the table showing on every side. Returns a quad in fractions, or null. */
export function detectCorners(img) {
  const { data: d, width: w, height: h } = img;
  if (w < 24 || h < 24) return null;
  const n = w * h;

  // soften (3×3) so the grain of a table or of the paper doesn't count as an edge
  const soft = new Uint8ClampedArray(n * 3);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let r = 0, g = 0, b = 0, c = 0;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy += 1) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx += 1) {
          const i = (yy * w + xx) * 4;
          r += d[i]; g += d[i + 1]; b += d[i + 2]; c += 1;
        }
      }
      const o = (y * w + x) * 3;
      soft[o] = r / c; soft[o + 1] = g / c; soft[o + 2] = b / c;
    }
  }

  // the colour of the table: the middle value around the rim
  const rim = Math.max(2, Math.round(Math.min(w, h) * 0.03));
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let rimCount = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (x >= rim && x < w - rim && y >= rim && y < h - rim) continue;
      const o = (y * w + x) * 3;
      hist[0][soft[o]] += 1; hist[1][soft[o + 1]] += 1; hist[2][soft[o + 2]] += 1;
      rimCount += 1;
    }
  }
  const table = hist.map((hh) => {
    let acc = 0;
    for (let v = 0; v < 256; v += 1) { acc += hh[v]; if (acc >= rimCount / 2) return v; }
    return 255;
  });

  // how far each pixel is from the table colour, then the best cut between the two groups (Otsu)
  const far = new Uint8Array(n);
  const fh = new Uint32Array(256);
  for (let i = 0; i < n; i += 1) {
    const o = i * 3;
    const v = Math.max(Math.abs(soft[o] - table[0]), Math.abs(soft[o + 1] - table[1]), Math.abs(soft[o + 2] - table[2]));
    far[i] = v; fh[v] += 1;
  }
  let total = 0;
  for (let v = 0; v < 256; v += 1) total += v * fh[v];
  let best = -1, cut = 0, wB = 0, sumB = 0, mLo = 0, mHi = 0;
  for (let v = 0; v < 256; v += 1) {
    wB += fh[v];
    if (!wB) continue;
    const wF = n - wB;
    if (!wF) break;
    sumB += v * fh[v];
    const mB = sumB / wB, mF = (total - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; cut = v; mLo = mB; mHi = mF; }
  }
  if (mHi - mLo < 22) return null; // page and table look alike

  // the largest joined-up area on the page side of the cut
  const label = new Int32Array(n);
  const stack = new Int32Array(n);
  let bestLabel = 0, bestSize = 0, next = 0;
  for (let s = 0; s < n; s += 1) {
    if (far[s] <= cut || label[s]) continue;
    next += 1;
    let top = 0, size = 0;
    stack[top++] = s; label[s] = next;
    while (top) {
      const i = stack[--top];
      size += 1;
      const x = i % w;
      if (x > 0 && far[i - 1] > cut && !label[i - 1]) { label[i - 1] = next; stack[top++] = i - 1; }
      if (x < w - 1 && far[i + 1] > cut && !label[i + 1]) { label[i + 1] = next; stack[top++] = i + 1; }
      if (i >= w && far[i - w] > cut && !label[i - w]) { label[i - w] = next; stack[top++] = i - w; }
      if (i < n - w && far[i + w] > cut && !label[i + w]) { label[i + w] = next; stack[top++] = i + w; }
    }
    if (size > bestSize) { bestSize = size; bestLabel = next; }
  }
  if (bestSize < n * 0.1) return null;

  // its outline: the first and last pixel of each row, then the hull around those
  const pts = [];
  for (let y = 0; y < h; y += 1) {
    let lo = -1, hi = -1;
    for (let x = 0; x < w; x += 1) {
      if (label[y * w + x] === bestLabel) { if (lo < 0) lo = x; hi = x; }
    }
    if (lo >= 0) { pts.push([lo, y]); if (hi !== lo) pts.push([hi + 1, y]); pts.push([lo, y + 1]); pts.push([hi + 1, y + 1]); }
  }
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    const p = pts[i];
    while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  if (hull.length < 4) return null;

  // drop the hull point that matters least until four are left: those are the corners
  while (hull.length > 4) {
    let drop = 0, least = Infinity;
    for (let i = 0; i < hull.length; i += 1) {
      const a = hull[(i + hull.length - 1) % hull.length], b = hull[i], c = hull[(i + 1) % hull.length];
      const area = Math.abs(turn(a, b, c));
      if (area < least) { least = area; drop = i; }
    }
    hull.splice(drop, 1);
  }
  const quad = orderQuad(hull.map((p) => [Math.min(1, Math.max(0, p[0] / w)), Math.min(1, Math.max(0, p[1] / h))]));
  const area = quadArea(quad);
  if (!validQuad(quad, 0.12) || area > 0.985) return null;
  if (bestSize / n < area * 0.72) return null; // the area isn't four-sided (a hand, a shadow…)
  return quad;
}

/** The 3×3 mapping that sends the unit square's corners to the quad's corners.
    Returns [a,b,c,d,e,f,g,h]: x = (a·u + b·v + c) / (g·u + h·v + 1), y likewise with d,e,f. */
export function squareToQuad(q) {
  const from = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const m = [];
  for (let i = 0; i < 4; i += 1) {
    const [u, v] = from[i], [x, y] = q[i];
    m.push([u, v, 1, 0, 0, 0, -u * x, -v * x, x]);
    m.push([0, 0, 0, u, v, 1, -u * y, -v * y, y]);
  }
  for (let c = 0; c < 8; c += 1) {
    let p = c;
    for (let r = c + 1; r < 8; r += 1) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-12) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < 8; r += 1) {
      if (r === c) continue;
      const k = m[r][c] / m[c][c];
      if (k) for (let j = c; j < 9; j += 1) m[r][j] -= k * m[c][j];
    }
  }
  return m.map((row, i) => row[8] / row[i]);
}

/** How big the straightened page should be: the longer of each pair of opposite sides. */
export function quadSize(q, maxSide) {
  const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const w = Math.max(len(q[0], q[1]), len(q[3], q[2]));
  const h = Math.max(len(q[0], q[3]), len(q[1], q[2]));
  const k = Math.min(1, maxSide / Math.max(w, h, 1));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** Pull the four-cornered area out of the photo as a straight, flat rectangle.
    `quad` is in pixels of `src`. Returns a new { data, width, height }. */
export function warpQuad(src, quad, width, height) {
  const out = new Uint8ClampedArray(width * height * 4);
  const m = squareToQuad(quad);
  if (!m) return { data: out, width, height };
  const [a, b, c, d2, e, f, g, hh] = m;
  const { data: s, width: sw, height: sh } = src;
  for (let y = 0; y < height; y += 1) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x += 1) {
      const u = (x + 0.5) / width;
      const k = g * u + hh * v + 1;
      let fx = (a * u + b * v + c) / k - 0.5;
      let fy = (d2 * u + e * v + f) / k - 0.5;
      if (fx < 0) fx = 0; else if (fx > sw - 1) fx = sw - 1;
      if (fy < 0) fy = 0; else if (fy > sh - 1) fy = sh - 1;
      const x0 = fx | 0, y0 = fy | 0;
      const x1 = x0 < sw - 1 ? x0 + 1 : x0, y1 = y0 < sh - 1 ? y0 + 1 : y0;
      const tx = fx - x0, ty = fy - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
      const o = (y * width + x) * 4;
      for (let ch = 0; ch < 3; ch += 1) {
        const top = s[i00 + ch] + (s[i10 + ch] - s[i00 + ch]) * tx;
        const bot = s[i01 + ch] + (s[i11 + ch] - s[i01 + ch]) * tx;
        out[o + ch] = top + (bot - top) * ty;
      }
      out[o + 3] = 255;
    }
  }
  return { data: out, width, height };
}

/** Clean page: make the paper white and take out shadows and uneven light, the way a
    scanner app's "magic colour" does. The paper's brightness is measured patch by
    patch and each pixel is lifted by what its patch is short of white. A patch much
    darker than the rest (a photo on an ID card) is left alone, not washed out. */
export function cleanPage(img) {
  const { data: d, width: w, height: h } = img;
  if (w < 16 || h < 16) return img;
  const cell = Math.max(8, Math.round(Math.max(w, h) / 40));
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  const grid = [new Float32Array(gw * gh), new Float32Array(gw * gh), new Float32Array(gw * gh)];
  const hist = new Uint32Array(256);
  for (let gy = 0; gy < gh; gy += 1) {
    for (let gx = 0; gx < gw; gx += 1) {
      const x0 = gx * cell, y0 = gy * cell, x1 = Math.min(w, x0 + cell), y1 = Math.min(h, y0 + cell);
      const count = (x1 - x0) * (y1 - y0);
      for (let ch = 0; ch < 3; ch += 1) {
        hist.fill(0);
        for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) hist[d[(y * w + x) * 4 + ch]] += 1;
        let acc = 0, v = 255;
        for (; v > 0; v -= 1) { acc += hist[v]; if (acc >= count * 0.15) break; } // the paper, not the ink
        grid[ch][gy * gw + gx] = v;
      }
    }
  }
  for (const gch of grid) {
    // the usual paper level; much darker patches are pictures, not shadow
    const sorted = Float32Array.from(gch).sort();
    const usual = sorted[Math.floor(sorted.length * 0.6)];
    const floor = Math.max(40, usual * 0.55);
    for (let i = 0; i < gch.length; i += 1) if (gch[i] < floor) gch[i] = usual;
    // smooth, so the patches don't show as squares
    for (let pass = 0; pass < 2; pass += 1) {
      const copy = Float32Array.from(gch);
      for (let gy = 0; gy < gh; gy += 1) {
        for (let gx = 0; gx < gw; gx += 1) {
          let s = 0, c = 0;
          for (let yy = Math.max(0, gy - 1); yy <= Math.min(gh - 1, gy + 1); yy += 1) {
            for (let xx = Math.max(0, gx - 1); xx <= Math.min(gw - 1, gx + 1); xx += 1) { s += copy[yy * gw + xx]; c += 1; }
          }
          gch[gy * gw + gx] = s / c;
        }
      }
    }
  }
  for (let y = 0; y < h; y += 1) {
    let fy = (y + 0.5) / cell - 0.5;
    fy = Math.min(Math.max(fy, 0), gh - 1);
    const gy0 = fy | 0, gy1 = Math.min(gh - 1, gy0 + 1), ty = fy - gy0;
    for (let x = 0; x < w; x += 1) {
      let fx = (x + 0.5) / cell - 0.5;
      fx = Math.min(Math.max(fx, 0), gw - 1);
      const gx0 = fx | 0, gx1 = Math.min(gw - 1, gx0 + 1), tx = fx - gx0;
      const i = (y * w + x) * 4;
      for (let ch = 0; ch < 3; ch += 1) {
        const gch = grid[ch];
        const top = gch[gy0 * gw + gx0] + (gch[gy0 * gw + gx1] - gch[gy0 * gw + gx0]) * tx;
        const bot = gch[gy1 * gw + gx0] + (gch[gy1 * gw + gx1] - gch[gy1 * gw + gx0]) * tx;
        const paper = Math.max(1, top + (bot - top) * ty);
        d[i + ch] = (d[i + ch] * 262) / paper; // a touch over 255 so the paper ends up clean white
      }
    }
  }
  return img;
}
