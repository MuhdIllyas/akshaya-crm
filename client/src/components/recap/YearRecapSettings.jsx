// Settings → Year recap (admin, superadmin): the thank-you message every staff
// member sees on the recap's last slides, and a preview of any staff member's
// recap with this year's figures so far.
// An admin writes their centre's message; the superadmin writes the one used
// by centres that haven't written their own.
import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { toast } from 'react-toastify';
import { FiPlayCircle, FiSave } from 'react-icons/fi';
import YearRecap from './YearRecap';
import { isActiveStaff } from '../../utils/staffStatus';
import { getRecapMessage, previewRecap, saveRecapMessage } from '../../services/yearRecapService';

const SOURCE_NOTE = {
  centre: 'Your centre’s own message.',
  organization: 'Using the organization’s message. Write your own here to replace it for your centre.',
  'built-in': 'Using the built-in message. Write your own here to replace it.',
};

// In January and February the preview is last year's recap, the one staff are watching then.
const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const previewIsLastYear = () => Number(istToday().slice(5, 7)) <= 2;

export default function YearRecapSettings() {
  const lastYear = previewIsLastYear();
  const previewYear = Number(istToday().slice(0, 4)) - (lastYear ? 1 : 0);
  const isSuper = localStorage.getItem('role') === 'superadmin';
  const [text, setText] = useState('');
  const [signature, setSignature] = useState('');
  const [source, setSource] = useState(null);
  const [saving, setSaving] = useState(false);
  const [staff, setStaff] = useState([]);
  const [staffId, setStaffId] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [shown, setShown] = useState(null);

  useEffect(() => {
    getRecapMessage()
      .then((m) => { setText(m.text || ''); setSignature(m.signature || ''); setSource(m.source); })
      .catch(() => toast.error('Could not load the message'));
    axios
      .get(`${import.meta.env.VITE_API_URL}/api/staff/all`, {
        params: { role: 'staff,supervisor' },
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
      })
      .then((r) => {
        const list = (Array.isArray(r.data) ? r.data : r.data?.staff || [])
          .filter((s) => ['staff', 'supervisor'].includes(String(s.role).toLowerCase()) && isActiveStaff(s))
          .sort((a, b) => String(a.name).localeCompare(String(b.name)));
        setStaff(list);
        if (list[0]) setStaffId(String(list[0].id));
      })
      .catch(() => setStaff([]));
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const m = await saveRecapMessage({ text, signature });
      setText(m.text || ''); setSignature(m.signature || ''); setSource(m.source);
      toast.success('Message saved');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not save the message');
    } finally {
      setSaving(false);
    }
  };

  const preview = async () => {
    if (!staffId) return;
    setPreviewing(true);
    try {
      const data = await previewRecap(staffId);
      // Show what is typed now, even before saving — unless (superadmin) that person's
      // centre has its own message, which is what they will really see.
      const ownCentreMessage = isSuper && data.message?.source === 'centre';
      setShown(ownCentreMessage ? data : { ...data, message: { text: text.trim() || data.message?.text, signature: signature.trim() } });
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not build the preview');
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-slate-900">Year recap</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          The first time each staff member signs in after 31 December, they see a short slideshow of their year: services,
          customers, payments, attendance, badges and reviews. Only their own figures, never compared with anyone else.
          Supervisors also see the centre’s totals. It ends with your thank-you note, with their name added for you.
        </p>
      </div>

      <section className="rounded-2xl border border-slate-200 p-5">
        <h3 className="font-semibold text-slate-900">Thank-you message {isSuper ? '(all centres)' : 'for your staff'}</h3>
        {source && <p className="mt-1 text-sm text-slate-500">{isSuper && source !== 'built-in' ? 'Used by every centre that hasn’t written its own.' : SOURCE_NOTE[source]}</p>}
        <label className="mt-4 block text-sm font-medium text-slate-700" htmlFor="recap-msg">Message</label>
        <p className="text-xs text-slate-500">Shown under “Thank you, {'{name}'}.” Write it once for everyone.</p>
        <textarea
          id="recap-msg"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={1200}
          rows={6}
          className="mt-2 w-full rounded-xl border border-slate-300 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-navy-800"
        />
        <div className="text-right text-xs text-slate-500">{text.length} / 1200</div>
        <label className="mt-2 block text-sm font-medium text-slate-700" htmlFor="recap-sign">Signed as</label>
        <input
          id="recap-sign"
          value={signature}
          onChange={(e) => setSignature(e.target.value)}
          maxLength={80}
          placeholder="e.g. Your Centre Admin"
          className="mt-2 w-full max-w-md rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-navy-800"
        />
        <p className="mt-2 text-xs text-slate-500">Leave the message empty and save to go back to the {isSuper ? 'built-in' : 'default'} one.</p>
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-navy-700 px-5 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
        >
          <FiSave aria-hidden="true" /> {saving ? 'Saving…' : 'Save message'}
        </button>
      </section>

      <section className="rounded-2xl border border-slate-200 p-5">
        <h3 className="font-semibold text-slate-900">Preview</h3>
        <p className="mt-1 text-sm text-slate-500">
          {lastYear
            ? `See the ${previewYear} recap a staff member is shown now, with the same figures they see.`
            : 'See a staff member’s recap with this year’s figures so far. The real one, in January, uses the whole year.'}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label className="sr-only" htmlFor="recap-staff">Staff member</label>
          <select
            id="recap-staff"
            value={staffId}
            onChange={(e) => setStaffId(e.target.value)}
            className="min-h-[44px] min-w-[220px] rounded-xl border border-slate-300 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-navy-800"
          >
            {staff.length === 0 && <option value="">No staff found</option>}
            {staff.map((s) => (
              <option key={s.id} value={s.id}>{s.name}{String(s.role).toLowerCase() === 'supervisor' ? ' (supervisor)' : ''}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={preview}
            disabled={!staffId || previewing}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 px-5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
          >
            <FiPlayCircle aria-hidden="true" /> {previewing ? 'Building…' : 'Play preview'}
          </button>
        </div>
      </section>

      {shown && <YearRecap recap={shown.recap} message={shown.message} preview onClose={() => setShown(null)} />}
    </div>
  );
}
