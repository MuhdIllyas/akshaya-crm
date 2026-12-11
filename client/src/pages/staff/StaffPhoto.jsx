import React, { useEffect, useMemo, useRef, useState } from "react";
import { FiCamera, FiImage, FiRotateCw, FiSend, FiSun } from "react-icons/fi";
import { uploadScan } from "/src/services/scans";
import { enhance, formatBytes } from "@/utils/scanImage";
import { fileToCanvas, jpegUnder, newCanvas, rotated } from "@/utils/deskImage";
import { ErrorBox, PhoneShell, PrimaryButton, SentCard, TextField } from "@/components/phone/DeskParts";

/* /dashboard/staff/photo — Passport photo to desk. Take the customer's photo (or pick
   one), move and zoom it inside a frame of the size the portal asks for, and send a JPG
   of exactly that many pixels, under the file size the portal allows. A face guide
   shows where the head should sit. */

const SIZES = [
  { id: "passport", label: "3.5 × 4.5 cm passport", w: 413, h: 531, kb: 200 },
  { id: "150x200", label: "150 × 200 px", w: 150, h: 200, kb: 30 },
  { id: "pan", label: "2.5 × 3.5 cm", w: 197, h: 276, kb: 50 },
  { id: "200x230", label: "200 × 230 px", w: 200, h: 230, kb: 50 },
  { id: "square", label: "Square 600 × 600 px", w: 600, h: 600, kb: 100 },
  { id: "custom", label: "Other size" },
];
const PREFS_KEY = "photo-options";
const MAX_ZOOM = 5;

const loadPrefs = () => {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    const n = (v, lo, hi, d) => (Number.isFinite(+v) && +v >= lo && +v <= hi ? Math.round(+v) : d);
    return {
      size: SIZES.some((s) => s.id === p.size) ? p.size : "passport",
      w: n(p.w, 50, 2000, 350), h: n(p.h, 50, 2000, 450), kb: n(p.kb, 5, 2000, 100),
      brighten: p.brighten !== false,
    };
  } catch {
    return { size: "passport", w: 350, h: 450, kb: 100, brighten: true };
  }
};

const frameHeight = () => {
  const h = window.innerHeight || 0;
  return h > 400 ? Math.min(Math.max(Math.round(h * 0.48), 280), 520) : 360;
};

