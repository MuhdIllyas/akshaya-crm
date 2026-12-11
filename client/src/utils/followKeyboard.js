/* iPhone and iPad: the keyboard does not make the page shorter, it only covers it, and
   Safari then slides the page up to show the typing box. With a page that is exactly one
   screen tall it can slide right past the end, so the whole screen turns white until the
   first letter is typed.

   followKeyboard(getElement) keeps that element exactly over the part of the screen that
   can be seen for as long as the keyboard is open, wherever Safari has slid the page to.
   (On Android the page itself gets shorter, so nothing happens there.)

   Opened from the Home Screen, an iPhone is different from Safari: the keyboard makes
   window.innerHeight shorter too, so the keyboard can't be told from comparing heights.
   On an iPhone the element is therefore held whenever a text box in it has the focus.
   The class "no-focus-slide" (index.css) keeps the iPhone from sliding the page at all.

   onChange(open) is called when it starts and stops. Returns a function that ends it. */

const PHONE_WIDTH = 768;
const KEYBOARD = 120; // px: smaller changes are Safari's own bars
const NO_REPORT_MS = 700; // an iPhone that has said nothing about its keyboard by then
const USUAL_KEYBOARD = 0.42; // of the screen's height, only used for such an iPhone
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const SETTLE_MS = 1300; // the keyboard slides in, and Safari moves the page, within this

const isTextBox = (el) => !!el && (el.tagName === "TEXTAREA" || el.isContentEditable
  || (el.tagName === "INPUT" && !/^(button|checkbox|radio|file|range|submit|reset|color)$/i.test(el.type)));

const STYLES = ["position", "top", "left", "width", "height", "margin", "zIndex"];

export function followKeyboard(getElement, onChange = () => {}) {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  let saved = null; // the element's own inline styles, while it is being held
  let held = null;
  let frame = 0;
  let until = 0;
  let full = { w: 0, h: 0 }; // the window without a keyboard
  let reported = false; // has the keyboard ever shown up in the heights?
  let focusedAt = 0;

  /** The height that can be seen, whichever of the two numbers the iPhone changes. */
  const visibleHeight = () => {
    const h = Math.min(vv.height, window.innerHeight);
    if (full.w !== window.innerWidth) full = { w: window.innerWidth, h: 0 };
    full.h = Math.max(full.h, window.innerHeight);
    if (full.h - h > KEYBOARD) reported = true;
    else if (!reported && isApple() && focusedAt && performance.now() - focusedAt > NO_REPORT_MS) return Math.round(full.h * (1 - USUAL_KEYBOARD));
    return h;
  };

  const release = () => {
    if (!held) return;
    for (const k of STYLES) held.style[k] = saved[k];
    held = null;
    saved = null;
    window.scrollTo(0, 0); // Safari leaves the page where it slid it
    onChange(false);
  };

  const place = () => {
    const el = getElement();
    const box = document.activeElement;
    const typing = window.innerWidth < PHONE_WIDTH && isTextBox(box);
    if (!typing) focusedAt = 0;
    else if (!focusedAt) focusedAt = performance.now();
    const height = visibleHeight();
    const open = typing && (isApple() ? !!el?.contains(box) : window.innerHeight - vv.height > KEYBOARD);
    if (!el || !open) { release(); return; }
    if (held !== el) {
      release();
      held = el;
      saved = Object.fromEntries(STYLES.map((k) => [k, el.style[k]]));
      Object.assign(el.style, { position: "fixed", margin: "0", zIndex: "45" });
      onChange(true);
    }
    const want = { top: `${vv.offsetTop}px`, left: `${vv.offsetLeft}px`, width: `${vv.width}px`, height: `${height}px` };
    for (const k of Object.keys(want)) if (el.style[k] !== want[k]) el.style[k] = want[k];
  };

  // Every frame while things are moving: Safari does not report each step of the slide
  const run = () => {
    frame = 0;
    place();
    if (performance.now() < until) frame = requestAnimationFrame(run);
  };
  const watch = () => {
    until = performance.now() + SETTLE_MS;
    place();
    if (!frame) frame = requestAnimationFrame(run);
  };

  visibleHeight(); // learn the full height before any keyboard
  const slow = setInterval(() => { if (held) place(); }, 500);
  vv.addEventListener("resize", watch);
  vv.addEventListener("scroll", place);
  window.addEventListener("resize", watch);
  window.addEventListener("scroll", place, { passive: true });
  document.addEventListener("focusin", watch);
  document.addEventListener("focusout", watch);
  return () => {
    clearInterval(slow);
    cancelAnimationFrame(frame);
    vv.removeEventListener("resize", watch);
    vv.removeEventListener("scroll", place);
    window.removeEventListener("resize", watch);
    window.removeEventListener("scroll", place);
    document.removeEventListener("focusin", watch);
    document.removeEventListener("focusout", watch);
    release();
  };
}
