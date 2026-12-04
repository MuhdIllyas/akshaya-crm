import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Chart } from 'chart.js';
import axios from 'axios';
import { DEFAULT_THEME, THEMES, findTheme, normalizeTheme } from '../theme/themes';

const STORAGE_KEY = 'akshaya-theme';
// The colour theme is saved on the staff account; this copy lets index.html apply it before first paint.
const COLOUR_THEME_KEY = 'akshaya-colour-theme';
const PREFERENCES = ['light', 'dark', 'system'];

// Dashboards, login and customer pages (including registration) follow the theme;
// the other public pages stay light. Keep in sync with the inline script in index.html.
const THEMED_PATH = /^\/(dashboard|login|customer\/)/;

const systemQuery = () => window.matchMedia('(prefers-color-scheme: dark)');

const readPreference = () => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return PREFERENCES.includes(stored) ? stored : 'light';
  } catch {
    return 'light';
  }
};

// --- Chart.js draws on canvas, so CSS can't reach it ---
const CHART_TEXT = { light: '#64748b', dark: '#a9b5c2' };
const CHART_GRID = { light: 'rgba(0, 0, 0, 0.1)', dark: '#3b4859' };

// Pages pass the original navy shades (Ocean, light mode) to Chart.js. Each one maps to
// a slot, and the slot is redrawn in the active theme and mode, keeping any transparency.
const parseColor = (value) => {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
  if (hex) return { rgb: hex.slice(1).map((part) => parseInt(part, 16)).join(','), alpha: 1, isHex: true };
  const fn = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value);
  if (fn) return { rgb: `${fn[1]},${fn[2]},${fn[3]}`, alpha: fn[4] === undefined ? 1 : Number(fn[4]), isHex: false };
  return null;
};

const SOURCE_SLOTS = Object.fromEntries(
  Object.entries(THEMES[0].chart.light).map(([slot, color]) => [parseColor(color).rgb, slot])
);

const toThemeColor = (value, palette) => {
  if (typeof value !== 'string') return value;
  const parsed = parseColor(value.trim());
  const slot = parsed && SOURCE_SLOTS[parsed.rgb];
  if (!slot) return value;
  const target = palette[slot];
  if (parsed.isHex && parsed.alpha === 1) return target;
  const rgb = parseColor(target).rgb.split(',').join(', ');
  return parsed.alpha === 1 ? `rgb(${rgb})` : `rgba(${rgb}, ${parsed.alpha})`;
};

const swapColor = (value, palette) => {
  if (Array.isArray(value)) return value.map((item) => toThemeColor(item, palette));
  return toThemeColor(value, palette);
};

// Per dataset: the colour the page set, and what we turned it into. If the page later
// sets a new colour, that becomes the source; otherwise we keep mapping from the original.
const datasetSources = new WeakMap();
const sameColor = (a, b) => (Array.isArray(a) ? JSON.stringify(a) === JSON.stringify(b) : a === b);

let chartPalette = THEMES[0].chart.light;

Chart.register({
  id: 'colourThemeDatasets',
  beforeUpdate(chart) {
    chart.data.datasets.forEach((dataset) => {
      const sources = datasetSources.get(dataset) ?? {};
      Object.keys(dataset).forEach((key) => {
        if (!/color/i.test(key)) return;
        const seen = sources[key];
        const source = seen && sameColor(dataset[key], seen.out) ? seen.src : dataset[key];
        const out = swapColor(source, chartPalette);
        sources[key] = { src: source, out };
        dataset[key] = out;
      });
      datasetSources.set(dataset, sources);
    });
  },
});

const applyChartTheme = (isDark, themeId) => {
  const mode = isDark ? 'dark' : 'light';
  const { chart } = THEMES.find((theme) => theme.id === themeId) ?? THEMES[0];
  chartPalette = isDark ? { ...chart.light, ...chart.dark } : chart.light;
  Chart.defaults.color = CHART_TEXT[mode];
  Chart.defaults.borderColor = CHART_GRID[mode];
  Object.values(Chart.instances).forEach((instance) => instance.update('none'));
};

const applyColourTheme = (themeId) => {
  const root = document.documentElement;
  if (themeId === DEFAULT_THEME) delete root.dataset.theme;
  else root.dataset.theme = themeId;
};

