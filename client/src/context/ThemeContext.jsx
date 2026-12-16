import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Chart } from 'chart.js';
import axios from 'axios';
import { DEFAULT_THEME, THEMES, findTheme, normalizeTheme } from '../theme/themes';
import { DEFAULT_PHOTO_OPTIONS, PHOTO_THEME, buildPhotoTheme, preparePhoto, prefersDark } from '../theme/photoTheme';

const STORAGE_KEY = 'akshaya-theme';
// The colour theme is saved on the staff account; this copy lets index.html apply it before first paint.
const COLOUR_THEME_KEY = 'akshaya-colour-theme';
// The background photo ({ url, settings }) and its theme as CSS, also for index.html.
const PHOTO_KEY = 'akshaya-photo';
const PHOTO_CSS_KEY = 'akshaya-photo-css';
const PREFERENCES = ['light', 'dark', 'system'];

// Dashboards, login and customer pages (including registration) follow the theme;
// the other public pages stay light. Keep in sync with the inline script in index.html.
const THEMED_PATH = /^\/(dashboard|login|customer\/)/;

// The background photo is for staff pages only, not the sign-in page or customers.
const PHOTO_PATH = /^\/dashboard/;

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

const applyChartTheme = (isDark, { chart }) => {
  const mode = isDark ? 'dark' : 'light';
  chartPalette = isDark ? { ...chart.light, ...chart.dark } : chart.light;
  Chart.defaults.color = CHART_TEXT[mode];
  Chart.defaults.borderColor = CHART_GRID[mode];
  Object.values(Chart.instances).forEach((instance) => instance.update('none'));
};

// What is on screen now, so withLightTheme can put it back.
let activeTheme = THEMES[0];

// The photo theme is different for everyone, so its CSS goes in a <style> tag.
const applyPhotoCss = (css) => {
  let style = document.getElementById('photo-theme');
  if (!style) {
    style = document.createElement('style');
    style.id = 'photo-theme';
    document.head.appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
};

const applyColourTheme = (theme) => {
  const root = document.documentElement;
  if (theme.css) applyPhotoCss(theme.css);
  if (theme.id === DEFAULT_THEME) delete root.dataset.theme;
  else root.dataset.theme = theme.id;
};

/**
 * Runs `capture` with the default look (light, Ocean) applied, for snapshots of on-screen
 * content (PDF exports) that should look the same whichever theme the user has picked.
 */
export const withLightTheme = async (capture) => {
  const root = document.documentElement;
  const wasDark = root.classList.contains('dark');
  const theme = activeTheme;
  if (!wasDark && theme.id === DEFAULT_THEME) return capture();

  root.classList.remove('dark');
  applyColourTheme(THEMES[0]);
  applyChartTheme(false, THEMES[0]);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  try {
    return await capture();
  } finally {
    root.classList.toggle('dark', wasDark);
    applyColourTheme(theme);
    applyChartTheme(wasDark, theme);
  }
};

const readPhoto = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(PHOTO_KEY));
    return stored?.url && stored?.settings ? stored : null;
  } catch {
    return null;
  }
};

const storePhoto = (photo) => {
  try {
    if (photo) {
      localStorage.setItem(PHOTO_KEY, JSON.stringify(photo));
      localStorage.setItem(PHOTO_CSS_KEY, buildPhotoTheme(photo.settings).css);
    } else {
      localStorage.removeItem(PHOTO_KEY);
      localStorage.removeItem(PHOTO_CSS_KEY);
    }
  } catch {
    // Private browsing can block storage; the photo still shows until reload.
  }
};

// 'photo' only counts while there is a photo to show.
const pickTheme = (id, photo) => (id === PHOTO_THEME && photo ? PHOTO_THEME : normalizeTheme(id));

const readColourTheme = () => {
  try {
    return pickTheme(localStorage.getItem(COLOUR_THEME_KEY), readPhoto());
  } catch {
    return DEFAULT_THEME;
  }
};

