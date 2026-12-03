import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "react-toastify";
import { FiArrowLeft, FiCheckCircle, FiChevronDown, FiClock, FiLoader, FiRefreshCw } from "react-icons/fi";
import api from "@/services/serviceService";

// Expiry date review: entries whose saved expiry date doesn't fit their service's expiry rule.
// Nothing is changed until the admin picks rows and presses "Fix".

const ISSUES = {
  wrong: {
    label: "Wrong date",
    hint: "The service has an automatic rule and the saved date doesn't match it.",
    tone: "bg-rose-50 text-rose-700 border-rose-200",
  },
  default: {
    label: "Left at the old 90-day default",
    hint: "Staff enter these dates, but the date is exactly 90 days after the application, the form's old default. Type the real date to fix one.",
    tone: "bg-amber-50 text-amber-700 border-amber-200",
  },
  not_needed: {
    label: "Has a date, but the service has no expiry",
    hint: "These still show as reminders. Fixing removes the date (the entry itself stays).",
    tone: "bg-slate-100 text-slate-700 border-slate-200",
  },
};

const fmt = (ymd) =>
  ymd
    ? new Date(`${ymd}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    : "—";

const PAGE = 50;

export default function ExpiryReview() {
  const backTo = localStorage.getItem("role") === "superadmin"
    ? "/dashboard/superadmin/servicemanagement"
    : "/dashboard/admin/services";
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [issue, setIssue] = useState("wrong");
  const [selected, setSelected] = useState(() => new Set());
  const [typed, setTyped] = useState({}); // id -> date typed for "default" rows
  const [open, setOpen] = useState({}); // service name -> expanded
  const [shown, setShown] = useState({}); // service name -> rows shown
  const [saving, setSaving] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setItems(null);
    setError(null);
    api
      .get("/expiry-review")
      .then((r) => alive && setItems(r.data.items || []))
      .catch((e) => alive && setError(e.response?.data?.error || "Could not check expiry dates"));
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  const counts = useMemo(() => {
    const c = { wrong: 0, default: 0, not_needed: 0 };
    (items || []).forEach((i) => (c[i.issue] += 1));
    return c;
  }, [items]);

  const groups = useMemo(() => {
    const map = new Map();
    (items || [])
      .filter((i) => i.issue === issue)
      .forEach((i) => {
        const key = i.service_name;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(i);
      });
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [items, issue]);

  // the date a row would be saved with ("" = nothing to save yet)
  const newDateFor = (i) => {
    if (i.issue === "wrong") return i.suggested;
    if (i.issue === "not_needed") return null;
    return typed[i.id] || "";
  };
  const canFix = (i) => newDateFor(i) !== "";

  const toggle = (ids, on) =>
    setSelected((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });

  const selectedRows = (items || []).filter((i) => i.issue === issue && selected.has(i.id) && canFix(i));

  const applyFixes = async () => {
    if (!selectedRows.length) return;
    const ok = window.confirm(`Change the expiry date on ${selectedRows.length} entr${selectedRows.length === 1 ? "y" : "ies"}?`);
    if (!ok) return;
    setSaving(true);
    try {
      const { data } = await api.post("/expiry-review/apply", {
        changes: selectedRows.map((i) => ({ id: i.id, expiryDate: newDateFor(i) })),
      });
      toast.success(`Updated ${data.updated} entr${data.updated === 1 ? "y" : "ies"}`);
      setSelected(new Set());
      setTyped({});
      setReloadKey((k) => k + 1);
    } catch (e) {
      toast.error(e.response?.data?.error || "Could not save the corrected dates");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link to={backTo} className="mb-2 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-navy-700">
            <FiArrowLeft className="h-4 w-4" /> Service Management
          </Link>
          <h1 className="text-xl font-semibold text-slate-900">Check expiry dates</h1>
          <p className="mt-0.5 max-w-2xl text-sm text-slate-500">
            Entries whose expiry date doesn't fit the service's expiry rule. Set the rules on each service first,
            then fix the dates here. Nothing changes until you press Fix.
          </p>
        </div>
        <button
          onClick={() => setReloadKey((k) => k + 1)}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <FiRefreshCw className="h-4 w-4" /> Check again
        </button>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist">
        {Object.entries(ISSUES).map(([key, meta]) => (
          <button
            key={key}
            role="tab"
            aria-selected={issue === key}
            onClick={() => setIssue(key)}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium ${
              issue === key ? meta.tone : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {meta.label} <span className="tabular-nums">({items ? counts[key] : "…"})</span>
          </button>
        ))}
      </div>
      <p className="text-sm text-slate-500">{ISSUES[issue].hint}</p>

      {error && <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{error}</div>}

      {!items && !error && (
        <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
          <FiLoader className="h-4 w-4 animate-spin" /> Checking entries…
        </div>
      )}

      {items && groups.length === 0 && (
        <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-sm text-emerald-700">
          <FiCheckCircle className="h-4 w-4" /> Nothing to fix here.
        </div>
      )}

      {groups.map(([service, rows]) => {
        const isOpen = open[service] ?? groups.length <= 3;
        const limit = shown[service] || PAGE;
        const fixable = rows.filter(canFix);
        const allOn = fixable.length > 0 && fixable.every((r) => selected.has(r.id));
        return (
          <section key={service} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <button
                onClick={() => setOpen((o) => ({ ...o, [service]: !isOpen }))}
                aria-expanded={isOpen}
                className="flex min-w-0 items-center gap-2 text-left"
              >
                <FiChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                <span className="font-semibold text-slate-900">{service}</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs tabular-nums text-slate-600">{rows.length}</span>
              </button>
              {fixable.length > 0 && (
                <label className="flex items-center gap-2 text-sm text-slate-600">
                  <input
                    type="checkbox"
                    checked={allOn}
                    onChange={(e) => toggle(fixable.map((r) => r.id), e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-navy-700"
                  />
                  Select all {fixable.length}
                </label>
              )}
            </div>

            {isOpen && (
              <div className="overflow-x-auto border-t border-slate-100">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs font-medium text-slate-500">
                    <tr>
                      <th className="w-10 px-4 py-2" />
                      <th className="px-2 py-2">Customer</th>
                      <th className="px-2 py-2">Sub-category</th>
                      <th className="px-2 py-2">Staff</th>
                      <th className="px-2 py-2">Applied</th>
                      <th className="px-2 py-2">Saved expiry</th>
                      <th className="px-2 py-2">New expiry</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.slice(0, limit).map((r) => (
                      <tr key={r.id} className={selected.has(r.id) ? "bg-navy-500/5" : ""}>
                        <td className="px-4 py-2">
                          <input
                            type="checkbox"
                            aria-label={`Select entry ${r.id}`}
                            disabled={!canFix(r)}
                            checked={selected.has(r.id) && canFix(r)}
                            onChange={(e) => toggle([r.id], e.target.checked)}
                            className="h-4 w-4 rounded border-slate-300 text-navy-700 disabled:opacity-40"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <div className="font-medium text-slate-800">{r.customer_name || "—"}</div>
                          <div className="text-xs text-slate-500">#{r.id}{r.phone ? ` · ${r.phone}` : ""}</div>
                        </td>
                        <td className="px-2 py-2 text-slate-600">{r.subcategory_name || "—"}</td>
                        <td className="px-2 py-2 text-slate-600">{r.staff_name || "—"}</td>
                        <td className="px-2 py-2 tabular-nums text-slate-600">{fmt(r.applied_on)}</td>
                        <td className="px-2 py-2 tabular-nums text-rose-700">{fmt(r.expiry_date)}</td>
                        <td className="px-2 py-2">
                          {r.issue === "wrong" && (
                            <div>
                              <div className="tabular-nums font-medium text-emerald-700">{fmt(r.suggested)}</div>
                              <div className="flex items-center gap-1 text-xs text-slate-500">
                                <FiClock className="h-3 w-3" /> {r.rule_text}
                              </div>
                            </div>
                          )}
                          {r.issue === "not_needed" && <span className="text-slate-500">Remove the date</span>}
                          {r.issue === "default" && (
                            <input
                              type="date"
                              aria-label={`Real expiry date for entry ${r.id}`}
                              value={typed[r.id] || ""}
                              onChange={(e) => {
                                const v = e.target.value;
                                setTyped((t) => ({ ...t, [r.id]: v }));
                                toggle([r.id], !!v);
                              }}
                              className="rounded-lg border border-slate-300 px-2 py-1 text-sm"
                            />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length > limit && (
                  <button
                    onClick={() => setShown((s) => ({ ...s, [service]: limit + PAGE * 4 }))}
                    className="w-full border-t border-slate-100 py-2 text-sm font-medium text-navy-700 hover:bg-slate-50"
                  >
                    Show more ({rows.length - limit} left)
                  </button>
                )}
              </div>
            )}
          </section>
        );
      })}

      {selectedRows.length > 0 && (
        <div className="sticky bottom-4 flex items-center justify-between gap-3 rounded-2xl border border-navy-500/20 bg-white p-3 shadow-lg">
          <span className="text-sm text-slate-700">
            <span className="font-semibold tabular-nums">{selectedRows.length}</span> selected
          </span>
          <div className="flex gap-2">
            <button
              onClick={() => setSelected(new Set())}
              className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Clear
            </button>
            <button
              onClick={applyFixes}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-navy-700 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800 disabled:opacity-60"
            >
              {saving && <FiLoader className="h-4 w-4 animate-spin" />}
              Fix {selectedRows.length} date{selectedRows.length === 1 ? "" : "s"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
