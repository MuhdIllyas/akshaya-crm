import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  FiArrowLeft, FiCamera, FiImage, FiRotateCw, FiTrash2, FiMaximize, FiCheckCircle, FiSend, FiPlus, FiAlertTriangle, FiCrosshair,
} from "react-icons/fi";
import {
  applyLook, fitToSize, formatBytes, FULL_QUAD, detectCorners, isFullQuad, isRectQuad, quadSize, rotateQuad, validQuad, warpQuad,
} from "@/utils/scanImage";
import { uploadScan } from "/src/services/scans";
import { DESK_PAGE } from "@/components/phone/DeskParts";

/* /dashboard/staff/scan — Scan to desk. Take photos of a document with the phone,
   mark the four corners of each page (they are found automatically where possible) so
   it is cut out and straightened, choose how it should come out (PDF or JPG, colour, clarity, a
   maximum file size) and send it. It is then waiting in Scans on the same person's
   computer. All the image work happens on the phone; only the finished file is sent. */

const MAX_PAGES = 15;
const MAX_SIDE = 2000; // px: plenty for an A4 page, light enough for a phone
const PREFS_KEY = "scan-options";

const FORMATS = [["pdf", "PDF"], ["jpg", "JPG"]];
const COLOURS = [["colour", "Colour"], ["grey", "Greyscale"], ["bw", "Black & white"]];
const CLARITY = [["enhance", "Auto enhance"], ["clean", "Clean page (no shadows)"], ["sharpen", "Sharpen text"], ["original", "Original"]];
const SIZES = [[50, "50 KB"], [100, "100 KB"], [200, "200 KB"], [500, "500 KB"], [1024, "1 MB"], [0, "No limit"]];
const KINDS = ["Aadhaar", "Ration card", "Photo", "Certificate", "Other"];
const PRESETS = [
  { label: "ID card · PDF 200 KB", set: { format: "pdf", colour: "colour", clarity: "enhance", size: 200 } },
  { label: "Photo · JPG 50 KB", set: { format: "jpg", colour: "colour", clarity: "original", size: 50 } },
  { label: "Clean document · PDF 500 KB", set: { format: "pdf", colour: "colour", clarity: "clean", size: 500 } },
  { label: "B&W document", set: { format: "pdf", colour: "bw", clarity: "sharpen", size: 500 } },
];
const DEFAULTS = { format: "pdf", colour: "colour", clarity: "enhance", size: 500 };

const loadPrefs = () => {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    return {
      format: FORMATS.some(([v]) => v === p.format) ? p.format : DEFAULTS.format,
      colour: COLOURS.some(([v]) => v === p.colour) ? p.colour : DEFAULTS.colour,
      clarity: CLARITY.some(([v]) => v === p.clarity) ? p.clarity : DEFAULTS.clarity,
      size: SIZES.some(([v]) => v === p.size) ? p.size : DEFAULTS.size,
    };
  } catch {
    return DEFAULTS;
  }
};

// ---------- canvas helpers ----------

const newCanvas = (w, h) => {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
};

async function fileToCanvas(file) {
  let src = null;
  if (window.createImageBitmap) {
    try { src = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { src = null; }
  }
  if (!src) {
    src = await new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file isn't a picture this phone can open.")); };
      img.src = url;
    });
  }
  const k = Math.min(1, MAX_SIDE / Math.max(src.width, src.height));
  const c = newCanvas(src.width * k, src.height * k);
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  src.close?.();
  return c;
}

const rotated = (canvas) => {
  const c = newCanvas(canvas.height, canvas.width);
  const g = c.getContext("2d");
  g.translate(c.width, 0);
  g.rotate(Math.PI / 2);
  g.drawImage(canvas, 0, 0);
  return c;
};

const scaledTo = (canvas, maxSide) => {
  const k = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
  if (k === 1) return canvas;
  const c = newCanvas(canvas.width * k, canvas.height * k);
  c.getContext("2d").drawImage(canvas, 0, 0, c.width, c.height);
  return c;
};