const apiUrl = (path) => `${import.meta.env.VITE_API_URL}${path}`;
const authHeaders = () => {
  const token = localStorage.getItem('token')?.trim();
  return token ? { Authorization: `Bearer ${token}` } : null;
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
  const [photo, setPhotoState] = useState(readPhoto);
  // Set while a slider or colour change waits to be saved, so a session check can't undo it.
  const pendingSave = useRef(null);

  useEffect(() => {
    const query = systemQuery();
    const onSystemChange = (event) => setSystemDark(event.matches);
    const onStorage = (event) => {
      if (event.key === STORAGE_KEY) setPreferenceState(readPreference());
      if (event.key === COLOUR_THEME_KEY || event.key === PHOTO_KEY) {
        setPhotoState(readPhoto());
        setColourThemeState(readColourTheme());
      }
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
  const photoSettings = photo?.settings;
  const photoActive = colourTheme === PHOTO_THEME && !!photo && PHOTO_PATH.test(pathname);
  const theme = useMemo(() => {
    if (photoActive) return buildPhotoTheme(photoSettings);
    return findTheme(themedPage ? colourTheme : DEFAULT_THEME);
  }, [photoActive, photoSettings, themedPage, colourTheme]);

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    activeTheme = theme;
    applyColourTheme(theme);
    applyChartTheme(isDark, theme);
  }, [isDark, theme]);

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
    const themeId = pickTheme(next, readPhoto());
    setColourThemeState(themeId);
    storeColourTheme(themeId);
    const headers = authHeaders();
    if (!headers) return;
    axios
      .put(apiUrl('/api/staff/me/theme'), { theme: themeId }, { headers })
      .catch((err) => console.warn('Could not save colour theme to the account', err?.message));
  }, []);

  // The theme saved on the account, from the login or session-check response.
  const adoptAccountColourTheme = useCallback((account) => {
    if (pendingSave.current) return;
    const { ui_theme: saved, ui_photo: url, ui_photo_settings: settings } = account ?? {};
    const nextPhoto = url && settings ? { url, settings } : null;
    // Session checks run on every page: keep the same object when nothing changed
    setPhotoState((current) => (JSON.stringify(current) === JSON.stringify(nextPhoto) ? current : nextPhoto));
    storePhoto(nextPhoto);
    const themeId = pickTheme(saved, nextPhoto);
    setColourThemeState(themeId);
    storeColourTheme(themeId);
  }, []);

  // New background photo: match the colours, save it, and switch to it. Throws with a message to show.
  const uploadPhoto = useCallback(async (file) => {
    const { blob, info } = await preparePhoto(file);
    const form = new FormData();
    form.append('photo', blob, 'background.jpg');
    form.append('settings', JSON.stringify({ ...DEFAULT_PHOTO_OPTIONS, info }));
    const { data } = await axios.post(apiUrl('/api/staff/me/background'), form, { headers: authHeaders() ?? {} });
    clearTimeout(pendingSave.current);
    pendingSave.current = null;
    const next = { url: data.ui_photo, settings: data.ui_photo_settings };
    setPhotoState(next);
    storePhoto(next);
    setColourThemeState(PHOTO_THEME);
    storeColourTheme(PHOTO_THEME);
    setPreference(prefersDark(info) ? 'dark' : 'light');
  }, [setPreference]);

  // Colour, blur or card strength: shows at once, saved when the slider stops moving.
  const updatePhoto = useCallback((change) => {
    const current = readPhoto();
    if (!current) return;
    const next = { ...current, settings: { ...current.settings, ...change } };
    setPhotoState(next);
    storePhoto(next);
    clearTimeout(pendingSave.current);
    pendingSave.current = setTimeout(async () => {
      const mine = pendingSave.current;
      try {
        await axios.put(apiUrl('/api/staff/me/background'), next.settings, { headers: authHeaders() ?? {} });
      } catch (err) {
        console.warn('Could not save the background settings', err?.message);
      } finally {
        if (pendingSave.current === mine) pendingSave.current = null;
      }
    }, 600);
  }, []);

  const removePhoto = useCallback(async () => {
    await axios.delete(apiUrl('/api/staff/me/background'), { headers: authHeaders() ?? {} });
    clearTimeout(pendingSave.current);
    pendingSave.current = null;
    setPhotoState(null);
    storePhoto(null);
    const themeId = pickTheme(readColourTheme(), null);
    setColourThemeState(themeId);
    storeColourTheme(themeId);
  }, []);

  // Ordered chart colours for the active theme and mode (Recharts takes colours as props).
  const chartColors = useMemo(() => {
    const { series } = theme;
    return { series: isDark ? series.dark : series.light };
  }, [theme, isDark]);

  const value = useMemo(
    () => ({
      preference, setPreference, isDark, colourTheme, setColourTheme, adoptAccountColourTheme, chartColors,
      photo, photoActive, uploadPhoto, updatePhoto, removePhoto,
    }),
    [preference, setPreference, isDark, colourTheme, setColourTheme, adoptAccountColourTheme, chartColors,
      photo, photoActive, uploadPhoto, updatePhoto, removePhoto]
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => useContext(ThemeContext);

const FALLBACK_CHART_COLORS = { series: THEMES[0].series.light };

/** Chart colours for the active theme: `series[0]` is the main one, then up to five more. */
export const useChartColors = () => useContext(ThemeContext)?.chartColors ?? FALLBACK_CHART_COLORS;
