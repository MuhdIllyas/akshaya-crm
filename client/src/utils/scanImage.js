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

/** Apply the chosen look. colour: "colour" | "grey" | "bw"; clarity: "original" | "enhance" | "sharpen". */
export function applyLook(img, { colour = "colour", clarity = "enhance" } = {}) {
  if (clarity === "enhance" || clarity === "sharpen") enhance(img);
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