// Look for the document's edges in a small copy of the photo. A quad, or null.
function findQuad(canvas) {
  try {
    const small = scaledTo(canvas, 240);
    const img = small.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, small.width, small.height);
    return detectCorners(img);
  } catch {
    return null;
  }
}

// The page as it will be sent: the four-cornered area pulled out flat and straight,
// then the chosen look. `maxSide` keeps previews quick.
function processed(page, look, maxSide = MAX_SIDE) {
  const { quad } = page;
  const canvas = maxSide < MAX_SIDE ? scaledTo(page.canvas, maxSide * 1.6) : page.canvas;
  const W = canvas.width, H = canvas.height;
  let out, g;
  if (isRectQuad(quad)) {
    // an upright rectangle: a plain crop
    const sx = quad[0][0] * W, sy = quad[0][1] * H;
    const sw = (quad[1][0] - quad[0][0]) * W, sh = (quad[3][1] - quad[0][1]) * H;
    const k = Math.min(1, maxSide / Math.max(sw, sh));
    out = newCanvas(sw * k, sh * k);
    g = out.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#fff";
    g.fillRect(0, 0, out.width, out.height);
    g.drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
  } else {
    const px = quad.map(([x, y]) => [x * W, y * H]);
    const size = quadSize(px, maxSide);
    const src = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, W, H);
    const flat = warpQuad(src, px, size.width, size.height);
    out = newCanvas(size.width, size.height);
    g = out.getContext("2d", { willReadFrequently: true });
    g.putImageData(new ImageData(flat.data, flat.width, flat.height), 0, 0);
  }
  if (look.colour !== "colour" || look.clarity !== "original") {
    const img = g.getImageData(0, 0, out.width, out.height);
    applyLook(img, look);
    g.putImageData(img, 0, 0);
  }
  return out;
}

// toDataURL and not toBlob: toBlob waits for the browser's next free moment, which takes
// about a second each time when the screen is dimmed or the tab is in the background.
const toJpeg = (canvas, quality) => {
  const url = canvas.toDataURL("image/jpeg", quality);
  const text = atob(url.slice(url.indexOf(",") + 1));
  if (!url.startsWith("data:image/jpeg") || !text.length) throw new Error("This phone couldn't make the picture.");
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  return new Blob([bytes], { type: "image/jpeg" });
};
const breathe = () => new Promise((r) => setTimeout(r, 0)); // lets the "Making…" text show

// The finished look of a page is worked out once and reused while the size is searched
const lookCache = new WeakMap();
function finished(page, look) {
  const key = `${look.colour}/${look.clarity}/${page.quad.flat().join(",")}`;
  const hit = lookCache.get(page.canvas);
  if (hit?.key === key) return hit.canvas;
  const canvas = processed(page, look);
  lookCache.set(page.canvas, { key, canvas });
  return canvas;
}

// One page as a JPEG no larger than maxBytes (0 = no limit)
async function pageJpeg(page, look, maxBytes) {
  await breathe();
  const full = finished(page, look);
  const cache = new Map([[1, full]]);
  const at = (scale) => {
    if (!cache.has(scale)) {
      const c = newCanvas(full.width * scale, full.height * scale);
      const g = c.getContext("2d");
      g.imageSmoothingQuality = "high";
      g.drawImage(full, 0, 0, c.width, c.height);
      cache.set(scale, c);
    }
    return cache.get(scale);
  };
  const r = await fitToSize((q, s) => toJpeg(at(s), q), maxBytes);
  const used = at(r.scale);
  return { blob: r.file, width: used.width, height: used.height, fits: r.fits };
}