/**
 * Runs `capture` with the default look (light, Ocean) applied, for snapshots of on-screen
 * content (PDF exports) that should look the same whichever theme the user has picked.
 */
export const withLightTheme = async (capture) => {
  const root = document.documentElement;
  const wasDark = root.classList.contains('dark');
  const themeId = normalizeTheme(root.dataset.theme);
  if (!wasDark && themeId === DEFAULT_THEME) return capture();

  root.classList.remove('dark');
  applyColourTheme(DEFAULT_THEME);
  applyChartTheme(false, DEFAULT_THEME);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  try {
    return await capture();
  } finally {
    root.classList.toggle('dark', wasDark);
    applyColourTheme(themeId);
    applyChartTheme(wasDark, themeId);
  }
};

const readColourTheme = () => {
  try {
    return normalizeTheme(localStorage.getItem(COLOUR_THEME_KEY));
  } catch {
    return DEFAULT_THEME;
  }
};

const storeColourTheme = (themeId) => {
  try {
    localStorage.setItem(COLOUR_THEME_KEY, themeId);
  } catch {
    // Private browsing can block storage; the theme still applies until reload.
  }
};

const ThemeContext = createContext(null);

export const ThemeProvider = ({ children }) => {
  const { pathname } = useLocation();
  const [preference, setPreferenceState] = useState(readPreference);
  const [systemDark, setSystemDark] = useState(() => systemQuery().matches);
  const [colourTheme, setColourThemeState] = useState(readColourTheme);

  useEffect(() => {
    const query = systemQuery();
    const onSystemChange = (event) => setSystemDark(event.matches);
    const onStorage = (event) => {
      if (event.key === STORAGE_KEY) setPreferenceState(readPreference());
      if (event.key === COLOUR_THEME_KEY) setColourThemeState(readColourTheme());
    };
    query.addEventListener('change', onSystemChange);
    window.addEventListener('storage', onStorage);
    return () => {
      query.removeEventListener('change', onSystemChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const wantsDark = preference === 'dark' || (preference === 'system' && systemDark);
  const themedPage = THEMED_PATH.test(pathname);
  const isDark = wantsDark && themedPage;
  const activeColourTheme = themedPage ? colourTheme : DEFAULT_THEME;

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    applyColourTheme(activeColourTheme);
    applyChartTheme(isDark, activeColourTheme);
  }, [isDark, activeColourTheme]);

  const setPreference = useCallback((next) => {
    setPreferenceState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Private browsing can block storage; the choice still applies until reload.
    }
  }, []);

  // Picked in the sidebar: apply now and save to the staff account.
  const setColourTheme = useCallback((next) => {
    const themeId = normalizeTheme(next);
    setColourThemeState(themeId);
    storeColourTheme(themeId);
    const token = localStorage.getItem('token')?.trim();
    if (!token) return;
    axios
      .put(`${import.meta.env.VITE_API_URL}/api/staff/me/theme`, { theme: themeId }, {
        headers: { Authorization: `Bearer ${token}` },
      })
      .catch((err) => console.warn('Could not save colour theme to the account', err?.message));
  }, []);

  // The theme saved on the account, from the login or session-check response.
  const adoptAccountColourTheme = useCallback((saved) => {
    const themeId = normalizeTheme(saved);
    setColourThemeState(themeId);
    storeColourTheme(themeId);
  }, []);

  // Ordered chart colours for the active theme and mode (Recharts takes colours as props).
  const chartColors = useMemo(() => {
    const { series } = findTheme(activeColourTheme);
    return { series: isDark ? series.dark : series.light };
  }, [activeColourTheme, isDark]);

  const value = useMemo(
    () => ({ preference, setPreference, isDark, colourTheme, setColourTheme, adoptAccountColourTheme, chartColors }),
    [preference, setPreference, isDark, colourTheme, setColourTheme, adoptAccountColourTheme, chartColors]
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => useContext(ThemeContext);

const FALLBACK_CHART_COLORS = { series: THEMES[0].series.light };

/** Chart colours for the active theme: `series[0]` is the main one, then up to five more. */
export const useChartColors = () => useContext(ThemeContext)?.chartColors ?? FALLBACK_CHART_COLORS;
