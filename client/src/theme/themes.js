// Colour themes staff pick in the sidebar. The colours live in themes.css; `swatch` is
// the theme's main shade for the picker, and `chart` gives Chart.js (canvas, which CSS
// can't reach) the theme's shades in light and dark mode.
// Keep the ids in sync with themes.css, index.html and server/routes/staff.js.
export const DEFAULT_THEME = 'ocean';

export const THEMES = [
  {
    id: 'ocean',
    label: 'Ocean',
    swatch: '#1e3a5f',
    chart: {
      light: { c700: '#1e3a5f', c900: '#0f1f3a', c500: '#3b6ea5', c400: '#64a0d6', c300: '#94b8d9', c200: '#c3d4e6' },
      dark: { c700: '#8fb8e3', c900: '#b8d0ea' },
    },
  },
  {
    id: 'emerald',
    label: 'Emerald',
    swatch: '#18553f',
    chart: {
      light: { c700: '#18553f', c900: '#0a2a1f', c500: '#2f8466', c400: '#5aa48b', c300: '#7fbfa7', c200: '#a9d8c5' },
      dark: { c700: '#8fd6bb', c900: '#b6e6d3' },
    },
  },
  {
    id: 'plum',
    label: 'Plum',
    swatch: '#4e2f60',
    chart: {
      light: { c700: '#4e2f60', c900: '#251530', c500: '#7d5491', c400: '#a07bae', c300: '#bd9cc9', c200: '#d7c0df' },
      dark: { c700: '#cfaee0', c900: '#e2cfec' },
    },
  },
  {
    id: 'terracotta',
    label: 'Terracotta',
    swatch: '#6e3a27',
    chart: {
      light: { c700: '#6e3a27', c900: '#341a12', c500: '#a65f42', c400: '#bf7f62', c300: '#d49e83', c200: '#e6c2ae' },
      dark: { c700: '#eab89c', c900: '#f3d3c1' },
    },
  },
  {
    id: 'slate',
    label: 'Slate',
    swatch: '#343a45',
    chart: {
      light: { c700: '#343a45', c900: '#16191f', c500: '#5d6676', c400: '#8a93a1', c300: '#a9b0bc', c200: '#c9ced6' },
      dark: { c700: '#c3cad6', c900: '#dde1e8' },
    },
  },
];

export const THEME_IDS = THEMES.map((theme) => theme.id);

export const normalizeTheme = (id) => (THEME_IDS.includes(id) ? id : DEFAULT_THEME);
