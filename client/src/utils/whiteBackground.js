/* A pure white background for a person's photo (passport photo page).

   The work happens on this phone or computer: Google's MediaPipe finds the person, and
   the maths below turns its coarse outline into a clean edge (hair included) and takes
   the old wall's colour out of that edge, so no grey or coloured line is left around the
   head. The photo is not sent anywhere for this.

   personAlpha(canvas)               -> { data, w, h }: how much of each point is person (0 to 1)
   onWhiteBackground(canvas, alpha)  -> a new canvas, everything that is not person #ffffff

   The engine is about 4 MB over the network, loaded the first time it is needed. */

const SEG_SIDE = 512; // the picture handed to the model
const WORK_SIDE = 1000; // where the edge is refined

let engine = null;
async function segmenter() {
  if (!engine) {
    engine = (async () => {
      const [{ ImageSegmenter }, loader, wasm, model] = await Promise.all([
        import("@mediapipe/tasks-vision"),
        import("@mediapipe/tasks-vision/vision_wasm_internal.js?url"),
        import("@mediapipe/tasks-vision/vision_wasm_internal.wasm?url"),
        import("@/assets/models/person.tflite?url"),
      ]);
      return ImageSegmenter.createFromOptions(
        { wasmLoaderPath: loader.default, wasmBinaryPath: wasm.default },
        { baseOptions: { modelAssetPath: model.default, delegate: "CPU" }, runningMode: "IMAGE", outputConfidenceMasks: true, outputCategoryMask: false }
      );
    })();
    engine.catch(() => { engine = null; }); // no network just now: the next try starts again
  }
  return engine;
}

const canvasOf = (w, h) => {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
};

/** The model's answer for one part of the picture. */
function segment(seg, canvas, x, y, w, h) {
  const k = Math.min(1, SEG_SIDE / Math.max(w, h));
  const c = canvasOf(w * k, h * k);
  c.getContext("2d").drawImage(canvas, x, y, w, h, 0, 0, c.width, c.height);
  const result = seg.segment(c);
  const masks = result.confidenceMasks || [];
  const m = masks[masks.length - 1]; // one mask: person. Two: background, person
  if (!m) { result.close?.(); throw new Error("no mask"); }
  const out = { data: Float32Array.from(m.getAsFloat32Array()), w: m.width, h: m.height };
  result.close?.();
  return out;
}

const sample = (m, u, v) => { // u, v from 0 to 1
  const x = Math.min(Math.max(u * m.w - 0.5, 0), m.w - 1), y = Math.min(Math.max(v * m.h - 0.5, 0), m.h - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, m.w - 1), y1 = Math.min(y0 + 1, m.h - 1);
  const fx = x - x0, fy = y - y0;
  return (m.data[y0 * m.w + x0] * (1 - fx) + m.data[y0 * m.w + x1] * fx) * (1 - fy)
    + (m.data[y1 * m.w + x0] * (1 - fx) + m.data[y1 * m.w + x1] * fx) * fy;
};

/** Only the biggest person stays (someone standing behind goes with the background).
    Returns the mask without the others, and the box around the one that stays. */
