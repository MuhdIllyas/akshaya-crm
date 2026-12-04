// Colour themes staff pick on My Profile. The colours live in themes.css; `swatch` is
// the theme's main shade for the picker, `chart` gives Chart.js (canvas, which CSS
// can't reach) the theme's shades in light and dark mode, and `series` is the ordered
// set of chart colours the dashboards' Recharts charts use (see useChartColors).
// Status colours (green paid/present, red overdue/expenses, amber pending) are not here:
// they mean the same thing in every theme.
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
    series: {
      light: ['#1e3a5f', '#5b8fc7', '#e0873a', '#b9cfe6', '#2f8466', '#c9a227'],
      dark: ['#8fb8e3', '#4f86c2', '#f0a45f', '#3b5878', '#5fbf97', '#e0c25a'],
    },
  },
  {
    id: 'indigo',
    label: 'Indigo',
    swatch: '#3730a3',
    chart: {
      light: { c700: '#4f46e5', c900: '#1e1b4b', c500: '#6366f1', c400: '#818cf8', c300: '#a5b4fc', c200: '#c7d2fe' },
      dark: { c700: '#a5b4fc', c900: '#c7d2fe' },
    },
    series: {
      light: ['#4f46e5', '#8b8cf0', '#f59e0b', '#c7d2fe', '#0d9488', '#a855f7'],
      dark: ['#a5b4fc', '#6d6ae8', '#fbbf4d', '#3f3b8a', '#2dd4bf', '#c084fc'],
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
    series: {
      light: ['#18553f', '#4fa585', '#d98a3a', '#a9d8c5', '#3b6ea5', '#b8902a'],
      dark: ['#8fd6bb', '#3d9a78', '#eea85e', '#2b5e4c', '#7fa9d8', '#e0c25a'],
    },
  },
  {
    id: 'teal',
    label: 'Teal',
    swatch: '#0f5e66',
    chart: {
      light: { c700: '#0f5e66', c900: '#062f33', c500: '#16878f', c400: '#45a8ad', c300: '#72c2c5', c200: '#a2dadc' },
      dark: { c700: '#86d3d6', c900: '#b4e5e6' },
    },
    series: {
      light: ['#0f5e66', '#3aa9ae', '#e07a45', '#a8dcdc', '#4e5fa8', '#b8902a'],
      dark: ['#86d3d6', '#2a9ca2', '#f09a6a', '#235b60', '#9aa8e6', '#e0c25a'],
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
    series: {
      light: ['#4e2f60', '#9a72b0', '#e0a23c', '#d7c0df', '#2f7f86', '#c05a6a'],
      dark: ['#cfaee0', '#9671ad', '#f0bd5e', '#4f3763', '#5fb3b9', '#e88a98'],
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
    series: {
      light: ['#6e3a27', '#c07a5a', '#2f7f86', '#e6c2ae', '#5d6676', '#c9a227'],
      dark: ['#eab89c', '#b8704f', '#5fb3b9', '#5c3a2c', '#aeb6c4', '#e0c25a'],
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
    series: {
      light: ['#343a45', '#7a8496', '#3b82c4', '#c9ced6', '#e0873a', '#2f8466'],
      dark: ['#c3cad6', '#7a8496', '#6aa8e0', '#3f4654', '#f0a45f', '#5fbf97'],
    },
  },
];

export const THEME_IDS = THEMES.map((theme) => theme.id);

export const normalizeTheme = (id) => (THEME_IDS.includes(id) ? id : DEFAULT_THEME);

export const findTheme = (id) => THEMES.find((theme) => theme.id === id) ?? THEMES[0];
