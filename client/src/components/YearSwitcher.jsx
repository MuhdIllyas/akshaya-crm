// Year archive switcher for year-based pages. See hooks/useArchiveYear.js.
import React from 'react';
import { FiArchive } from 'react-icons/fi';
import useArchiveYear from '../hooks/useArchiveYear';

export default function YearSwitcher({ className = '' }) {
  const { year, years, isPastYear, setYear } = useArchiveYear();
  // The chosen year is always listed, even before the list loads
  const options = year !== 'all' && !years.includes(year) ? [...years, year].sort((a, b) => b - a) : years;
  return (
    <label className={`relative inline-flex items-center ${className}`}>
      <span className="sr-only">Year</span>
      {isPastYear && <FiArchive aria-hidden="true" className="pointer-events-none absolute left-3 h-4 w-4 text-amber-700" />}
      <select
        value={String(year)}
        onChange={(e) => setYear(e.target.value === 'all' ? 'all' : Number(e.target.value))}
        title={isPastYear ? `Showing the ${year} archive` : 'Year'}
        className={`min-h-[40px] cursor-pointer rounded-lg border py-2 pr-3 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-navy-800 ${
          isPastYear ? 'border-amber-300 bg-amber-50 pl-9 text-amber-900' : 'border-gray-300 bg-white pl-3 text-slate-800'
        }`}
      >
        {options.map((y) => (
          <option key={y} value={y}>{y === years[0] ? `${y} (this year)` : `${y} archive`}</option>
        ))}
        <option value="all">All years</option>
      </select>
    </label>
  );
}

/** Thin notice under a page's filters while it shows a past year.
 *  carryOver: the page carries unfinished work into the current year (Track Service, Service Logs). */
export function ArchiveBanner({ carryOver = false }) {
  const { year, current, isPastYear, setYear } = useArchiveYear();
  if (!isPastYear) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
      <FiArchive aria-hidden="true" className="h-4 w-4 shrink-0" />
      <span>You're looking at the <b>{year}</b> archive.{carryOver && <> Unfinished work from {year} also shows in {current}.</>}</span>
      <button type="button" onClick={() => setYear(current)} className="ml-auto min-h-[36px] rounded-lg px-3 font-semibold text-amber-900 underline-offset-2 hover:underline">
        Back to {current}
      </button>
    </div>
  );
}
