import React, { useEffect, useState } from "react";
import { toast } from "react-toastify";
import { FiSave } from "react-icons/fi";

/* Admin Settings → Game room. The only place in the app where the hidden Ludo
   game is named: the centre's switch (off / set hours / always) and a count of
   how much it was played in the last 30 days. */

const API = import.meta.env.VITE_API_URL;
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}`, "Content-Type": "application/json" });
const MODES = [
  { id: "off", label: "Off", help: "Nobody at this centre can open the game room." },
  { id: "hours", label: "Set hours only", help: "Open between two times each day, for example the lunch break." },
  { id: "always", label: "Always", help: "Open whenever staff are signed in." },
];
const hourLabel = (h) => new Date(2000, 0, 1, h).toLocaleTimeString("en-IN", { hour: "numeric" });

const LudoSettings = () => {
  const [saved, setSaved] = useState(null);
  const [form, setForm] = useState({ mode: "always", from: "13:00", to: "14:00" });
  const [summary, setSummary] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch(`${API}/api/games/ludo/settings`, { headers: headers() })
      .then((r) => (r.ok ? r.json() : Promise.reject(r)))
      .then((d) => { setSaved(d); setForm({ mode: d.mode, from: d.from, to: d.to }); })
      .catch(() => toast.error("Failed to load the game room setting"));
    fetch(`${API}/api/games/ludo/summary`, { headers: headers() })
      .then((r) => (r.ok ? r.json() : null))
      .then(setSummary)
      .catch(() => {});
  }, []);

  const changed = saved && (form.mode !== saved.mode || form.from !== saved.from || form.to !== saved.to);

  const save = async () => {
    if (form.mode === "hours" && form.from === form.to) { setError("The two times must be different."); return; }
    setSaving(true);
    try {
      const r = await fetch(`${API}/api/games/ludo/settings`, { method: "PUT", headers: headers(), body: JSON.stringify(form) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Failed to save");
      setSaved(d);
      toast.success("Game room setting saved");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const busiest = Math.max(1, ...(summary?.by_hour || []).map((h) => h.games));

  return (
    <div className="max-w-2xl">
      <h2 className="mb-2 text-2xl font-bold text-slate-900">Game room</h2>
      <p className="mb-6 text-sm text-slate-600">
        A hidden Ludo game for staff. It is not in any menu: staff open it by clicking an empty part of a page and typing{" "}
        <strong className="font-semibold">ludo</strong> (on a phone, by holding the logo for 3 seconds). Customers never see it.
      </p>

      <fieldset className="rounded-2xl border border-slate-200 bg-white p-5">
        <legend className="px-1 text-sm font-semibold text-slate-900">When can staff at this centre play?</legend>
        <div className="mt-1 space-y-1">
          {MODES.map((m) => (
            <label key={m.id} className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl px-2 py-2 hover:bg-slate-50">
              <input type="radio" name="ludo-mode" className="mt-1 h-4 w-4" checked={form.mode === m.id} onChange={() => { setForm((f) => ({ ...f, mode: m.id })); setError(""); }} />
              <span>
                <span className="block text-sm font-semibold text-slate-900">{m.label}</span>
                <span className="block text-sm text-slate-600">{m.help}</span>
              </span>
            </label>
          ))}
        </div>

        {form.mode === "hours" && (
          <div className="mt-3 flex flex-wrap items-end gap-3 pl-9">
            {[["from", "From"], ["to", "To"]].map(([key, label]) => (
              <label key={key} className="text-sm font-medium text-slate-900">
                {label}
                <input
                  type="time"
                  value={form[key]}
                  onChange={(e) => { setForm((f) => ({ ...f, [key]: e.target.value })); setError(""); }}
                  aria-invalid={!!error}
                  className="mt-1 block min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base focus:border-navy-500 focus:outline-none focus:ring-2 focus:ring-navy-500/30"
                />
              </label>
            ))}
          </div>
        )}
        {error && <p role="alert" className="mt-2 pl-9 text-sm text-red-700">{error}</p>}

        <button
          type="button"
          onClick={save}
          disabled={saving || !changed}
          className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-navy-700 px-4 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
        >
          <FiSave className="h-4 w-4" aria-hidden="true" /> {saving ? "Saving…" : "Save"}
        </button>
        <p className="mt-3 text-sm text-slate-600">A game in progress when the hours end is paused and closed after 5 minutes, without a result.</p>
      </fieldset>

      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
        <h3 className="text-base font-semibold text-slate-900">Last 30 days at this centre</h3>
        {!summary ? (
          <p className="mt-2 text-sm text-slate-600">Loading…</p>
        ) : summary.games === 0 ? (
          <p className="mt-2 text-sm text-slate-600">No games were finished. Practice games against the computer are not counted.</p>
        ) : (
          <>
            <p className="mt-2 text-sm text-slate-700">
              <strong className="font-semibold">{summary.games}</strong> {summary.games === 1 ? "game" : "games"} finished by{" "}
              <strong className="font-semibold">{summary.players}</strong> {summary.players === 1 ? "person" : "people"}.
            </p>
            <h4 className="mt-4 text-sm font-semibold text-slate-900">By hour of the day</h4>
            <ul className="mt-2 space-y-1.5">
              {summary.by_hour.map((h) => (
                <li key={h.hour} className="flex items-center gap-3 text-sm">
                  <span className="w-16 shrink-0 text-slate-600">{hourLabel(h.hour)}</span>
                  <span className="h-3 rounded bg-navy-600" style={{ width: `${Math.max(4, (h.games / busiest) * 60)}%` }} aria-hidden="true" />
                  <span className="font-semibold text-slate-900">{h.games}</span>
                </li>
              ))}
            </ul>
            <h4 className="mt-4 text-sm font-semibold text-slate-900">By person</h4>
            <ul className="mt-1 divide-y divide-slate-200 text-sm">
              {summary.by_staff.map((s) => (
                <li key={s.name} className="flex justify-between gap-3 py-2">
                  <span>{s.name}</span>
                  <span className="text-slate-600">{s.played} {s.played === 1 ? "game" : "games"} · last {new Date(s.last_played).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
};

export default LudoSettings;