async function buildPdf(pages, look, maxBytes) {
  const { jsPDF } = await import("jspdf");
  // What is left for the pictures once the PDF's own wrapping is taken off
  let perPage = maxBytes ? Math.max(4000, Math.floor((maxBytes - 1500 - 900 * pages.length) / pages.length)) : 0;
  let blob = null;
  // The wrapping is only known once the PDF exists, so if it comes out a little over,
  // take the difference off the pictures and make it again.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let doc = null;
    for (const page of pages) {
      const j = await pageJpeg(page, look, perPage);
      const wide = j.width > j.height;
      const w = wide ? 842 : 595; // A4 in points
      const h = (w * j.height) / j.width;
      const size = [w, h];
      if (!doc) doc = new jsPDF({ unit: "pt", format: size, orientation: wide ? "l" : "p" });
      else doc.addPage(size, wide ? "l" : "p");
      doc.addImage(new Uint8Array(await j.blob.arrayBuffer()), "JPEG", 0, 0, w, h);
    }
    blob = doc.output("blob");
    if (!maxBytes || blob.size <= maxBytes || perPage <= 4000) break;
    perPage = Math.max(4000, perPage - Math.ceil((blob.size - maxBytes) / pages.length) - 600);
  }
  return { blob, fits: !maxBytes || blob.size <= maxBytes };
}

// ---------- small pieces ----------

const Choice = ({ legend, name, options, value, onChange }) => (
  <fieldset>
    <legend className="mb-1.5 text-sm font-semibold text-slate-800">{legend}</legend>
    <div className="flex flex-wrap gap-2">
      {options.map(([v, text]) => (
        <label key={String(v)} className="cursor-pointer">
          <input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} className="peer sr-only" />
          <span className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-400 bg-white px-3.5 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2">
            {text}
          </span>
        </label>
      ))}
    </div>
  </fieldset>
);

const CORNER_NAMES = ["Top left corner", "Top right corner", "Bottom right corner", "Bottom left corner"];
const EDGE_NAMES = ["Top edge", "Right edge", "Bottom edge", "Left edge"];
const ARROWS = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] };
const LOUPE = 112, ZOOM = 2.5;
const clamp01 = (v) => Math.min(1, Math.max(0, v));

// The photo with four corners to put on the corners of the document. Each corner moves
// on its own, so a page photographed at an angle can be marked exactly; the dots in the
// middle of the sides move a whole side. While a corner is held a magnifier shows what
// is under the finger. A move that would cross the corners over is not taken.
// How tall the photo may be, in pixels: about half the screen, and a fixed size
// where the app cannot tell how tall the screen is.
const boxHeight = () => {
  const h = window.innerHeight || 0;
  return h > 400 ? Math.min(Math.max(Math.round(h * 0.5), 300), 560) : 400;
};

