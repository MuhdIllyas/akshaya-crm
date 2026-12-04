// Formatting for the weekly / monthly staff report.

export const formatValue = (format, v) => {
  if (v == null) return "—";
  const n = Number(v) || 0;
  switch (format) {
    case "inr": return `₹${Math.round(n).toLocaleString("en-IN")}`;
    case "pct": return `${Math.round(n)}%`;
    case "rating": return `${n.toFixed(1)}★`;
    case "hours": {
      const h = Math.floor(n);
      const m = Math.round((n - h) * 60);
      return m ? `${h}h ${m}m` : `${h}h`;
    }
    default: return Math.round(n).toLocaleString("en-IN");
  }
};

/** { text, up, label } comparing with the period before, or null when there's nothing to compare. */
export const delta = (format, value, prev) => {
  if (value == null || prev == null) return null;
  const v = Number(value) || 0;
  const p = Number(prev) || 0;
  if (v === p) return { text: "same", up: null, label: "same as before" };
  const up = v > p;
  const arrow = up ? "▲" : "▼";
  if (format === "pct") return { text: `${arrow} ${Math.round(Math.abs(v - p))} pts`, up, label: `${up ? "up" : "down"} ${Math.round(Math.abs(v - p))} points` };
  if (format === "rating") return { text: `${arrow} ${Math.abs(v - p).toFixed(1)}`, up, label: `${up ? "up" : "down"} ${Math.abs(v - p).toFixed(1)}` };
  if (format === "hours") return { text: `${arrow} ${formatValue("hours", Math.abs(v - p))}`, up, label: `${up ? "up" : "down"} ${formatValue("hours", Math.abs(v - p))}` };
  if (p === 0) return { text: "▲ new", up: true, label: "none the period before" };
  const pct = Math.round((Math.abs(v - p) / p) * 100);
  return { text: `${arrow} ${pct}%`, up, label: `${up ? "up" : "down"} ${pct}%` };
};

export const periodWord = (type) => (type === "month" ? "month" : "week");

/** One-paragraph summary of the period, written from the report numbers. */
export const reportStory = (r) => {
  if (!r || r.empty) return "";
  const word = periodWord(r.period.type);
  if (!r.ranked) return `You had no entries or attendance this ${word}, so you sat it out. Your badges carry on next ${word}.`;
  const parts = [];
  let rank = `You were #${r.rank} of ${r.peers} at your centre`;
  if (r.prevRank != null && r.prevRank !== r.rank) {
    const diff = Math.abs(r.prevRank - r.rank);
    rank += r.rank < r.prevRank ? `, up ${diff} place${diff === 1 ? "" : "s"}` : `, down ${diff} place${diff === 1 ? "" : "s"}`;
  } else if (r.prevRank != null) {
    rank += ", the same as last time";
  }
  parts.push(`${rank}.`);
  const n = r.badges?.length || 0;
  const earned = n ? `earned ${n} badge${n === 1 ? "" : "s"}` : "";
  const c = r.kpis?.find((k) => k.key === "customers");
  if (c && Number(c.value) > 0) {
    const diff = c.prev != null ? Number(c.value) - Number(c.prev) : 0;
    const tail = diff ? `, ${Math.abs(diff)} ${diff > 0 ? "more" : "fewer"} than the ${word} before` : "";
    parts.push(`You served ${c.value} customer${Number(c.value) === 1 ? "" : "s"}${tail}${earned ? `, and ${earned}` : ""}.`);
  } else if (earned) {
    parts.push(`You ${earned}.`);
  }
  if (!n) parts.push("No badge this time — see how close you are below.");
  return parts.join(" ");
};
