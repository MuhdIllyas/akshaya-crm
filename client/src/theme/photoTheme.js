// Background photo theme: reads the colours of a staff member's picture and builds a full
// theme from them (buttons, links, greys, dark mode, charts). The server stores only the
// numbers in `settings` (see server/utils/photoBackground.js); everything else is worked
// out here. The rules that put the photo behind the app are in photo.css.
//
// Colours are handled in OKLCH (lightness, chroma, hue), where equal lightness really
// looks equally light. That is what keeps text readable whatever the hue.

export const PHOTO_THEME = 'photo';
export const DEFAULT_PHOTO_OPTIONS = { pick: 0, blur: 5, cards: 70 };
export const BLUR_RANGE = { min: 0, max: 24 };
export const CARDS_RANGE = { min: 40, max: 95 };

const MAX_SIDE = 1920;
const SAMPLE = { width: 64, height: 40 };
const WHITE = [255, 255, 255];

// --- Colour maths ---
const toLinear = (value) => {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (value) => {
  const v = Math.min(1, Math.max(0, value));
  return Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255);
};

const rgbToLch = ([red, green, blue]) => {
  const [r, g, b] = [toLinear(red), toLinear(green), toLinear(blue)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    c: Math.hypot(a, bb),
    h: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360,
  };
};

const lchToRgb = (lightness, chroma, hue) => {
  const angle = (hue * Math.PI) / 180;
  const a = chroma * Math.cos(angle);
  const b = chroma * Math.sin(angle);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
};

const toHex = (rgb) => `#${rgb.map((part) => part.toString(16).padStart(2, '0')).join('')}`;
const luminance = ([r, g, b]) => 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
export const contrast = (one, two) => {
  const [a, b] = [luminance(one), luminance(two)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};
const blend = (from, to, amount) => from.map((part, i) => part + (to[i] - part) * amount);
const hueGap = (a, b) => {
  const gap = Math.abs(a - b) % 360;
  return gap > 180 ? 360 - gap : gap;
};

// --- Reading the photo ---
const BINS = 24;
const BIN_SIZE = 360 / BINS;

/** The photo's three strongest colours and how dark/bright it gets, from small-copy RGBA pixels. */
export const readPhotoColours = (pixels) => {
  const bins = Array.from({ length: BINS }, () => ({ weight: 0, x: 0, y: 0, chroma: 0 }));
  const shades = [];
  for (let i = 0; i < pixels.length; i += 4) {
    const rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
    shades.push({ lum: luminance(rgb), rgb });
    const { l, c, h } = rgbToLch(rgb);
    if (c < 0.012) continue; // grey: no colour to speak of
    const weight = c * (l > 0.12 && l < 0.97 ? 1 : 0.2);
    const bin = bins[Math.floor(h / BIN_SIZE) % BINS];
    bin.weight += weight;
    bin.x += weight * Math.cos((h * Math.PI) / 180);
    bin.y += weight * Math.sin((h * Math.PI) / 180);
    bin.chroma += weight * c;
  }

  const ranked = bins
    .map((bin, i) => ({
      weight: bin.weight + 0.5 * (bins[(i + 1) % BINS].weight + bins[(i + BINS - 1) % BINS].weight),
      own: bin.weight,
      h: ((Math.atan2(bin.y, bin.x) * 180) / Math.PI + 360) % 360,
      c: bin.weight ? bin.chroma / bin.weight : 0,
    }))
    .filter((bin) => bin.own > 0)
    .sort((a, b) => b.weight - a.weight);

  const found = [];
  ranked.forEach((bin) => {
    if (found.length < 3 && found.every((other) => hueGap(other.h, bin.h) > 38)) found.push({ h: bin.h, c: bin.c });
  });
  // A grey or one-colour photo still offers three choices
  const firstHue = found[0]?.h ?? 250;
  while (found.length < 3) found.push({ h: (firstHue + found.length * 120) % 360, c: 0.04 });

  shades.sort((a, b) => a.lum - b.lum);
  const mean = shades.reduce((sum, shade) => sum + shade.lum, 0) / shades.length;
  return {
    found: found.map(({ h, c }) => ({ h: Math.round(h), c: Math.round(c * 1000) / 1000 })),
    dark: shades[Math.floor(shades.length * 0.04)].rgb,
    light: shades[Math.floor(shades.length * 0.96)].rgb,
    mean: Math.round(mean * 1000) / 1000,
  };
};

/** Dark photos look best in dark mode. */
export const prefersDark = (info) => info.mean < 0.18;

const loadImage = (url) =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('That file could not be opened. Try a JPG or PNG photo.'));
    image.src = url;
  });

/**
 * Shrinks a chosen picture to a screen-sized JPEG and reads its colours.
 * Redrawing it also drops hidden details such as where the photo was taken.
 */
export const preparePhoto = async (file) => {
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff'; // see-through PNGs
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    const small = document.createElement('canvas');
    small.width = SAMPLE.width;
    small.height = SAMPLE.height;
    const smallContext = small.getContext('2d', { willReadFrequently: true });
    smallContext.imageSmoothingQuality = 'high';
    smallContext.drawImage(canvas, 0, 0, SAMPLE.width, SAMPLE.height);
    const info = readPhotoColours(smallContext.getImageData(0, 0, SAMPLE.width, SAMPLE.height).data);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (!blob) throw new Error('That photo could not be prepared. Try another one.');
    return { blob, info };
  } finally {
    URL.revokeObjectURL(url);
  }
};

