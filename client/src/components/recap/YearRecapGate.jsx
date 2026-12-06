// Opens last year's recap the first time a staff member (or supervisor) signs in
// after 31 December. Once closed it's marked seen; My Profile can replay it.
import React, { useEffect, useState } from 'react';
import YearRecap from './YearRecap';
import { recapWindowOpen } from './recapClock';
import { getMyRecap, getPendingRecap, markRecapSeen } from '../../services/yearRecapService';


export default function YearRecapGate() {
  const [shown, setShown] = useState(null); // { recap, message }

  useEffect(() => {
    // January and February only, so the rest of the year makes no extra request.
    if (!recapWindowOpen()) return undefined;
    let alive = true;
    getPendingRecap()
      .then(async ({ year }) => {
        if (!year || !alive) return;
        const data = await getMyRecap(year);
        if (alive) setShown(data);
      })
      .catch(() => { /* no recap is fine */ });
    return () => { alive = false; };
  }, []);

  if (!shown) return null;
  return (
    <YearRecap
      recap={shown.recap}
      message={shown.message}
      onClose={() => {
        markRecapSeen(shown.recap.year).catch(() => {});
        setShown(null);
      }}
    />
  );
}
