// Today's date in India for the recap, as YYYY-MM-DD.
// Testing only: localStorage 'akshaya-recap-test-date' = '2027-01-01' makes the recap
// pop-up and Settings act as if it were that day. The server only agrees when its own
// RECAP_TEST_DATE is set (staging), so on a real server the key does nothing.
const TEST_KEY = 'akshaya-recap-test-date';

export const recapToday = () => {
  try {
    const t = localStorage.getItem(TEST_KEY);
    if (/^\d{4}-\d{2}-\d{2}$/.test(t || '')) return t;
  } catch { /* private mode */ }
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
};

/** January and February: last year's recap pops up and is what the preview shows. */
export const recapWindowOpen = () => Number(recapToday().slice(5, 7)) <= 2;
export const recapYear = () => Number(recapToday().slice(0, 4));
