import React, { useCallback, useEffect, useRef, useState } from "react";
import { FiCornerUpLeft, FiRotateCcw, FiSend } from "react-icons/fi";
import { uploadScan } from "/src/services/scans";
import { formatBytes } from "@/utils/scanImage";
import { jpegUnder, newCanvas, toPng } from "@/utils/deskImage";
import { Choice, ErrorBox, PhoneShell, PrimaryButton, SentCard, TextField } from "@/components/phone/DeskParts";

/* /dashboard/staff/sign — Signature to desk. The customer signs on the phone's screen
   with a finger; the signature is cut to the ink, and sent to the same person's
   computer: a PNG with a clear background (for the PDF form filler, which lays it over
   a form) or a white JPG of a fixed size and file size, as portals ask for. */

const INKS = [["#0b1f4d", "Dark blue"], ["#111111", "Black"]];
const PENS = [[2.2, "Thin"], [3.2, "Medium"], [4.6, "Thick"]];
const OUTPUTS = [
  { id: "png", label: "PNG, clear background", hint: "For the form filler: it lays the signature over the form." },
  { id: "jpg", label: "JPG, white background", hint: "Any size, up to 50 KB.", maxKb: 50 },
  { id: "jpg-150x100", label: "JPG 150 × 100 px, up to 30 KB", hint: "Exactly 150 × 100 pixels, as many exam and job portals ask.", box: [150, 100], maxKb: 30 },
  { id: "jpg-140x60", label: "JPG 140 × 60 px, up to 20 KB", hint: "Exactly 140 × 60 pixels.", box: [140, 60], maxKb: 20 },
];
const PREFS_KEY = "sign-options";
const SCALE = 3; // the signature is redrawn this many times larger than on screen, for a crisp file

const loadPrefs = () => {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    return {
      ink: INKS.some(([v]) => v === p.ink) ? p.ink : INKS[0][0],
      pen: PENS.some(([v]) => v === p.pen) ? p.pen : PENS[1][0],
      output: OUTPUTS.some((o) => o.id === p.output) ? p.output : "png",
    };
  } catch {
    return { ink: INKS[0][0], pen: PENS[1][0], output: "png" };
  }
};

// One stroke: smooth curves through the midpoints of the finger's path
function drawStroke(g, pts, width, ink, k = 1) {
  if (!pts.length) return;
  g.strokeStyle = ink;
  g.fillStyle = ink;
  g.lineWidth = width * k;
  g.lineCap = "round";
  g.lineJoin = "round";
  if (pts.length === 1) {
    g.beginPath();
    g.arc(pts[0][0] * k, pts[0][1] * k, (width * k) / 2, 0, Math.PI * 2);
    g.fill();
    return;
  }
  g.beginPath();
  g.moveTo(pts[0][0] * k, pts[0][1] * k);
  for (let i = 1; i < pts.length - 1; i += 1) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    g.quadraticCurveTo(pts[i][0] * k, pts[i][1] * k, mx * k, my * k);
  }
  const last = pts[pts.length - 1];
  g.lineTo(last[0] * k, last[1] * k);
  g.stroke();
}

// The signature alone, cut to the ink with a little room, on a clear background
function inkOnly(strokes, width, ink) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) for (const [x, y] of s) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const pad = width * 2 + 4;
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  const c = newCanvas((x1 - x0) * SCALE, (y1 - y0) * SCALE);
  const g = c.getContext("2d");
  g.translate(-x0 * SCALE, -y0 * SCALE);
  for (const s of strokes) drawStroke(g, s, width, ink, SCALE);
  return c;
}

// The signature centred in a white box of exactly w x h pixels
function inBox(sig, w, h) {
  const c = newCanvas(w, h);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, w, h);
  const k = Math.min((w * 0.92) / sig.width, (h * 0.88) / sig.height);
  const dw = sig.width * k, dh = sig.height * k;
  g.imageSmoothingQuality = "high";
  g.drawImage(sig, (w - dw) / 2, (h - dh) / 2, dw, dh);
  return c;
}

const onWhite = (sig, maxSide = 900) => {
  const k = Math.min(1, maxSide / Math.max(sig.width, sig.height));
  const c = newCanvas(sig.width * k, sig.height * k);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = "high";
  g.drawImage(sig, 0, 0, c.width, c.height);
  return c;
};

const scaledDown = (sig, maxSide = 900) => {
  const k = Math.min(1, maxSide / Math.max(sig.width, sig.height));
  if (k === 1) return sig;
  const c = newCanvas(sig.width * k, sig.height * k);
  const g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(sig, 0, 0, c.width, c.height);
  return c;
};

