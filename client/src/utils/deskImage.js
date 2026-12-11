/* Canvas helpers for the phone <-> desk pages (signature, passport photo, customer
   upload). The page-scanning maths lives in scanImage.js; this is the browser side:
   opening a photo, and turning a canvas into a JPEG or PNG file of a given size. */

import { fitToSize } from "@/utils/scanImage";
import { toBase64 } from "@/utils/saveFile";

export const newCanvas = (w, h) => {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
};

/** A picture file -> a canvas no longer than maxSide on its long side (turned the right way up). */
export async function fileToCanvas(file, maxSide = 2000) {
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
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = newCanvas(src.width * k, src.height * k);
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  src.close?.();
  return c;
}

/** The canvas turned a quarter turn clockwise. */
export const rotated = (canvas) => {
  const c = newCanvas(canvas.height, canvas.width);
  const g = c.getContext("2d");
  g.translate(c.width, 0);
  g.rotate(Math.PI / 2);
  g.drawImage(canvas, 0, 0);
  return c;
};

// toDataURL and not toBlob: toBlob waits for the browser's next free moment, which takes
// about a second each time when the screen is dimmed or the tab is in the background.
function dataUrlBlob(url, type) {
  const text = atob(url.slice(url.indexOf(",") + 1));
  if (!url.startsWith(`data:${type}`) || !text.length) throw new Error("This phone couldn't make the picture.");
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  return new Blob([bytes], { type });
}

export const toJpeg = (canvas, quality = 0.92) => dataUrlBlob(canvas.toDataURL("image/jpeg", quality), "image/jpeg");
export const toPng = (canvas) => dataUrlBlob(canvas.toDataURL("image/png"), "image/png");

/** A canvas -> a JPEG no larger than maxBytes, keeping its exact size in pixels (only
    the quality is lowered). Portals that ask for, say, 150 x 200 px want those pixels.
    Returns { blob, fits }; when nothing fits, the smallest one tried. */
export function jpegUnder(canvas, maxBytes, { top = 0.95, bottom = 0.3, steps = 7 } = {}) {
  const best = toJpeg(canvas, top);
  if (!maxBytes || best.size <= maxBytes) return { blob: best, fits: true };
  const low = toJpeg(canvas, bottom);
  if (low.size > maxBytes) return { blob: low, fits: false };
  let lo = bottom, hi = top, found = low;
  for (let i = 0; i < steps; i += 1) {
    const mid = (lo + hi) / 2;
    const f = toJpeg(canvas, mid);
    if (f.size <= maxBytes) { found = f; lo = mid; } else { hi = mid; }
  }
  return { blob: found, fits: true };
}

/** A canvas -> a JPEG no larger than maxBytes, made smaller in pixels if it has to be. */
export async function jpegShrunk(canvas, maxBytes) {
  const cache = new Map([[1, canvas]]);
  const at = (scale) => {
    if (!cache.has(scale)) {
      const c = newCanvas(canvas.width * scale, canvas.height * scale);
      const g = c.getContext("2d");
      g.imageSmoothingQuality = "high";
      g.drawImage(canvas, 0, 0, c.width, c.height);
      cache.set(scale, c);
    }
    return cache.get(scale);
  };
  const r = await fitToSize((q, s) => toJpeg(at(s), q), maxBytes);
  return { blob: r.file, fits: r.fits };
}

/** Inside the Sahayi Android app (a WebView). It cannot open a new tab or download a
    file the page made, so files are handed to the app (window.SahayiApp). */
export const inSahayiApp = () => typeof window !== "undefined" && typeof window.SahayiApp?.saveFile === "function";

// The app's own share sheet, from app version 1.7 (SahayiApp.shareFile and shareText)
const appShare = () => typeof window !== "undefined" && typeof window.SahayiApp?.shareFile === "function";

const browserShare = () => {
  try {
    return typeof navigator !== "undefined" && !!navigator.canShare
      && navigator.canShare({ files: [new File(["x"], "x.txt", { type: "text/plain" })] });
  } catch {
    return false;
  }
};

/** Can a file be sent through the phone's share sheet (WhatsApp, Gmail…) here? */
export const canShareFiles = () => appShare() || browserShare();

/** Share a file through the phone's share sheet: the app's where it has one, else the browser's. */
export async function shareBlob(blob, name) {
  if (appShare()) {
    window.SahayiApp.shareFile(await toBase64(blob), blob.type || "", name);
    return;
  }
  const file = new File([blob], name, { type: blob.type });
  await navigator.share({ files: [file], title: name });
}

const appShareText = () => typeof window !== "undefined" && typeof window.SahayiApp?.shareText === "function";

/** Can text be sent through the phone's share sheet here? */
export const canShareText = () => appShareText() || (typeof navigator !== "undefined" && !!navigator.share);

/** Share text through the phone's share sheet: the app's where it has one, else the browser's. */
export async function shareTextOut(text) {
  if (appShareText()) { window.SahayiApp.shareText(text); return; }
  await navigator.share({ text });
}

/** Copy text, with an old-style fallback for pages not served over https. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    area.remove();
    return ok;
  }
}