export function biggestOnly({ data, w, h }) {
  const label = new Int32Array(w * h);
  const stack = [];
  let best = 0, bestN = 0, next = 0, box = null;
  for (let i = 0; i < label.length; i += 1) {
    if (label[i] || data[i] < 0.5) continue;
    next += 1;
    let n = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack.push(i);
    label[i] = next;
    while (stack.length) {
      const p = stack.pop(), x = p % w, y = (p - x) / w;
      n += 1;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && !label[p - 1] && data[p - 1] >= 0.5) { label[p - 1] = next; stack.push(p - 1); }
      if (x < w - 1 && !label[p + 1] && data[p + 1] >= 0.5) { label[p + 1] = next; stack.push(p + 1); }
      if (y > 0 && !label[p - w] && data[p - w] >= 0.5) { label[p - w] = next; stack.push(p - w); }
      if (y < h - 1 && !label[p + w] && data[p + w] >= 0.5) { label[p + w] = next; stack.push(p + w); }
    }
    if (n > bestN) { bestN = n; best = next; box = { x0: x0 / w, y0: y0 / h, x1: (x1 + 1) / w, y1: (y1 + 1) / h }; }
  }
  if (!best) return { mask: null, box: null, share: 0 };
  // Soft edges next to the person are kept; anything further away is not part of them
  const keep = new Float32Array(w * h);
  for (let i = 0; i < keep.length; i += 1) keep[i] = label[i] === best ? 1 : 0;
  const near = boxBlur(keep, w, h, Math.max(2, Math.round(Math.max(w, h) * 0.03)));
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i += 1) out[i] = near[i] > 0.002 && (label[i] === best || !label[i]) ? data[i] : 0;
  return { mask: { data: out, w, h }, box, share: bestN / (w * h) };
}

/** Average over a (2r+1) square, edges included properly. */
export function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let sum = 0;
    for (let x = 0; x <= Math.min(r, w - 1); x += 1) sum += src[row + x];
    for (let x = 0; x < w; x += 1) {
      const lo = x - r, hi = x + r;
      tmp[row + x] = sum / (Math.min(hi, w - 1) - Math.max(lo, 0) + 1);
      if (hi + 1 < w) sum += src[row + hi + 1];
      if (lo >= 0) sum -= src[row + lo];
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    for (let y = 0; y <= Math.min(r, h - 1); y += 1) sum += tmp[y * w + x];
    for (let y = 0; y < h; y += 1) {
      const lo = y - r, hi = y + r;
      out[y * w + x] = sum / (Math.min(hi, h - 1) - Math.max(lo, 0) + 1);
      if (hi + 1 < h) sum += tmp[(hi + 1) * w + x];
      if (lo >= 0) sum -= tmp[lo * w + x];
    }
  }
  return out;
}

/** Guided filter: the coarse outline pulled onto the real edges in the picture. */
export function guided(guide, mask, w, h, r, eps) {
  const n = guide.length;
  const mul = (a, b) => { const o = new Float32Array(n); for (let i = 0; i < n; i += 1) o[i] = a[i] * b[i]; return o; };
  const mI = boxBlur(guide, w, h, r), mP = boxBlur(mask, w, h, r);
  const mII = boxBlur(mul(guide, guide), w, h, r), mIP = boxBlur(mul(guide, mask), w, h, r);
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    a[i] = (mIP[i] - mI[i] * mP[i]) / (mII[i] - mI[i] * mI[i] + eps);
    b[i] = mP[i] - a[i] * mI[i];
  }
  const mA = boxBlur(a, w, h, r), mB = boxBlur(b, w, h, r);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = Math.min(1, Math.max(0, mA[i] * guide[i] + mB[i]));
  return out;
}

