import { FiClock } from "react-icons/fi";
import { MONTHS, computeExpiry, describeRule } from "../utils/expiryRules";
import { todayIST } from "../utils/dates";

// How long what a service (or sub-category) issues stays valid.
// value: a rule object, or null for "same as the service" (only when allowInherit).
// inheritedRule: the service's rule, shown as the default for a sub-category.

const selectCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-navy-500 focus:outline-none focus:ring-2 focus:ring-navy-500/20";

const fmt = (ymd) =>
  ymd ? new Date(`${ymd}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";

export const DEFAULT_RULES = {
  none: { type: "none" },
  manual: { type: "manual" },
  after: { type: "after", amount: 1, unit: "years" },
  yearly: { type: "yearly", month: 3, day: 31 },
};

export default function ExpiryRuleField({ value, onChange, allowInherit = false, inheritedRule = null }) {
  const type = value?.type || (allowInherit ? "inherit" : "none");
  const shown = value || inheritedRule;
  const example = computeExpiry(shown, todayIST());

  const setType = (t) => onChange(t === "inherit" ? null : { ...DEFAULT_RULES[t] });
  const set = (patch) => onChange({ ...value, ...patch });

  return (
    <div className="space-y-2 rounded-xl border border-slate-200 p-3">
      <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
        <FiClock className="h-4 w-4 text-navy-700" /> Expiry date
      </label>
      <select className={selectCls} value={type} onChange={(e) => setType(e.target.value)} aria-label="Expiry rule">
        {allowInherit && (
          <option value="inherit">Same as the service ({describeRule(inheritedRule || { type: "none" })})</option>
        )}
        <option value="none">No expiry</option>
        <option value="after">A fixed time after the application</option>
        <option value="yearly">A fixed date every year</option>
        <option value="manual">Staff enter the date each time</option>
      </select>

      {type === "after" && (
        <div className="grid grid-cols-2 gap-2">
          <input
            type="number"
            min="1"
            max="1200"
            className={selectCls}
            value={value.amount ?? ""}
            onChange={(e) => set({ amount: e.target.value === "" ? "" : parseInt(e.target.value, 10) })}
            aria-label="How many"
            required
          />
          <select className={selectCls} value={value.unit} onChange={(e) => set({ unit: e.target.value })} aria-label="Unit">
            <option value="days">days</option>
            <option value="months">months</option>
            <option value="years">years</option>
          </select>
        </div>
      )}

      {type === "yearly" && (
        <div className="grid grid-cols-2 gap-2">
          <select
            className={selectCls}
            value={value.day}
            onChange={(e) => set({ day: parseInt(e.target.value, 10) })}
            aria-label="Day"
          >
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
          <select
            className={selectCls}
            value={value.month}
            onChange={(e) => set({ month: parseInt(e.target.value, 10) })}
            aria-label="Month"
          >
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>{m}</option>
            ))}
          </select>
        </div>
      )}

      {type === "manual" && (
        <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-2">
          <span className="text-xs text-slate-600">Suggest</span>
          <input
            type="number"
            min="1"
            max="1200"
            placeholder="none"
            className={selectCls}
            value={value.suggest?.amount ?? ""}
            onChange={(e) => {
              const amount = e.target.value === "" ? "" : parseInt(e.target.value, 10);
              set({ suggest: amount === "" ? undefined : { unit: value.suggest?.unit || "years", amount } });
            }}
            aria-label="Suggested period"
          />
          <select
            className={selectCls}
            value={value.suggest?.unit || "years"}
            disabled={!value.suggest}
            onChange={(e) => set({ suggest: { ...value.suggest, unit: e.target.value } })}
            aria-label="Suggested period unit"
          >
            <option value="days">days</option>
            <option value="months">months</option>
            <option value="years">years</option>
          </select>
        </div>
      )}

      <p className="text-xs text-slate-500">
        {shown?.type === "after" || shown?.type === "yearly"
          ? `Filled in automatically. An application made today expires on ${fmt(example)}.`
          : shown?.type === "manual"
            ? shown.suggest
              ? `The form fills in ${shown.suggest.amount} ${shown.suggest.unit} after the application; staff change it when needed.`
              : "Staff must type the expiry date for every application."
            : "Applications won't have an expiry date or a calendar reminder."}
      </p>
    </div>
  );
}
