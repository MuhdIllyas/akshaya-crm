import React, { useEffect, useMemo, useRef, useState } from "react";
import { FiCamera, FiCornerUpLeft, FiEdit3, FiImage, FiRotateCw, FiSend, FiSun, FiUser } from "react-icons/fi";
import { uploadScan } from "/src/services/scans";
import { enhance, formatBytes } from "@/utils/scanImage";
import { fileToCanvas, jpegUnder, newCanvas, rotated } from "@/utils/deskImage";
import { onWhiteBackground, personAlpha } from "@/utils/whiteBackground";
import { Choice, ErrorBox, PhoneShell, PrimaryButton, SentCard, TextField } from "@/components/phone/DeskParts";

/* /dashboard/staff/photo — Passport photo to desk. Take the customer's photo (or pick
   one), move and zoom it inside a frame of the size the portal asks for, and send a JPG
   of exactly that many pixels, under the file size the portal allows. A face guide
   shows where the head should sit. The wall behind the person can be replaced with pure
   white (done on the phone itself); spots it got wrong are rubbed out or brought back
   with a finger. */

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
const EDGES = [[-1, "Keep more hair"], [0, "Normal"], [1, "Cut closer"]];

const loadPrefs = () => {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    const n = (v, lo, hi, d) => (Number.isFinite(+v) && +v >= lo && +v <= hi ? Math.round(+v) : d);
    return {
      size: SIZES.some((s) => s.id === p.size) ? p.size : "passport",
      w: n(p.w, 50, 2000, 350), h: n(p.h, 50, 2000, 450), kb: n(p.kb, 5, 2000, 100),
      brighten: p.brighten !== false,
      white: p.white !== false,
      edge: EDGES.some(([v]) => v === p.edge) ? p.edge : 0,
    };
  } catch {
    return { size: "passport", w: 350, h: 450, kb: 100, brighten: true, white: true, edge: 0 };
  }
};

const frameHeight = () => {
  const h = window.innerHeight || 0;
  return h > 400 ? Math.min(Math.max(Math.round(h * 0.48), 280), 520) : 360;
};