const QuadBox = ({ src, ratio, quad, onChange }) => {
  const box = useRef(null);
  const start = useRef(null); // { p, quad } when the finger went down
  const [loupe, setLoupe] = useState(null); // { i, w, h } while a corner is held

  const at = (e) => {
    const r = box.current.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  // corner i (or side i: corners i and i+1) of `from`, moved by dx, dy and kept inside the photo
  const moved = (from, i, side, dx, dy) => {
    const ids = side ? [i, (i + 1) % 4] : [i];
    const xs = ids.map((k) => from[k][0]), ys = ids.map((k) => from[k][1]);
    const mx = Math.min(Math.max(dx, -Math.min(...xs)), 1 - Math.max(...xs));
    const my = Math.min(Math.max(dy, -Math.min(...ys)), 1 - Math.max(...ys));
    return from.map((pt, k) => (ids.includes(k) ? [clamp01(pt[0] + mx), clamp01(pt[1] + my)] : pt));
  };
  const take = (q) => { if (validQuad(q)) onChange(q); };
  const drag = (i, side) => {
    const end = () => { start.current = null; setLoupe(null); };
    return {
      onPointerDown: (e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { p: at(e), quad };
        if (!side) {
          const r = box.current.getBoundingClientRect();
          setLoupe({ i, w: r.width, h: r.height });
        }
      },
      onPointerMove: (e) => {
        if (!start.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const pt = at(e);
        take(moved(start.current.quad, i, side, pt[0] - start.current.p[0], pt[1] - start.current.p[1]));
      },
      onPointerUp: end,
      onPointerCancel: end,
      onKeyDown: (e) => {
        const step = ARROWS[e.key];
        if (!step) return;
        e.preventDefault();
        take(moved(quad, i, side, step[0], step[1]));
      },
    };
  };

  const pts = quad.map(([x, y]) => `${(x * 100).toFixed(2)} ${(y * 100).toFixed(2)}`);
  const held = loupe && quad[loupe.i];
  return (
    <div className="relative flex justify-center overflow-hidden rounded-2xl bg-slate-800 p-6">
      {/* The size is worked out here in plain pixels from the photo's shape. Sizes
          taken from the picture itself or from the screen height ("vh") come out as
          nothing inside some phone apps, and the box then has no size at all. */}
      <div className="min-w-0 max-w-full" style={{ width: Math.round(boxHeight() * ratio) }}>
      <div ref={box} className="relative h-0 w-full select-none" style={{ paddingBottom: `${(100 / ratio).toFixed(3)}%` }}>
        <img src={src} alt="The photo. Put the four corners on the corners of the document." draggable={false} className="absolute inset-0 block h-full w-full" />
        <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d={`M0 0H100V100H0Z M${pts.join(" L")}Z`} fillRule="evenodd" fill="rgba(15,23,42,0.6)" />
          <polygon points={pts.join(" ")} fill="none" stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
        {quad.map((pt, i) => {
          const n = quad[(i + 1) % 4];
          return (
            <button key={`e${i}`} type="button" aria-label={`${EDGE_NAMES[i]}. Drag, or use the arrow keys.`} {...drag(i, true)}
              style={{ left: `${((pt[0] + n[0]) / 2) * 100}%`, top: `${((pt[1] + n[1]) / 2) * 100}%` }}
              className="absolute grid h-9 w-9 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center">
              <span className="h-3 w-3 rounded-full border-2 border-navy-700 bg-white" aria-hidden="true" />
            </button>
          );
        })}
        {quad.map((pt, i) => (
          <button key={`c${i}`} type="button" aria-label={`${CORNER_NAMES[i]}. Drag, or use the arrow keys.`} {...drag(i, false)}
            style={{ left: `${pt[0] * 100}%`, top: `${pt[1] * 100}%` }}
            className="absolute grid h-11 w-11 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center">
            <span className={`h-6 w-6 rounded-full border-2 border-navy-700 ${loupe?.i === i ? "bg-transparent" : "bg-white/90"}`} aria-hidden="true" />
          </button>
        ))}
      </div>
      </div>
      {held && (
        <div aria-hidden="true"
          className="pointer-events-none absolute top-2 overflow-hidden rounded-full border-2 border-white bg-slate-900 shadow-lg"
          style={{
            width: LOUPE, height: LOUPE,
            [held[0] < 0.5 ? "right" : "left"]: 8,
            backgroundImage: `url(${src})`,
            backgroundRepeat: "no-repeat",
            backgroundSize: `${loupe.w * ZOOM}px ${loupe.h * ZOOM}px`,
            backgroundPosition: `${LOUPE / 2 - held[0] * loupe.w * ZOOM}px ${LOUPE / 2 - held[1] * loupe.h * ZOOM}px`,
          }}>
          <span className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-white/80" />
          <span className="absolute left-0 top-1/2 h-px w-full -translate-y-1/2 bg-white/80" />
        </div>
      )}
    </div>
  );
};

// ---------- page ----------

const homePath = () => `/dashboard/${localStorage.getItem("role") === "supervisor" ? "supervisor" : "staff"}`;

const StaffScan = () => {
  const [pages, setPages] = useState([]); // { id, canvas, quad, found, thumb }
  const [current, setCurrent] = useState(0);
  const [step, setStep] = useState("pages"); // pages | options | sent
  const [opts, setOpts] = useState(loadPrefs);
  const [kind, setKind] = useState("Aadhaar");
  const [customer, setCustomer] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [tooBig, setTooBig] = useState(null); // { files, bytes }: built, but over the target
  const [sent, setSent] = useState([]);
  const [preview, setPreview] = useState("");
  const cameraInput = useRef(null);
  const galleryInput = useRef(null);
  const nextId = useRef(1);

  const page = pages[Math.min(current, pages.length - 1)];
  const look = useMemo(() => ({ colour: opts.colour, clarity: opts.clarity }), [opts.colour, opts.clarity]);
  const setOpt = (k) => (v) => { setOpts((o) => ({ ...o, [k]: v })); setTooBig(null); setError(""); };

  useEffect(() => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(opts)); } catch { /* storage blocked */ }
  }, [opts]);

  // A quick look at the page with the chosen colour and clarity
  useEffect(() => {
    if (step !== "options" || !page) return undefined;
    const t = setTimeout(() => setPreview(processed(page, look, 700).toDataURL("image/jpeg", 0.8)), 60);
    return () => clearTimeout(t);
  }, [step, page, look]);

  const addFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    setError("");
    setAdding(true);
    try {
      const room = MAX_PAGES - pages.length;
      const added = [];
      for (const f of files.slice(0, room)) {
        const canvas = await fileToCanvas(f);
        const quad = findQuad(canvas);
        added.push({ id: nextId.current++, canvas, quad: quad || FULL_QUAD, found: quad ? "yes" : "no", thumb: scaledTo(canvas, 900).toDataURL("image/jpeg", 0.8) });
      }
      setPages((p) => [...p, ...added]);
      setCurrent(pages.length + added.length - 1);
      if (files.length > room) setError(`A scan can have up to ${MAX_PAGES} pages. The rest were left out.`);
    } catch (err) {
      setError(err.message || "Couldn't open that picture.");
    } finally {
      setAdding(false);
    }
  };

  const updatePage = (patch) => setPages((list) => list.map((p) => (p.id === page.id ? { ...p, ...patch } : p)));
  const rotatePage = () => {
    const canvas = rotated(page.canvas);
    updatePage({ canvas, quad: rotateQuad(page.quad), thumb: scaledTo(canvas, 900).toDataURL("image/jpeg", 0.8) });
  };
  const findEdges = () => {
    const quad = findQuad(page.canvas);
    updatePage(quad ? { quad, found: "yes" } : { found: "failed" });
  };
  const removePage = () => {
    setPages((list) => list.filter((p) => p.id !== page.id));
    setCurrent((i) => Math.max(0, i - 1));
  };

  const baseName = [kind === "Other" ? "" : kind, customer.trim()].filter(Boolean).join(" - ") || "Scan";

  const upload = async (files) => {
    setBusy("Sending…");
    const done = [];
    for (let i = 0; i < files.length; i += 1) {
      const f = files[i];
      const saved = await uploadScan(f.blob, { name: f.name, pages: f.pages, notify: i === files.length - 1 });
      done.push(saved);
    }
    setSent(done);
    setStep("sent");
    setTooBig(null);
  };

  const send = async () => {
    setError("");
    try {
      if (tooBig) { await upload(tooBig.files); return; } // "Send anyway"
      const maxBytes = opts.size * 1024;
      let files;
      if (opts.format === "pdf") {
        setBusy(`Making the PDF (${pages.length} page${pages.length === 1 ? "" : "s"})…`);
        const pdf = await buildPdf(pages, look, maxBytes);
        files = [{ blob: pdf.blob, name: baseName, pages: pages.length, fits: pdf.fits }];
      } else {
        files = [];
        for (let i = 0; i < pages.length; i += 1) {
          setBusy(`Making picture ${i + 1} of ${pages.length}…`);
          const j = await pageJpeg(pages[i], look, maxBytes);
          files.push({ blob: j.blob, name: pages.length > 1 ? `${baseName} p${i + 1}` : baseName, pages: 1, fits: j.fits });
        }
      }
      if (files.some((f) => !f.fits)) {
        setTooBig({ files, bytes: Math.max(...files.map((f) => f.blob.size)) });
        return;
      }
      await upload(files);
    } catch (err) {
      setError(err.message || "Couldn't send the scan.");
    } finally {
      setBusy("");
    }
  };

  const startAgain = () => {
    setPages([]); setCurrent(0); setSent([]); setCustomer(""); setError(""); setTooBig(null); setStep("pages");
  };

  const shell = `${DESK_PAGE} md:[&>*]:mx-auto md:[&>*]:max-w-2xl`;
  const header = (title, back) => (
    <div className="mb-3 flex items-center gap-2">
      {back
        ? <button type="button" onClick={back} aria-label="Back" className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100"><FiArrowLeft className="h-5 w-5" aria-hidden="true" /></button>
        : <Link to={homePath()} aria-label="Back" className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-navy-100"><FiArrowLeft className="h-5 w-5" aria-hidden="true" /></Link>}
      <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
    </div>
  );
  const errorBox = error && <p role="alert" className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-900">{error}</p>;
  const pickers = (
    <>
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" onChange={addFiles} className="hidden" />
      <input ref={galleryInput} type="file" accept="image/*" multiple onChange={addFiles} className="hidden" />
    </>
  );

  if (step === "sent") {
    return (
      <div className={shell}>
        {header("Scan to desk")}
        <div role="status" className="rounded-2xl bg-white p-5 text-center shadow-sm">
          <FiCheckCircle className="mx-auto h-10 w-10 text-emerald-700" aria-hidden="true" />
          <p className="mt-2 text-lg font-semibold text-slate-900">Sent to your desk</p>
          <p className="mt-1 text-[15px] text-slate-700">Open <b>Phone ↔ Desk</b> in Sahayi on your computer to download {sent.length === 1 ? "it" : "them"}.</p>
          <ul className="mt-3 space-y-1 text-left text-sm text-slate-800">
            {sent.map((s) => (
              <li key={s.id} className="flex justify-between gap-3 rounded-lg bg-navy-50 px-3 py-2">
                <span className="min-w-0 truncate">{s.file_name}</span>
                <span className="shrink-0 font-semibold">{formatBytes(s.size_bytes)}</span>
              </li>
            ))}
          </ul>
        </div>
        <button type="button" onClick={startAgain} className="mt-4 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-navy-700 text-base font-semibold text-white">
          <FiPlus className="h-5 w-5" aria-hidden="true" /> Scan another
        </button>
        <Link to="/dashboard/staff/scans" className="mt-2 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 text-sm font-semibold text-navy-700">See Phone ↔ Desk</Link>
      </div>
    );
  }

  if (pages.length === 0) {
    return (
      <div className={shell}>
        {header("Scan to desk")}
        {pickers}
        <div className="rounded-3xl bg-navy-100 p-5 text-navy-900">
          <p className="text-base font-semibold">Scan a document with this phone</p>
          <p className="mt-1 text-sm text-navy-800">Take a photo of each page. It will be waiting in Phone ↔ Desk on your computer.</p>
          <button type="button" onClick={() => cameraInput.current.click()} disabled={adding}
            className="mt-4 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-navy-700 text-base font-semibold text-white disabled:opacity-60">
            <FiCamera className="h-5 w-5" aria-hidden="true" /> {adding ? "Opening…" : "Take a photo"}
          </button>
          <button type="button" onClick={() => galleryInput.current.click()} disabled={adding}
            className="mt-2 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full border border-navy-600 text-sm font-semibold text-navy-800 disabled:opacity-60">
            <FiImage className="h-5 w-5" aria-hidden="true" /> Choose from photos
          </button>
        </div>
        <p className="mt-4 px-1 text-sm text-slate-600">Lay the page flat in good light on a plain surface, with a little of the surface showing all round. It does not have to be straight: the edges are found and the page is straightened. Scans are private to you and are deleted after 7 days.</p>
        {errorBox}
        <Link to="/dashboard/staff/scans" className="mt-4 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 text-sm font-semibold text-navy-700">See Phone ↔ Desk</Link>
      </div>
    );
  }

  if (step === "options") {
    return (
      <div className={shell}>
        {header("How should it come out?", () => { setStep("pages"); setTooBig(null); setError(""); })}
        {preview && (
          <div className="mb-4 flex justify-center rounded-2xl bg-slate-800 p-3">
            <img src={preview} alt={`Page ${current + 1} with the chosen look`} className="max-w-full" style={{ maxHeight: Math.round(boxHeight() * 0.62) }} />
          </div>
        )}
        <div className="space-y-4">
          <fieldset>
            <legend className="mb-1.5 text-sm font-semibold text-slate-800">Quick choices</legend>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button key={p.label} type="button" onClick={() => { setOpts(p.set); setTooBig(null); setError(""); }}
                  className="min-h-[44px] rounded-lg bg-navy-100 px-3.5 text-sm font-medium text-navy-900">
                  {p.label}
                </button>
              ))}
            </div>
          </fieldset>
          <Choice legend="Format" name="sc-format" options={FORMATS} value={opts.format} onChange={setOpt("format")} />
          <Choice legend="Colour" name="sc-colour" options={COLOURS} value={opts.colour} onChange={setOpt("colour")} />
          <Choice legend="Clarity" name="sc-clarity" options={CLARITY} value={opts.clarity} onChange={setOpt("clarity")} />
          <Choice legend={opts.format === "jpg" && pages.length > 1 ? "Largest size for each picture" : "Largest file size"} name="sc-size" options={SIZES} value={opts.size} onChange={setOpt("size")} />

          <fieldset>
            <legend className="mb-1.5 text-sm font-semibold text-slate-800">What is it?</legend>
            <div className="flex flex-wrap gap-2">
              {KINDS.map((k) => (
                <label key={k} className="cursor-pointer">
                  <input type="radio" name="sc-kind" checked={kind === k} onChange={() => setKind(k)} className="peer sr-only" />
                  <span className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-400 bg-white px-3.5 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2">{k}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor="sc-customer" className="mb-1 block text-sm font-semibold text-slate-800">Customer name (optional)</label>
            <input id="sc-customer" value={customer} maxLength={60} autoComplete="off" onChange={(e) => setCustomer(e.target.value)}
              className="min-h-[48px] w-full rounded-lg border border-slate-400 bg-white px-3 text-base focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30" />
            <p className="mt-1 text-sm text-slate-600">
              File name: {baseName}{opts.format === "jpg" && pages.length > 1 ? " p1" : ""}.{opts.format}
              {opts.format === "jpg" && pages.length > 1 ? ` (${pages.length} pictures)` : ""}
            </p>
          </div>
        </div>

        {tooBig && (
          <p role="alert" className="mt-4 flex gap-2 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">
            <FiAlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              The smallest this can be made is {formatBytes(tooBig.bytes)}, which is over {SIZES.find(([v]) => v === opts.size)?.[1]}.
              Try greyscale or fewer pages, or send it as it is.
            </span>
          </p>
        )}
        {errorBox}

        <button type="button" onClick={send} disabled={!!busy}
          className="mt-4 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-navy-700 text-base font-semibold text-white disabled:opacity-60">
          <FiSend className="h-5 w-5" aria-hidden="true" />
          {busy || (tooBig ? `Send anyway (${formatBytes(tooBig.bytes)})` : `Send ${pages.length} page${pages.length === 1 ? "" : "s"} to my desk`)}
        </button>
      </div>
    );
  }

  // step === "pages": mark the corners of each page
  const isFull = isFullQuad(page.quad);
  const tool = "inline-flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-xl bg-white px-1 text-[13px] font-semibold text-slate-900 shadow-sm disabled:opacity-50";
  const hint = {
    yes: "The edges were found. If a corner is off, drag it onto the corner of the document; a magnifier shows where it sits.",
    no: "Drag the four corners onto the corners of the document. It will be cut out and straightened.",
    failed: "Couldn't find the edges on this photo. Drag the four corners onto the corners of the document yourself.",
    hand: "Only what is inside the frame is kept, and it is straightened.",
  }[page.found] || "";
  return (
    <div className={shell}>
      {header(`Page ${current + 1} of ${pages.length}`)}
      {pickers}
      <QuadBox key={page.id} src={page.thumb} ratio={page.canvas.width / page.canvas.height} quad={page.quad} onChange={(quad) => updatePage({ quad, found: "hand" })} />
      <p role="status" className="mt-2 px-1 text-sm text-slate-700">{hint}</p>

      <div className="mt-3 grid grid-cols-4 gap-2">
        <button type="button" onClick={findEdges} className={tool}>
          <FiCrosshair className="h-5 w-5" aria-hidden="true" /> Find edges
        </button>
        <button type="button" onClick={() => updatePage({ quad: FULL_QUAD, found: "hand" })} disabled={isFull} className={tool}>
          <FiMaximize className="h-5 w-5" aria-hidden="true" /> Whole photo
        </button>
        <button type="button" onClick={rotatePage} className={tool}>
          <FiRotateCw className="h-5 w-5" aria-hidden="true" /> Rotate
        </button>
        <button type="button" onClick={removePage} className={`${tool} !text-red-700`}>
          <FiTrash2 className="h-5 w-5" aria-hidden="true" /> Remove
        </button>
      </div>

      <div className="mt-4 flex gap-2 overflow-x-auto pb-1" role="list" aria-label="Pages">
        {pages.map((p, i) => (
          <button key={p.id} type="button" role="listitem" onClick={() => setCurrent(i)} aria-label={`Page ${i + 1}`} aria-current={i === current ? "true" : undefined}
            className={`relative h-20 w-16 shrink-0 overflow-hidden rounded-lg border-2 bg-slate-200 ${i === current ? "border-navy-700" : "border-transparent"}`}>
            <img src={p.thumb} alt="" className="h-full w-full object-cover" />
            <span className="absolute bottom-0.5 right-0.5 rounded bg-slate-900/80 px-1 text-[11px] font-semibold text-white">{i + 1}</span>
          </button>
        ))}
        {pages.length < MAX_PAGES && (
          <>
            <button type="button" onClick={() => cameraInput.current.click()} disabled={adding} aria-label="Add a page with the camera"
              className="grid h-20 w-16 shrink-0 place-items-center rounded-lg border-2 border-dashed border-slate-400 text-navy-700 disabled:opacity-50">
              <FiCamera className="h-6 w-6" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => galleryInput.current.click()} disabled={adding} aria-label="Add pages from photos"
              className="grid h-20 w-16 shrink-0 place-items-center rounded-lg border-2 border-dashed border-slate-400 text-navy-700 disabled:opacity-50">
              <FiImage className="h-6 w-6" aria-hidden="true" />
            </button>
          </>
        )}
      </div>
      {errorBox}

      <button type="button" onClick={() => { setError(""); setStep("options"); }}
        className="mt-4 min-h-[52px] w-full rounded-full bg-navy-700 text-base font-semibold text-white">
        Next: choose format and size
      </button>
    </div>
  );
};

export default StaffScan;