export async function personAlpha(canvas) {
  let seg;
  try { seg = await segmenter(); } catch { throw new Error("The background tool couldn't be loaded. Check the internet and try again."); }
  const W = canvas.width, H = canvas.height;
  const whole = biggestOnly(segment(seg, canvas, 0, 0, W, H));
  if (!whole.mask || whole.share < 0.02) throw new Error("No person was found in this photo, so the background was left as it is.");

  // A second, closer look at the head and shoulders, where the edge matters most
  const b = whole.box, bw = (b.x1 - b.x0) * W;
  const padX = bw * 0.15, top = Math.max(0, b.y0 * H - bw * 0.2);
  const cx = Math.max(0, b.x0 * W - padX), cw = Math.min(W, b.x1 * W + padX) - cx;
  const ch = Math.min(H - top, Math.max(cw * 1.3, 32));
  const closer = cw * ch < W * H * 0.8 ? segment(seg, canvas, cx, top, cw, ch) : null;

  const k = Math.min(1, WORK_SIDE / Math.max(W, H));
  const small = canvasOf(W * k, H * k), w = small.width, h = small.height;
  const g = small.getContext("2d", { willReadFrequently: true });
  g.drawImage(canvas, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;
  const guide = new Float32Array(w * h), coarse = new Float32Array(w * h);
  for (let y = 0, i = 0; y < h; y += 1) {
    const v = (y + 0.5) / h, cv = (v * H - top) / ch;
    for (let x = 0; x < w; x += 1, i += 1) {
      guide[i] = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) / 255;
      const u = (x + 0.5) / w;
      let m = sample(whole.mask, u, v);
      if (closer) {
        const cu = (u * W - cx) / cw;
        if (cu > 0 && cu < 1 && cv > 0 && cv < 1) {
          // fade from one answer to the other near the border of the closer look
          const edge = Math.min(1, Math.min(cu, 1 - cu, 1 - cv, top > 0 ? cv : 1) / 0.06);
          const near = sample(closer, cu, cv);
          m = m * (1 - edge) + near * edge;
        }
      }
      coarse[i] = m;
    }
  }
  const r = Math.max(3, Math.round(Math.max(w, h) * 0.008));
  return { data: guided(guide, coarse, w, h, r, 4e-4), w, h };
}

/** edge: -1 keeps more of the outline (thin hair), 0 normal, 1 trims more (a line of the
    old wall still shows). */
export function onWhiteBackground(canvas, alpha, edge = 0) {
  const W = canvas.width, H = canvas.height;
  const out = canvasOf(W, H);
  const g = out.getContext("2d", { willReadFrequently: true });
  g.drawImage(canvas, 0, 0);
  const img = g.getImageData(0, 0, W, H);
  const d = img.data;
  const lo = 0.2 + edge * 0.15, hi = 0.85 + edge * 0.1;
  const cut = (a) => { const t = Math.min(1, Math.max(0, (a - lo) / (hi - lo))); return t * t * (3 - 2 * t); };

  // The colour of the old background, everywhere (smoothed from where it is visible)
  const bk = Math.min(1, 160 / Math.max(W, H));
  const small = canvasOf(W * bk, H * bk), bw = small.width, bh = small.height;
  const sg = small.getContext("2d", { willReadFrequently: true });
  sg.drawImage(canvas, 0, 0, bw, bh);
  const sp = sg.getImageData(0, 0, bw, bh).data;
  const weight = new Float32Array(bw * bh), ch = [0, 1, 2].map(() => new Float32Array(bw * bh));
  for (let y = 0, i = 0; y < bh; y += 1) {
    for (let x = 0; x < bw; x += 1, i += 1) {
      const a = sample(alpha, (x + 0.5) / bw, (y + 0.5) / bh);
      const q = a < 0.05 ? 1 : 0.0001;
      weight[i] = q;
      for (let c = 0; c < 3; c += 1) ch[c][i] = sp[i * 4 + c] * q;
    }
  }
  const br = 6, bWeight = boxBlur(weight, bw, bh, br);
  const back = ch.map((p) => { const s = boxBlur(p, bw, bh, br); for (let i = 0; i < s.length; i += 1) s[i] /= bWeight[i]; return { data: s, w: bw, h: bh }; });

  for (let y = 0, i = 0; y < H; y += 1) {
    const v = (y + 0.5) / H;
    for (let x = 0; x < W; x += 1, i += 4) {
      const u = (x + 0.5) / W;
      const a = cut(sample(alpha, u, v));
      if (a >= 0.995) continue;
      if (a <= 0.01) { d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; continue; }
      for (let c = 0; c < 3; c += 1) {
        // the person's own colour at this point, with the old background taken out
        const own = Math.min(255, Math.max(0, (d[i + c] - (1 - a) * sample(back[c], u, v)) / a));
        d[i + c] = a * own + (1 - a) * 255;
      }
    }
  }
  g.putImageData(img, 0, 0);
  return out;
}