const StaffPhoto = () => {
  const [prefs, setPrefs] = useState(loadPrefs);
  const [photo, setPhoto] = useState(null); // { canvas, bright }
  const [view, setView] = useState({ cx: 0, cy: 0, z: 1 }); // centre of the frame, in photo pixels, and zoom
  const [customer, setCustomer] = useState("");
  const [cut, setCut] = useState({ state: "idle" }); // the person's outline: idle | working | ready { alpha } | failed { message }
  const [past, setPast] = useState([]); // outlines before each touch-up, for Undo
  const [brush, setBrush] = useState(""); // "" moves the photo, "erase" | "restore" touch up the background
  const [marks, setMarks] = useState([]); // the stroke being drawn, in frame pixels
  const stroke = useRef(null);
  const cutJob = useRef(0);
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

  // What is shown and sent: the photo, brightened if wanted, on white if wanted
  const alpha = cut.state === "ready" ? cut.alpha : null;
  const whiteOn = prefs.white && !!alpha;
  const src = useMemo(() => {
    if (!photo) return null;
    const picture = prefs.brighten ? photo.bright : photo.canvas;
    return whiteOn ? onWhiteBackground(picture, alpha, prefs.edge) : picture;
  }, [photo, prefs.brighten, prefs.edge, whiteOn, alpha]);
  const imgUrl = useMemo(() => (src ? src.toDataURL("image/jpeg", 0.9) : ""), [src]);

  // Find the person in this photo (once per photo, the first time white is wanted)
  useEffect(() => {
    if (!photo || !prefs.white || cut.state !== "idle") return;
    const job = cutJob.current;
    setCut({ state: "working" });
    setTimeout(() => { // lets "Making the background white" show first
      personAlpha(photo.canvas).then(
        (found) => { if (cutJob.current === job) setCut({ state: "ready", alpha: found }); },
        (err) => { if (cutJob.current === job) setCut({ state: "failed", message: err.message }); }
      );
    }, 30);
  }, [photo, prefs.white, cut.state]);

  const putPhoto = (next) => {
    cutJob.current += 1;
    setCut({ state: "idle" });
    setPast([]); setBrush(""); setMarks([]);
    setPhoto(next);
  };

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
      // on white there may be room above the head that the photo itself doesn't have
      cy: Math.min(Math.max(v.cy, whiteOn ? hh * 0.4 : hh), s.height - hh),
    };
  };
  // Keep the view valid when the size or the frame changes
  useEffect(() => { setView((v) => clampView(v)); }, [fw, frameH, src, whiteOn]); // eslint-disable-line react-hooks/exhaustive-deps

  const setPhotoFrom = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(""); setWarn("");
    setBusy("Opening…");
    try {
      const canvas = await fileToCanvas(file, 2000);
      putPhoto(makePhoto(canvas));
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
    return { canvas, bright };
  };

  const rotate = () => {
    const canvas = rotated(photo.canvas);
    putPhoto(makePhoto(canvas));
    setView({ cx: canvas.width / 2, cy: canvas.height / 2, z: 1 });
  };

  // ---- move with one finger, zoom with two (or the slider) ----
  const onDown = (e) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (brush) {
      if (stroke.current) return; // one finger draws
      stroke.current = { id: e.pointerId, pts: [framePoint(e)] };
      setMarks(stroke.current.pts);
      return;
    }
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
  // ---- touching up the background with a finger ----
  const BRUSH = Math.max(9, Math.round(fw * 0.045)); // radius, in frame pixels
  const framePoint = (e) => {
    const box = frame.current.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  };
  const applyStroke = (pts) => {
    const next = { ...alpha, data: Float32Array.from(alpha.data) };
    const scale = next.w / src.width; // photo pixels -> outline pixels
    const rad = (BRUSH / k) * scale, value = brush === "restore" ? 1 : 0;
    const dab = (fx, fy) => {
      const x = (view.cx + (fx - fw / 2) / k) * scale, y = (view.cy + (fy - frameH / 2) / k) * scale;
      for (let yy = Math.max(0, Math.floor(y - rad)); yy <= Math.min(next.h - 1, Math.ceil(y + rad)); yy += 1) {
        for (let xx = Math.max(0, Math.floor(x - rad)); xx <= Math.min(next.w - 1, Math.ceil(x + rad)); xx += 1) {
          if (Math.hypot(xx - x, yy - y) <= rad) next.data[yy * next.w + xx] = value;
        }
      }
    };
    pts.forEach((p, i) => {
      const from = pts[i - 1] || p, steps = Math.max(1, Math.ceil(Math.hypot(p[0] - from[0], p[1] - from[1]) / (BRUSH / 2)));
      for (let t = 1; t <= steps; t += 1) dab(from[0] + ((p[0] - from[0]) * t) / steps, from[1] + ((p[1] - from[1]) * t) / steps);
    });
    setPast((p) => [...p.slice(-7), alpha]);
    setCut({ state: "ready", alpha: next });
  };
  const undo = () => {
    setCut({ state: "ready", alpha: past[past.length - 1] });
    setPast((p) => p.slice(0, -1));
  };

  const onMove = (e) => {
    if (stroke.current) {
      if (stroke.current.id !== e.pointerId) return;
      stroke.current.pts = [...stroke.current.pts, framePoint(e)];
      setMarks(stroke.current.pts);
      return;
    }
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
    if (stroke.current) {
      if (stroke.current.id !== e.pointerId) return;
      const { pts } = stroke.current;
      stroke.current = null;
      setMarks([]);
      if (e.type !== "pointercancel" && alpha) applyStroke(pts);
      return;
    }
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

  const again = () => { putPhoto(null); setCustomer(""); setSent(null); setError(""); setWarn(""); };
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
      <PhoneShell narrow title="Passport photo">
        <SentCard item={sent} againLabel="Take another photo" onAgain={again} />
      </PhoneShell>
    );
  }

  if (!photo) {
    return (
      <PhoneShell title="Passport photo">
        {pickers}
        <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-6">
        <div className="rounded-3xl bg-navy-100 p-5 text-navy-900">
          <p className="text-base font-semibold">Take the customer's photo</p>
          <p className="mt-1 text-sm text-navy-800">Face to the camera, in good light, standing a little away from the wall. Any plain wall will do: the background can be made pure white next.</p>
          <PrimaryButton onClick={() => cameraInput.current.click()} disabled={!!busy} className="mt-4">
            <FiCamera className="h-5 w-5" aria-hidden="true" /> {busy || "Take a photo"}
          </PrimaryButton>
          <button type="button" onClick={() => galleryInput.current.click()} disabled={!!busy}
            className="mt-2 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full border border-navy-600 text-sm font-semibold text-navy-800 disabled:opacity-60">
            <FiImage className="h-5 w-5" aria-hidden="true" /> Choose from photos
          </button>
        </div>
        <div className="mt-4 lg:mt-0 lg:rounded-2xl lg:bg-white lg:p-5 lg:shadow-sm">{sizePicker}</div>
        </div>
        <ErrorBox error={error} />
      </PhoneShell>
    );
  }

  return (
    <PhoneShell title="Fit the photo" back={() => { putPhoto(null); setWarn(""); }}>
      {pickers}
      <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-6">
      <div>
      <div className="flex justify-center rounded-2xl bg-slate-800 p-3">
        <div ref={frame} role="application" tabIndex={0} aria-label="The photo in the frame. Drag to move, pinch or use plus and minus to zoom, or use the arrow keys."
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}
          className="relative touch-none select-none overflow-hidden bg-white outline-none focus-visible:ring-2 focus-visible:ring-white"
          style={{ width: fw, height: frameH }}>
          <img src={imgUrl} alt="" draggable={false} className="pointer-events-none absolute max-w-none" style={imgStyle} />
          {/* Face guide: the head should fill the oval, eyes on the line */}
          <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <ellipse cx="50" cy="44" rx={Math.min(30, 30 / ratio * 0.78)} ry="30" fill="none" stroke={whiteOn ? "rgba(30,58,95,0.75)" : "rgba(255,255,255,0.9)"} strokeWidth="1.2" strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />
            <line x1="20" x2="80" y1="40" y2="40" stroke={whiteOn ? "rgba(30,58,95,0.5)" : "rgba(255,255,255,0.6)"} strokeWidth="1" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
          </svg>
          {marks.length > 0 && (
            <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
              <polyline points={[...marks, marks[marks.length - 1]].map((p) => p.join(",")).join(" ")} fill="none" strokeWidth={BRUSH * 2} strokeLinecap="round" strokeLinejoin="round"
                stroke={brush === "restore" ? "rgba(16,185,129,0.45)" : "rgba(244,63,94,0.4)"} />
            </svg>
          )}
          {prefs.white && cut.state === "working" && (
            <p role="status" className="absolute inset-x-0 bottom-0 bg-slate-900/80 px-3 py-2 text-center text-sm font-medium text-white">Making the background white…</p>
          )}
        </div>
      </div>
      <p className="mt-2 px-1 text-sm text-slate-700">
        {brush === "erase" ? "Rub over what is left of the old background to make it white."
          : brush === "restore" ? "Rub over a part of the person that went missing to bring it back."
            : "Drag to move, pinch to zoom. Fit the head inside the oval with the eyes near the line."}
      </p>

      <div className="mt-3 flex items-center gap-3">
        <label htmlFor="ph-zoom" className="text-sm font-semibold text-slate-800">Zoom</label>
        <input id="ph-zoom" type="range" min={1} max={MAX_ZOOM} step={0.01} value={view.z}
          onChange={(e) => setView(clampView({ ...view, z: +e.target.value }))} className="h-11 flex-1 accent-navy-700" />
      </div>
      <div className="mt-2 grid grid-cols-4 gap-2">
        <button type="button" onClick={() => { setPref({ white: !prefs.white }); setBrush(""); if (cut.state === "failed") setCut({ state: "idle" }); }} aria-pressed={prefs.white}
          className={`inline-flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-xl text-[13px] font-semibold shadow-sm ${prefs.white ? "bg-navy-700 text-white" : "bg-white text-slate-900"}`}>
          <FiUser className="h-5 w-5" aria-hidden="true" /> White background
        </button>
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

      </div>
      <div>
      {prefs.white && cut.state === "failed" && (
        <div role="alert" className="mt-3 flex items-center gap-3 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">
          <p className="flex-1">{cut.message}</p>
          <button type="button" onClick={() => setCut({ state: "idle" })} className="min-h-[40px] shrink-0 rounded-full border border-amber-900 px-3 font-semibold">Try again</button>
        </div>
      )}
      {whiteOn && (
        <div className="mt-3 space-y-3 rounded-2xl bg-white p-3 shadow-sm">
          <Choice legend="Edge around the person" name="ph-edge" options={EDGES} value={prefs.edge} onChange={(v) => setPref({ edge: v })} />
          <div>
            <p className="mb-1.5 text-sm font-semibold text-slate-800">Fix by hand</p>
            <div className="flex flex-wrap gap-2">
              {[["erase", "Rub out"], ["restore", "Bring back"]].map(([id, text]) => (
                <button key={id} type="button" aria-pressed={brush === id} onClick={() => setBrush(brush === id ? "" : id)}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-3.5 text-sm font-medium ${brush === id ? "border-navy-700 bg-navy-700 text-white" : "border-slate-400 bg-white text-slate-900"}`}>
                  <FiEdit3 className="h-4 w-4" aria-hidden="true" /> {text}
                </button>
              ))}
              <button type="button" onClick={undo} disabled={!past.length} className="inline-flex min-h-[44px] items-center gap-2 rounded-lg px-3 text-sm font-medium text-navy-800 disabled:opacity-40">
                <FiCornerUpLeft className="h-4 w-4" aria-hidden="true" /> Undo
              </button>
            </div>
            {brush && <button type="button" onClick={() => setBrush("")} className="mt-2 min-h-[40px] text-sm font-semibold text-navy-700 underline">Done, move the photo again</button>}
          </div>
        </div>
      )}

      <div className="mt-4 space-y-4">
        {sizePicker}
        <TextField id="ph-customer" label="Customer name (optional)" value={customer} onChange={setCustomer} maxLength={60}
          hint={`File: ${["Photo", customer.trim()].filter(Boolean).join(" - ")}.jpg · ${spec.w} × ${spec.h} px, up to ${spec.kb} KB`} />
      </div>

      {warn && <p role="alert" className="mt-4 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">{warn}</p>}
      <ErrorBox error={error} />
      <PrimaryButton onClick={send} disabled={!!busy || !customOk || (prefs.white && cut.state === "working")} className="mt-4">
        <FiSend className="h-5 w-5" aria-hidden="true" /> {busy || (warn ? "Send anyway" : "Send to my desk")}
      </PrimaryButton>
      </div>
      </div>
    </PhoneShell>
  );
};

export default StaffPhoto;
