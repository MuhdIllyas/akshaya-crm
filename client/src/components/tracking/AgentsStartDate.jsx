// Agent Summary: the day the agents started. Applications entered before it are left to staff.
// The superadmin can change it; everyone else who sees the page only reads it.

import React, { useState } from 'react';
import axios from 'axios';
import { toast } from 'react-toastify';

const show = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export default function AgentsStartDate({ date, canChange, onSaved }) {
  const [value, setValue] = useState(null); // null: not being changed
  const [saving, setSaving] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await axios.put(`${import.meta.env.VITE_API_URL}/api/portal-agents/start-date`, { date: value }, {
        headers: { Authorization: `Bearer ${localStorage.getItem('token')?.trim()}` },
      });
      toast.success('Start date saved');
      setValue(null);
      onSaved();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  if (value === null) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-slate-500">
        {date ? `Agents follow applications entered from ${show(date)} on.` : 'No start date is set, so the agents are not following any application.'}
        {canChange && (
          <button type="button" onClick={() => setValue(date || '')} className="inline-flex min-h-[44px] items-center font-semibold text-navy-700 hover:underline">
            {date ? 'Change date' : 'Set date'}
          </button>
        )}
      </p>
    );
  }
  return (
    <form onSubmit={save} className="rounded-2xl border border-slate-200 bg-white p-3 md:p-4">
      <label htmlFor="as-start" className="mb-1 block text-sm font-medium text-slate-900">Follow applications entered from</label>
      <div className="flex flex-wrap gap-2">
        <input
          id="as-start" type="date" required autoFocus value={value} onChange={(e) => setValue(e.target.value)} aria-describedby="as-start-hint"
          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900 focus:border-navy-500 focus:outline-none focus:ring-2 focus:ring-navy-200 sm:w-48 sm:text-sm"
        />
        <button type="submit" disabled={saving || !value || value === date} className="min-h-[44px] rounded-xl bg-navy-700 px-4 text-sm font-medium text-white hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-50">
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={() => setValue(null)} className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50">Cancel</button>
      </div>
      <p id="as-start-hint" className={`mt-2 text-sm ${date && value && value < date ? 'text-amber-800' : 'text-slate-500'}`}>
        {date && value && value < date
          ? `Open applications entered from ${show(value)} will be followed too, so staff can get tasks and customers messages about them.`
          : 'Older applications get no checks, tasks or passport emails. Staff update them by hand. This applies to every centre.'}
      </p>
    </form>
  );
}
