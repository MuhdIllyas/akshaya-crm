// Year archive: which year the year-based pages (Track Service first) are showing.
// One choice for the whole tab, kept in sessionStorage, so it starts on the current year
// at every login and on 1 January everyone lands on the new year.
// The current year also shows unfinished work from earlier years (the server adds it);
// a past year shows only its own records; "all" shows every year.
import { useEffect, useSyncExternalStore } from 'react';
import { getTrackingYears } from '../services/serviceService';

const KEY = 'akshaya-archive-year';
const EVENT = 'akshaya-archive-year';

const istYear = () => Number(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 4));
/** This year in India, for pages that always show the current year (e.g. tokens). */
export const currentYearIST = istYear;

let yearsCache = null; // { current, years }
let yearsPromise = null;
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());

const readYear = () => {
  const current = yearsCache?.current || istYear();
  let stored = null;
  try { stored = sessionStorage.getItem(KEY); } catch { /* private mode */ }
  if (stored === 'all') return 'all';
  const y = Number.parseInt(stored, 10);
  return Number.isInteger(y) && y >= 2000 && y <= current ? y : current;
};

export const setArchiveYear = (value) => {
  try { sessionStorage.setItem(KEY, String(value)); } catch { /* private mode */ }
  window.dispatchEvent(new Event(EVENT));
};

const subscribe = (fn) => {
  listeners.add(fn);
  window.addEventListener(EVENT, fn);
  return () => { listeners.delete(fn); window.removeEventListener(EVENT, fn); };
};

const loadYears = () => {
  if (yearsCache || yearsPromise) return;
  yearsPromise = getTrackingYears()
    .then((data) => {
      const current = Number(data?.current) || istYear();
      const years = Array.isArray(data?.years) && data.years.length ? data.years.map(Number) : [current];
      yearsCache = { current, years };
    })
    .catch(() => { yearsCache = { current: istYear(), years: [istYear()] }; })
    .finally(() => { yearsPromise = null; emit(); });
};

const FALLBACK_YEARS = [istYear()];
let snapshot = null;
const getSnapshot = () => {
  const year = readYear();
  const current = yearsCache?.current || istYear();
  const years = yearsCache?.years || FALLBACK_YEARS; // same array every call, or React loops
  if (!snapshot || snapshot.year !== year || snapshot.current !== current || snapshot.years !== years) {
    snapshot = {
      year,                                  // a number, or 'all'
      current,
      years,
      isCurrentYear: year === current,
      isPastYear: year !== 'all' && year < current,
      apiYear: String(year),                 // what to send as ?year=
    };
  }
  return snapshot;
};

export default function useArchiveYear() {
  useEffect(loadYears, []);
  const state = useSyncExternalStore(subscribe, getSnapshot);
  return { ...state, setYear: setArchiveYear };
}
