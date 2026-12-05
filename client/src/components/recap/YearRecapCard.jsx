// My Profile → Year recap: replay any finished year's recap.
import React, { useEffect, useState } from 'react';
import { FiPlayCircle, FiStar } from 'react-icons/fi';
import { toast } from 'react-toastify';
import YearRecap from './YearRecap';
import { getMyRecap, getRecapYears } from '../../services/yearRecapService';

export default function YearRecapCard() {
  const [years, setYears] = useState(null);
  const [loadingYear, setLoadingYear] = useState(null);
  const [shown, setShown] = useState(null);

  useEffect(() => {
    getRecapYears().then((d) => setYears(d.years || [])).catch(() => setYears([]));
  }, []);

  const open = async (year) => {
    setLoadingYear(year);
    try {
      setShown(await getMyRecap(year));
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not open the recap');
    } finally {
      setLoadingYear(null);
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-md">
      <div className="flex items-center justify-between border-b border-gray-100 px-6 py-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-800"><FiStar /> Year recap</h2>
      </div>
      <div className="p-6">
        {years === null ? (
          <p className="text-sm text-gray-500">Loading…</p>
        ) : years.length === 0 ? (
          <p className="text-sm text-gray-600">
            Your first recap arrives in January, after the year ends: your services, customers, badges and a note from the centre.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {years.map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => open(y)}
                disabled={loadingYear !== null}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-gray-200 px-4 text-sm font-semibold text-slate-800 hover:bg-gray-50 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-500"
              >
                <FiPlayCircle aria-hidden="true" /> {loadingYear === y ? 'Opening…' : `Watch ${y}`}
              </button>
            ))}
          </div>
        )}
      </div>
      {shown && <YearRecap recap={shown.recap} message={shown.message} onClose={() => setShown(null)} />}
    </div>
  );
}