// --- Building the theme ---
// Reds become orange, so buttons never look like an alert.
const safeHue = (h) => (h < 45 || h > 345 ? 52 : h);

// [shade, lightness, share of the photo's chroma]
const SCALE = [
  [50, 0.97, 0.15], [100, 0.925, 0.35], [200, 0.85, 0.55], [300, 0.75, 0.75], [400, 0.65, 0.9],
  [500, 0.52, 1], [600, 0.43, 1], [700, 0.36, 1], [800, 0.3, 0.9], [900, 0.21, 0.6],
];

// The thinnest layer of `cover` over the photo that keeps `text` readable on its worst part.
const veilFor = (worst, cover, text, start) => {
  let amount = start;
  while (amount < 0.92 && contrast(text, blend(worst, cover, amount)) < 4.6) amount += 0.02;
  return amount;
};

const rgba = (rgb, alpha) => `rgba(${rgb.map(Math.round).join(', ')}, ${alpha.toFixed(2)})`;

export const buildPhotoTheme = ({ info, pick, blur, cards }) => {
  const main = info.found[pick];
  const hue = safeHue(main.h);
  const chroma = Math.min(0.1, Math.max(0.03, main.c * 0.85));
  const shade = (l, share = 1) => lchToRgb(l, chroma * share, hue);

  const navy = Object.fromEntries(SCALE.map(([step, l, share]) => [step, toHex(shade(l, share))]));

  // Light mode: greys take a hint of the photo's colour and are darker than usual, because
  // they can sit straight on the photo.
  const lightFaint = shade(0.41, 0.3);
  const light = {
    veil: rgba(WHITE, veilFor(info.dark, WHITE, lightFaint, 0.2)),
    surface50: toHex(shade(0.975, 0.1)),
    surface100: toHex(shade(0.95, 0.15)),
    muted: toHex(shade(0.37, 0.3)),
    faint: toHex(lightFaint),
  };

  const darkPage = shade(0.22, 0.35);
  const darkFaint = shade(0.78, 0.2);
  const dark = {
    veil: rgba(darkPage, veilFor(info.light, darkPage, darkFaint, 0.38)),
    page: toHex(darkPage),
    card: toHex(shade(0.27, 0.35)),
    raised: toHex(shade(0.325, 0.35)),
    'line-soft': toHex(shade(0.36, 0.35)),
    line: toHex(shade(0.41, 0.35)),
    'line-strong': toHex(shade(0.48, 0.35)),
    'text-strong': toHex(shade(0.95, 0.1)),
    text: toHex(shade(0.92, 0.12)),
    muted: toHex(shade(0.84, 0.18)),
    subtle: toHex(darkFaint),
    accent: toHex(shade(0.85, 0.75)),
    btn: toHex(shade(0.47)),
    'btn-hover': toHex(shade(0.41)),
    brand: toHex(shade(0.55)),
    'brand-line': toHex(shade(0.64)),
    'brand-text': toHex(shade(0.8, 0.8)),
    'brand-deep': toHex(shade(0.31, 0.8)),
    'chart-deep': toHex(shade(0.89, 0.5)),
  };

  const second = info.found[pick === 0 ? 1 : 0];
  const secondChroma = Math.min(0.12, Math.max(0.07, second.c));
  const other = (l, offset = 0) => toHex(lchToRgb(l, secondChroma, (safeHue(second.h) + offset) % 360));

  const vars = (entries, prefix) =>
    Object.entries(entries).map(([name, value]) => `--${prefix}-${name}:${value}`).join(';');
  const { veil: darkVeil, ...darkShades } = dark;

  return {
    id: PHOTO_THEME,
    css: `@media screen{:root[data-theme="photo"]{${vars(navy, 'color-navy')};--photo-veil:${light.veil};`
      + `--photo-blur:${blur}px;--photo-cards:${cards}%;--photo-50:${light.surface50};--photo-100:${light.surface100};`
      + `--photo-muted:${light.muted};--photo-faint:${light.faint}}`
      + `:root.dark[data-theme="photo"]{--photo-veil:${darkVeil};${vars(darkShades, 'dm')}}}`,
    chart: {
      light: { c700: navy[700], c900: navy[900], c500: navy[500], c400: navy[400], c300: navy[300], c200: navy[200] },
      dark: { c700: dark.accent, c900: dark['chart-deep'] },
    },
    series: {
      light: [navy[700], navy[400], other(0.62), navy[200], other(0.5, 140), '#c9a227'],
      dark: [dark.accent, dark['brand-line'], other(0.78), dark['line-strong'], other(0.74, 140), '#e0c25a'],
    },
  };
};

/** The button colour each of the photo's colours gives, for the picker. */
export const photoSwatches = (settings) =>
  settings.info.found.map((colour) => {
    const chroma = Math.min(0.1, Math.max(0.03, colour.c * 0.85));
    return toHex(lchToRgb(0.36, chroma, safeHue(colour.h)));
  });