const StaffSign = () => {
  const [prefs, setPrefs] = useState(loadPrefs);
  const [strokes, setStrokes] = useState([]); // [[ [x, y], … ], …] in screen pixels
  const [customer, setCustomer] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [warn, setWarn] = useState("");
  const [sent, setSent] = useState(null);
  const pad = useRef(null);
  const wrap = useRef(null);
  const live = useRef(null); // the stroke being drawn
  const [size, setSize] = useState({ w: 320, h: 200 });

  const output = OUTPUTS.find((o) => o.id === prefs.output);
  const setPref = (k) => (v) => { setPrefs((p) => ({ ...p, [k]: v })); setWarn(""); setError(""); };

  useEffect(() => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage blocked */ }
  }, [prefs]);

  // The pad fills the width; on a phone held sideways it gets more room
  useEffect(() => {
    const measure = () => {
      const w = Math.round(wrap.current?.clientWidth || 320);
      const tall = window.innerHeight || 600;
      setSize({ w, h: Math.round(Math.min(Math.max(w * 0.5, 170), tall * 0.55, 340)) });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [sent]);

  const redraw = useCallback(() => {
    const c = pad.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    const g = c.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    for (const s of strokes) drawStroke(g, s, prefs.pen, prefs.ink);
  }, [size, strokes, prefs.pen, prefs.ink]);

  useEffect(() => { redraw(); }, [redraw]);

  const at = (e) => {
    const r = pad.current.getBoundingClientRect();
    return [Math.min(Math.max(e.clientX - r.left, 0), r.width), Math.min(Math.max(e.clientY - r.top, 0), r.height)];
  };
  const down = (e) => {
    e.preventDefault();
    pad.current.setPointerCapture(e.pointerId);
    live.current = [at(e)];
    setWarn("");
    const g = pad.current.getContext("2d");
    drawStroke(g, live.current, prefs.pen, prefs.ink);
  };
  const move = (e) => {
    if (!live.current) return;
    const events = e.nativeEvent.getCoalescedEvents?.() || [e.nativeEvent];
    for (const ev of events) live.current.push(at(ev));
    // draw just the newest piece so the line keeps up with the finger
    const g = pad.current.getContext("2d");
    drawStroke(g, live.current.slice(-4), prefs.pen, prefs.ink);
  };
  const up = () => {
    if (!live.current) return;
    const s = live.current;
    live.current = null;
    setStrokes((list) => [...list, s]);
  };

  const send = async () => {
    setError("");
    if (!strokes.length) { setError("Ask the customer to sign in the box first."); return; }
    setBusy("Sending…");
    try {
      const sig = inkOnly(strokes, prefs.pen, prefs.ink);
      let blob, fits = true;
      if (output.id === "png") {
        blob = toPng(scaledDown(sig));
      } else if (output.box) {
        ({ blob, fits } = jpegUnder(inBox(sig, output.box[0], output.box[1]), output.maxKb * 1024));
      } else {
        ({ blob, fits } = jpegUnder(onWhite(sig), output.maxKb * 1024));
      }
      if (!fits && !warn) {
        setWarn(`The smallest this can be made is ${formatBytes(blob.size)}, over ${output.maxKb} KB. Try a thinner pen, or tap Send again to send it anyway.`);
        return;
      }
      const name = ["Signature", customer.trim()].filter(Boolean).join(" - ");
      setSent(await uploadScan(blob, { name, kind: "signature", notify: true }));
      setWarn("");
    } catch (err) {
      setError(err.message || "Couldn't send the signature.");
    } finally {
      setBusy("");
    }
  };

  const again = () => { setStrokes([]); setCustomer(""); setSent(null); setError(""); setWarn(""); };

  if (sent) {
    return (
      <PhoneShell narrow title="Signature to desk">
        <SentCard item={sent} againLabel="Take another signature" onAgain={again} />
      </PhoneShell>
    );
  }

  return (
    <PhoneShell narrow title="Signature to desk">
      <p className="mb-2 px-1 text-sm text-slate-700">Hand the phone to the customer and ask them to sign in the box. Turn the phone sideways for more room.</p>
      <div ref={wrap} className="relative">
        <canvas ref={pad} role="img" aria-label="Signature box. Sign here with a finger."
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          style={{ width: size.w, height: size.h }}
          className="block touch-none rounded-2xl border-2 border-dashed border-slate-400 bg-white" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-6 border-b border-slate-300" style={{ top: size.h * 0.72 }} />
        {!strokes.length && (
          <p aria-hidden="true" className="pointer-events-none absolute inset-x-0 text-center text-sm text-slate-400" style={{ top: size.h * 0.72 + 6 }}>Sign above the line</p>
        )}
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setStrokes((s) => s.slice(0, -1))} disabled={!strokes.length}
          className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold text-slate-900 shadow-sm disabled:opacity-50">
          <FiCornerUpLeft className="h-5 w-5" aria-hidden="true" /> Undo
        </button>
        <button type="button" onClick={() => { setStrokes([]); setWarn(""); }} disabled={!strokes.length}
          className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold text-red-700 shadow-sm disabled:opacity-50">
          <FiRotateCcw className="h-5 w-5" aria-hidden="true" /> Clear
        </button>
      </div>

      <div className="mt-4 space-y-4">
        <Choice legend="Ink" name="sg-ink" options={INKS} value={prefs.ink} onChange={setPref("ink")} />
        <Choice legend="Pen" name="sg-pen" options={PENS} value={prefs.pen} onChange={setPref("pen")} />
        <fieldset>
          <legend className="mb-1.5 text-sm font-semibold text-slate-800">Send as</legend>
          <div className="space-y-2">
            {OUTPUTS.map((o) => (
              <label key={o.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-300 bg-white p-3 has-[:checked]:border-navy-700 has-[:checked]:ring-1 has-[:checked]:ring-navy-700">
                <input type="radio" name="sg-output" checked={prefs.output === o.id} onChange={() => setPref("output")(o.id)} className="mt-1 h-4 w-4 accent-navy-700" />
                <span>
                  <span className="block text-[15px] font-semibold text-slate-900">{o.label}</span>
                  <span className="block text-sm text-slate-600">{o.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <TextField id="sg-customer" label="Customer name (optional)" value={customer} onChange={setCustomer} maxLength={60}
          hint={`File name: ${["Signature", customer.trim()].filter(Boolean).join(" - ")}.${output.id === "png" ? "png" : "jpg"}`} />
      </div>

      {warn && <p role="alert" className="mt-4 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">{warn}</p>}
      <ErrorBox error={error} />
      <PrimaryButton onClick={send} disabled={!!busy} className="mt-4">
        <FiSend className="h-5 w-5" aria-hidden="true" /> {busy || (warn ? "Send anyway" : "Send to my desk")}
      </PrimaryButton>
    </PhoneShell>
  );
};

export default StaffSign;
