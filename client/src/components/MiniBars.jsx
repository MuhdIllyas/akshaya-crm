import React from "react";

// Small labelled bar chart used by the dashboard Insights cards.
// bars: [{ key, label, value, display, color }] where color is a Tailwind bg-* class.
const MiniBars = ({ bars, max, height = 64 }) => (
  <div className="flex items-end gap-2" style={{ height: height + 36 }}>
    {bars.map((b) => (
      <div key={b.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
        <span className="whitespace-nowrap text-[10px] font-bold text-slate-700">{b.display}</span>
        <div className={`w-full rounded-lg ${b.color}`} style={{ height: Math.max(6, ((b.value || 0) / (max || 1)) * height) }} />
        <span className="max-w-full truncate text-[11px] text-stone-600" title={b.label}>{b.label}</span>
      </div>
    ))}
  </div>
);

export default MiniBars;
