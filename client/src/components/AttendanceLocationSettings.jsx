import React, { useEffect, useState } from "react";
import axios from "axios";
import { toast } from "react-toastify";
import { FiMapPin, FiSave, FiRefreshCw, FiExternalLink } from "react-icons/fi";
import { getAttendanceLocation, saveAttendanceLocation } from "/src/services/salaryService";
import { getBestPosition } from "/src/utils/attendanceLocation";
import StaffPhones from "/src/components/StaffPhones";

/* Settings → GPS attendance: staff can only punch in or out from inside the centre.
   The spot is the centre's latitude/longitude from Centre Management; here it can be
   re-taken from a phone standing inside the centre. Then a radius, then the switch.
   A superadmin picks the centre first. */

// 4 decimal places of a degree is about 11 m: too coarse for a 10 m circle.
const decimals = (v) => (String(v).split(".")[1] || "").length;

const fieldCls = "min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base focus:border-navy-500 focus:outline-none focus:ring-2 focus:ring-navy-500/30";

const AttendanceLocationSettings = () => {
  const isSuperadmin = localStorage.getItem("role") === "superadmin";
  const [centres, setCentres] = useState([]);
  const [centreId, setCentreId] = useState("");
  const [saved, setSaved] = useState(null);
  const [form, setForm] = useState({ required: false, one_phone: false, radius_m: 10, lat: null, lng: null });
  const [captured, setCaptured] = useState(null); // accuracy of the spot just taken
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isSuperadmin) return;
    axios
      .get(`${import.meta.env.VITE_API_URL}/api/centres`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } })
      .then((r) => {
        setCentres(r.data || []);
        if (r.data?.length) setCentreId(String(r.data[0].id));
      })
      .catch(() => toast.error("Failed to load centres"));
  }, [isSuperadmin]);

  useEffect(() => {
    if (isSuperadmin && !centreId) return;
    setSaved(null);
    setCaptured(null);
    setError("");
    getAttendanceLocation(isSuperadmin ? centreId : undefined)
      .then((d) => {
        setSaved(d);
        setForm({ required: d.required, one_phone: !!d.one_phone, radius_m: d.radius_m, lat: d.lat, lng: d.lng });
      })
      .catch(() => toast.error("Failed to load the attendance location"));
  }, [isSuperadmin, centreId]);

  const useMyLocation = async () => {
    setLocating(true);
    setError("");
    try {
      const pos = await getBestPosition({ maxWaitMs: 25000, goodEnoughM: 5 });
      if (pos.accuracy > 20) {
        setError(`That reading is only accurate to ±${Math.round(pos.accuracy)} m, which is too vague to use as the centre's spot. Use a phone, stand near a door or window, and try again.`);
        return;
      }
      setForm((f) => ({ ...f, lat: pos.lat, lng: pos.lng }));
      setCaptured(pos.accuracy);
    } catch (err) {
      setError(err.message);
    } finally {
      setLocating(false);
    }
  };

  const hasSpot = form.lat !== null && form.lat !== undefined;
  const radius = Number(form.radius_m);
  const changed = !!saved && (
    form.required !== saved.required || form.one_phone !== !!saved.one_phone || radius !== saved.radius_m || form.lat !== saved.lat || form.lng !== saved.lng
  );

  const save = async () => {
    if (!Number.isFinite(radius) || radius < 5 || radius > 200) {
      setError("Radius must be between 5 and 200 metres.");
      return;
    }
    if (form.required && !hasSpot) {
      setError("Save the centre's location first.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      // The spot is only sent when it was re-taken here; otherwise the saved one stays.
      const moved = form.lat !== saved.lat || form.lng !== saved.lng;
      const d = await saveAttendanceLocation({
        centre_id: isSuperadmin ? centreId : undefined,
        required: form.required, one_phone: form.one_phone, radius_m: radius,
        ...(moved ? { lat: form.lat, lng: form.lng } : {}),
      });
      setCaptured(null);
      const phoneRuleChanged = !!d.one_phone !== !!saved.one_phone;
      setSaved(d);
      setForm({ required: d.required, one_phone: !!d.one_phone, radius_m: d.radius_m, lat: d.lat, lng: d.lng });
      toast.success(d.required ? `GPS attendance is on: within ${d.radius_m} m of the centre` : "GPS attendance is off");
      if (phoneRuleChanged) toast.success(d.one_phone ? "One phone per person is on" : "One phone per person is off");
    } catch (err) {
      setError(err.response?.data?.error || "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl">
      <h2 className="mb-2 text-2xl font-bold text-slate-900">GPS attendance</h2>
      <p className="mb-6 text-sm text-slate-600">
        When this is on, staff can only punch in or out from a phone that is inside the centre. A desktop computer
        cannot give a precise location, so attendance moves to the phone. You can still correct any record from
        Salary Calculations.
      </p>

      {isSuperadmin && (
        <div className="mb-4">
          <label htmlFor="al-centre" className="mb-1.5 block text-sm font-semibold text-slate-900">Centre</label>
          <select id="al-centre" value={centreId} onChange={(e) => setCentreId(e.target.value)} className={`${fieldCls} w-full sm:w-80`}>
            {centres.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
      )}

      {!saved ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <FiMapPin className="h-4 w-4 text-navy-600" aria-hidden="true" /> 1. The centre's spot
            </h3>
            <p className="mt-1 text-sm text-slate-600">
              This is the latitude and longitude saved for the centre in Centre Management. To set it more exactly,
              open this page on a phone, stand in the middle of the centre, and tap the button.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={useMyLocation}
                disabled={locating}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-navy-300 bg-white px-4 text-sm font-semibold text-navy-700 hover:bg-navy-50 disabled:opacity-50"
              >
                {locating ? <FiRefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" /> : <FiMapPin className="h-4 w-4" aria-hidden="true" />}
                {locating ? "Finding your location…" : hasSpot ? "Replace with where I am now" : "Use where I am now"}
              </button>
              {hasSpot && (
                <a
                  href={`https://www.google.com/maps?q=${form.lat},${form.lng}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-navy-700 underline underline-offset-2"
                >
                  Check it on the map <FiExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
            </div>
            <p className="mt-3 text-sm text-slate-500">
              {hasSpot
                ? `${Number(form.lat).toFixed(6)}, ${Number(form.lng).toFixed(6)}${captured !== null ? ` · taken just now, accurate to ±${Math.round(captured)} m · not saved yet` : ""}`
                : "No latitude and longitude saved for this centre yet."}
            </p>
            {hasSpot && captured === null && Math.min(decimals(form.lat), decimals(form.lng)) < 5 && (
              <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                The saved location has only {Math.min(decimals(form.lat), decimals(form.lng))} decimal places, which is
                exact to about {Math.min(decimals(form.lat), decimals(form.lng)) >= 4 ? "11 m" : "100 m or more"}. For a
                small radius, re-take it here from a phone.
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <label htmlFor="al-radius" className="text-sm font-semibold text-slate-900">2. How close staff must be</label>
            <div className="mt-3 flex items-center gap-2">
              <input
                id="al-radius"
                type="number"
                inputMode="numeric"
                min={5}
                max={200}
                value={form.radius_m}
                onChange={(e) => { setForm((f) => ({ ...f, radius_m: e.target.value })); setError(""); }}
                className={`${fieldCls} w-28`}
              />
              <span className="text-sm text-slate-600">metres from the spot</span>
            </div>
            <p className="mt-3 text-sm text-slate-500">
              Indoors, phone GPS is often 5–20 m off. With 10 m, someone who really is inside will sometimes be
              turned away and has to step to a door or window. If that happens often, try 20–30 m.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                checked={form.required}
                onChange={(e) => { setForm((f) => ({ ...f, required: e.target.checked })); setError(""); }}
                className="h-5 w-5 rounded border-slate-300 text-navy-700 focus:ring-navy-500"
              />
              <span className="text-sm font-semibold text-slate-900">3. Only allow attendance from inside the centre</span>
            </label>
            <p className="mt-1 text-sm text-slate-500">
              {saved.required
                ? `On now: staff must be within ${saved.radius_m} m.`
                : "Off now: staff can punch from any device, anywhere."}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                checked={form.one_phone}
                onChange={(e) => { setForm((f) => ({ ...f, one_phone: e.target.checked })); setError(""); }}
                className="h-5 w-5 rounded border-slate-300 text-navy-700 focus:ring-navy-500"
              />
              <span className="text-sm font-semibold text-slate-900">4. One phone per person</span>
            </label>
            <p className="mt-1 text-sm text-slate-500">
              {saved.one_phone
                ? "On now: each person punches in and out from their registered phone only."
                : "Off now: a person can punch from any phone they sign in on."}
            </p>
            <p className="mt-2 text-sm text-slate-500">
              The first punch after this is turned on registers that phone to the person. Nobody else can punch from
              it, and they cannot punch from another phone until a supervisor or admin approves the change. It works
              with or without the GPS rule. Entries, messages and payslips stay open on any device.
            </p>
          </div>

          {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

          <button
            type="button"
            onClick={save}
            disabled={saving || !changed}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-navy-700 px-5 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
          >
            <FiSave className="h-4 w-4" aria-hidden="true" /> {saving ? "Saving…" : "Save"}
          </button>

          <div className="pt-4">
            <h3 className="mb-1 text-lg font-bold text-slate-900">Attendance phones</h3>
            <p className="mb-3 text-sm text-slate-600">Who has which phone registered, and requests to change phones.</p>
            <StaffPhones key={`${centreId}-${saved.one_phone}`} centreId={isSuperadmin ? centreId : undefined} />
          </div>
        </div>
      )}
    </div>
  );
};

export default AttendanceLocationSettings;