const StaffPhoto = () => {
  const [prefs, setPrefs] = useState(loadPrefs);
  const [photo, setPhoto] = useState(null); // { canvas, url, bright }
  const [view, setView] = useState({ cx: 0, cy: 0, z: 1 }); // centre of the frame, in photo pixels, and zoom
  const [customer, setCustomer] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [warn, setWarn] = useState("");
  const [sent, setSent] = useState(null);
  const cameraInput = useRef(null);
  const galleryInput = useRef(null);
  const frame = useRef(null);
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const [frameW, setFrameW] = useState(280);

  const spec = useMemo(() => {
    const s = SIZES.find((x) => x.id === prefs.size);
    // while a number is being typed it may be too small: draw the frame at a sensible size meanwhile
    return s.id === "custom" ? { w: Math.max(prefs.w, 50), h: Math.max(prefs.h, 50), kb: Math.max(prefs.kb, 5) } : s;
  }, [prefs]);
  const ratio = spec.w / spec.h;
  const frameH = Math.round(Math.min(frameHeight(), (frameW || 280) / ratio));
  const fw = Math.round(frameH * ratio);

  useEffect(() => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage blocked */ }
  }, [prefs]);

  useEffect(() => {
    const measure = () => setFrameW(Math.max(200, (frame.current?.parentElement?.clientWidth || 300) - 24));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [photo]);

  const src = photo ? (prefs.brighten ? photo.bright : photo.canvas) : null;
  const imgUrl = photo ? (prefs.brighten ? photo.brightUrl : photo.url) : "";

  // Scale that just covers the frame, and the view kept so the photo always fills it
  const base = src ? Math.max(fw / src.width, frameH / src.height) : 1;
  const clampView = (v, s = src) => {
    if (!s) return v;
    const z = Math.min(Math.max(v.z, 1), MAX_ZOOM);
    const k = base * z;
    const hw = fw / (2 * k), hh = frameH / (2 * k);
    return {
      z,
      cx: Math.min(Math.max(v.cx, hw), s.width - hw),
      cy: Math.min(Math.max(v.cy, hh), s.height - hh),
    };
  };
  // Keep the view valid when the size or the frame changes
  useEffect(() => { setView((v) => clampView(v)); }, [fw, frameH, src]); // eslint-disable-line react-hooks/exhaustive-deps

  const setPhotoFrom = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(""); setWarn("");
    setBusy("Opening…");
    try {
      const canvas = await fileToCanvas(file, 2400);
      setPhoto(makePhoto(canvas));
      setView({ cx: canvas.width / 2, cy: canvas.height * 0.42, z: 1 });
    } catch (err) {
      setError(err.message || "Couldn't open that picture.");
    } finally {
      setBusy("");
    }
  };

  const makePhoto = (canvas) => {
    const bright = newCanvas(canvas.width, canvas.height);
    const g = bright.getContext("2d", { willReadFrequently: true });
    g.drawImage(canvas, 0, 0);
    const img = g.getImageData(0, 0, bright.width, bright.height);
    enhance(img);
    g.putImageData(img, 0, 0);
    return { canvas, bright, url: canvas.toDataURL("image/jpeg", 0.85), brightUrl: bright.toDataURL("image/jpeg", 0.85) };
  };

  const rotate = () => {
    const canvas = rotated(photo.canvas);
    setPhoto(makePhoto(canvas));
    setView({ cx: canvas.width / 2, cy: canvas.height / 2, z: 1 });
  };

  // ---- move with one finger, zoom with two (or the slider) ----
  const onDown = (e) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    startGesture();
  };
  const startGesture = () => {
    const pts = [...pointers.current.values()];
    gesture.current = {
      view,
      pts,
      dist: pts.length > 1 ? Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) : 0,
    };
  };
  const onMove = (e) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    const g = gesture.current;
    const pts = [...pointers.current.values()];
    if (pts.length !== g.pts.length) { startGesture(); return; }
    const mid = (p) => (p.length > 1 ? [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2] : p[0]);
    const [ax, ay] = mid(g.pts), [bx, by] = mid(pts);
    let z = g.view.z;
    if (pts.length > 1 && g.dist > 0) z = g.view.z * (Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) / g.dist);
    const k = base * Math.min(Math.max(z, 1), MAX_ZOOM);
    setView(clampView({ z, cx: g.view.cx - (bx - ax) / k, cy: g.view.cy - (by - ay) / k }));
  };
  const onUp = (e) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size) startGesture(); else gesture.current = null;
  };
  const onKey = (e) => {
    const step = 12 / (base * view.z);
    const d = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (d) { e.preventDefault(); setView(clampView({ ...view, cx: view.cx + d[0], cy: view.cy + d[1] })); }
    if (e.key === "+" || e.key === "=") setView(clampView({ ...view, z: view.z * 1.1 }));
    if (e.key === "-") setView(clampView({ ...view, z: view.z / 1.1 }));
  };

  const k = base * view.z;
  const imgStyle = src ? {
    width: src.width * k,
    height: src.height * k,
    left: fw / 2 - view.cx * k,
    top: frameH / 2 - view.cy * k,
  } : {};

  const send = async () => {
    setError("");
    setBusy("Sending…");
    try {
      // The frame drawn at exactly the size asked for
      const out = newCanvas(spec.w, spec.h);
      const g = out.getContext("2d");
      g.fillStyle = "#fff";
      g.fillRect(0, 0, out.width, out.height);
      g.imageSmoothingQuality = "high";
      const sw = fw / k, sh = frameH / k;
      g.drawImage(src, view.cx - sw / 2, view.cy - sh / 2, sw, sh, 0, 0, out.width, out.height);
      const { blob, fits } = jpegUnder(out, spec.kb * 1024);
      if (!fits && !warn) {
        setWarn(`The smallest this can be made is ${formatBytes(blob.size)}, over ${spec.kb} KB. Tap Send again to send it anyway.`);
        return;
      }
      const name = ["Photo", customer.trim()].filter(Boolean).join(" - ");
      setSent(await uploadScan(blob, { name, kind: "photo", notify: true }));
      setWarn("");
    } catch (err) {
      setError(err.message || "Couldn't send the photo.");
    } finally {
      setBusy("");
    }
  };

  const again = () => { setPhoto(null); setCustomer(""); setSent(null); setError(""); setWarn(""); };
  const setPref = (patch) => { setPrefs((p) => ({ ...p, ...patch })); setWarn(""); };

  const pickers = (
    <>
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" onChange={setPhotoFrom} className="hidden" />
      <input ref={galleryInput} type="file" accept="image/*" onChange={setPhotoFrom} className="hidden" />
    </>
  );

  const sizePicker = (
    <fieldset>
      <legend className="mb-1.5 text-sm font-semibold text-slate-800">Size the portal asks for</legend>
      <div className="flex flex-wrap gap-2">
        {SIZES.map((s) => (
          <label key={s.id} className="cursor-pointer">
            <input type="radio" name="ph-size" checked={prefs.size === s.id} onChange={() => setPref({ size: s.id })} className="peer sr-only" />
            <span className="inline-flex min-h-[44px] flex-col justify-center rounded-lg border border-slate-400 bg-white px-3 py-1 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2">
              {s.label}
              {s.kb && <span className="text-xs font-normal opacity-80">{s.id === "square" || s.id === "150x200" || s.id === "200x230" ? "" : `${s.w} × ${s.h} px, `}up to {s.kb} KB</span>}
            </span>
          </label>
        ))}
      </div>
      {prefs.size === "custom" && (
        <div className="mt-3 grid grid-cols-3 gap-2">
          <TextField id="ph-w" label="Width (px)" type="number" inputMode="numeric" min={50} max={2000} value={prefs.w} onChange={(v) => setPref({ w: Math.min(Math.max(+v || 0, 0), 2000) })} />
          <TextField id="ph-h" label="Height (px)" type="number" inputMode="numeric" min={50} max={2000} value={prefs.h} onChange={(v) => setPref({ h: Math.min(Math.max(+v || 0, 0), 2000) })} />
          <TextField id="ph-kb" label="Up to (KB)" type="number" inputMode="numeric" min={5} max={2000} value={prefs.kb} onChange={(v) => setPref({ kb: Math.min(Math.max(+v || 0, 0), 2000) })} />
        </div>
      )}
    </fieldset>
  );
  const customOk = prefs.size !== "custom" || (prefs.w >= 50 && prefs.h >= 50 && prefs.kb >= 5);

  if (sent) {
    return (
      <PhoneShell title="Passport photo">
        <SentCard item={sent} againLabel="Take another photo" onAgain={again} />
      </PhoneShell>
    );
  }

  if (!photo) {
    return (
      <PhoneShell title="Passport photo">
        {pickers}
        <div className="rounded-3xl bg-navy-100 p-5 text-navy-900">
          <p className="text-base font-semibold">Take the customer's photo</p>
          <p className="mt-1 text-sm text-navy-800">Stand them against a plain white or light wall, face to the camera, in good light. You'll fit it to the size next.</p>
          <PrimaryButton onClick={() => cameraInput.current.click()} disabled={!!busy} className="mt-4">
            <FiCamera className="h-5 w-5" aria-hidden="true" /> {busy || "Take a photo"}
          </PrimaryButton>
          <button type="button" onClick={() => galleryInput.current.click()} disabled={!!busy}
            className="mt-2 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full border border-navy-600 text-sm font-semibold text-navy-800 disabled:opacity-60">
            <FiImage className="h-5 w-5" aria-hidden="true" /> Choose from photos
          </button>
        </div>
        <div className="mt-4">{sizePicker}</div>
        <ErrorBox error={error} />
      </PhoneShell>
    );
  }

  return (
    <PhoneShell title="Fit the photo" back={() => { setPhoto(null); setWarn(""); }}>
      {pickers}
      <div className="flex justify-center rounded-2xl bg-slate-800 p-3">
        <div ref={frame} role="application" tabIndex={0} aria-label="The photo in the frame. Drag to move, pinch or use plus and minus to zoom, or use the arrow keys."
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}
          className="relative touch-none select-none overflow-hidden bg-white outline-none focus-visible:ring-2 focus-visible:ring-white"
          style={{ width: fw, height: frameH }}>
          <img src={imgUrl} alt="" draggable={false} className="pointer-events-none absolute max-w-none" style={imgStyle} />
          {/* Face guide: the head should fill the oval, eyes on the line */}
          <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <ellipse cx="50" cy="44" rx={Math.min(30, 30 / ratio * 0.78)} ry="30" fill="none" stroke="rgba(255,255,255,0.9)" strokeWidth="1.2" strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />
            <line x1="20" x2="80" y1="40" y2="40" stroke="rgba(255,255,255,0.6)" strokeWidth="1" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      </div>
      <p className="mt-2 px-1 text-sm text-slate-700">Drag to move, pinch to zoom. Fit the head inside the oval with the eyes near the line.</p>

      <div className="mt-3 flex items-center gap-3">
        <label htmlFor="ph-zoom" className="text-sm font-semibold text-slate-800">Zoom</label>
        <input id="ph-zoom" type="range" min={1} max={MAX_ZOOM} step={0.01} value={view.z}
          onChange={(e) => setView(clampView({ ...view, z: +e.target.value }))} className="h-11 flex-1 accent-navy-700" />
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <button type="button" onClick={() => setPref({ brighten: !prefs.brighten })} aria-pressed={prefs.brighten}
          className={`inline-flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-xl text-[13px] font-semibold shadow-sm ${prefs.brighten ? "bg-navy-700 text-white" : "bg-white text-slate-900"}`}>
          <FiSun className="h-5 w-5" aria-hidden="true" /> Brighten
        </button>
        <button type="button" onClick={rotate} className="inline-flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-xl bg-white text-[13px] font-semibold text-slate-900 shadow-sm">
          <FiRotateCw className="h-5 w-5" aria-hidden="true" /> Rotate
        </button>
        <button type="button" onClick={() => cameraInput.current.click()} className="inline-flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-xl bg-white text-[13px] font-semibold text-slate-900 shadow-sm">
          <FiCamera className="h-5 w-5" aria-hidden="true" /> Retake
        </button>
      </div>

      <div className="mt-4 space-y-4">
        {sizePicker}
        <TextField id="ph-customer" label="Customer name (optional)" value={customer} onChange={setCustomer} maxLength={60}
          hint={`File: ${["Photo", customer.trim()].filter(Boolean).join(" - ")}.jpg · ${spec.w} × ${spec.h} px, up to ${spec.kb} KB`} />
      </div>

      {warn && <p role="alert" className="mt-4 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">{warn}</p>}
      <ErrorBox error={error} />
      <PrimaryButton onClick={send} disabled={!!busy || !customOk} className="mt-4">
        <FiSend className="h-5 w-5" aria-hidden="true" /> {busy || (warn ? "Send anyway" : "Send to my desk")}
      </PrimaryButton>
    </PhoneShell>
  );
};

export default StaffPhoto;
