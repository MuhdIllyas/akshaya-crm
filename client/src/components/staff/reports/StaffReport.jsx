import React, { useState } from "react";
import { FiChevronLeft, FiChevronRight, FiLoader, FiAward } from "react-icons/fi";
import BadgeIcon from "../badges/BadgeIcon";
import StaffName from "../StaffName";
import { useBadgeCatalogue, periodLabel } from "../badges/badgeStore";
import { useStaffReport } from "./useStaffReport";
import { formatValue, delta, periodWord, reportStory } from "./reportFormat";

export const PeriodToggle = ({ type, onChange, size = "md" }) => (
  <div role="group" aria-label="Report period" className="inline-flex rounded-xl bg-slate-100 p-1">
    {[["week", "Weekly"], ["month", "Monthly"]].map(([key, label]) => (
      <button
        key={key}
        type="button"
        aria-pressed={type === key}
        onClick={() => onChange(key)}
        className={`rounded-lg px-4 font-semibold transition-colors ${size === "sm" ? "min-h-[32px] text-xs" : "min-h-[38px] text-sm"} ${type === key ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
      >
        {label}
      </button>
    ))}
  </div>
);

const DeltaPill = ({ d }) => {
  if (!d) return null;
  const tone = d.up == null ? "bg-slate-100 text-slate-600" : d.up ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700";
  return <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${tone}`} aria-label={d.label}>{d.text}</span>;
};

const KpiCard = ({ k, word }) => {
  const d = delta(k.format, k.value, k.prev);
  const top = Number(k.top) || 0;
  const you = top > 0 && k.value != null ? Math.min(100, (Number(k.value) / top) * 100) : 0;
  const avg = top > 0 && k.avg != null ? Math.min(100, (Number(k.avg) / top) * 100) : null;
  const prevText = k.prev == null ? `nothing the ${word} before` : `${word === "week" ? "last week" : "last month"} ${formatValue(k.format, k.prev)}`;
  const extra = k.extra?.reviews != null ? ` · ${k.extra.reviews} review${k.extra.reviews === 1 ? "" : "s"}`
    : k.extra?.overdue != null ? ` · ${k.extra.overdue} overdue` : "";
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-slate-600">{k.label}</span>
        <DeltaPill d={d} />
      </div>
      <p className="text-2xl font-bold tracking-tight text-slate-900">{formatValue(k.format, k.value)}</p>
      <p className="text-xs text-slate-500">{prevText}{extra}</p>
      <div className="relative mt-1 h-2 rounded-full bg-slate-100" aria-hidden="true">
        <div className="absolute inset-y-0 left-0 rounded-full bg-navy-500" style={{ width: `${you}%` }} />
        {avg != null && <div className="absolute -top-1 h-4 w-0.5 bg-slate-800" style={{ left: `${avg}%` }} />}
      </div>
      <div className="flex justify-between text-xs text-slate-500">
        <span>
          {top === 0 && !Number(k.value) ? "none at the centre yet"
            : k.peerRank ? <><b className="text-slate-800">#{k.peerRank}</b> among peers</> : "not ranked"}
        </span>
        {k.avg != null && <span>centre avg {formatValue(k.format, k.avg)}</span>}
      </div>
    </div>
  );
};

const Chart = ({ series, type }) => {
  const max = Math.max(1, ...series.flatMap((s) => [s.now, s.prev]));
  const word = periodWord(type);
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900">Service charge, {type === "week" ? "day by day" : "week by week"}</h3>
        <div className="flex gap-4 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-navy-500" />This {word}</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-slate-300" />Last {word}</span>
        </div>
      </div>
      <div className="flex h-44 items-end gap-3 border-b border-slate-200">
        {series.map((s) => (
          <div key={s.label} className="flex h-full flex-1 items-end justify-center gap-1" title={`${s.label}: ${formatValue("inr", s.now)} (last ${word} ${formatValue("inr", s.prev)})`}>
            <div className="w-2/5 rounded-t bg-slate-300" style={{ height: `${(s.prev / max) * 100}%` }} />
            <div className="w-2/5 rounded-t bg-navy-500" style={{ height: `${(s.now / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-3">
        {series.map((s) => <span key={s.label} className="flex-1 text-center text-xs text-slate-500">{s.label}</span>)}
      </div>
    </div>
  );
};

export const NextBadges = ({ next, catalogue, compact = false }) => (
  <div className={compact ? "space-y-3" : "space-y-4"}>
    {next.map((n) => {
      const cat = catalogue?.get(n.key);
      return (
        <div key={n.key} className="flex items-center gap-3">
          {!compact && <BadgeIcon badgeKey={n.key} kind="milestone" size="md" decorative />}
          <div className="min-w-0 flex-1">
            <div className={compact ? "text-sm" : "flex justify-between gap-2 text-sm"}>
              <b className={compact ? "block text-slate-800" : "truncate text-slate-800"}>{cat?.name || n.key}</b>
              <span className={compact ? "block text-xs text-slate-500" : "shrink-0 text-xs text-slate-500"}>{n.left}</span>
            </div>
            <div className="mt-1.5 h-2 rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={n.pct} aria-label={`${cat?.name || n.key} progress`}>
              <div className="h-2 rounded-full bg-navy-500" style={{ width: `${n.pct}%` }} />
            </div>
          </div>
        </div>
      );
    })}
  </div>
);

// One card per person with all their badges (the wall has one row per badge).
export const CentreWall = ({ wall, meId, catalogue, periodType, columns = 3 }) => {
  const people = [];
  wall.forEach((w) => {
    let p = people.find((x) => Number(x.staffId) === Number(w.staffId));
    if (!p) { p = { staffId: w.staffId, name: w.name, badges: [] }; people.push(p); }
    p.badges.push(w);
  });
  const badgeName = (key) => catalogue?.get(key)?.name || key;
  return (
    <div className={`grid gap-2 ${columns === 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3"}`}>
      {people.map((p) => {
        const me = Number(p.staffId) === Number(meId);
        return (
          <div key={p.staffId} className={`rounded-xl px-3 py-2.5 ${me ? "bg-navy-50" : "bg-slate-50"}`}>
            <div className="flex items-baseline justify-between gap-2">
              <p className="min-w-0 truncate text-sm font-semibold text-slate-800">
                {me ? `${p.name} (you)` : <StaffName id={p.staffId} name={p.name} showBadges={false} showDot={false} />}
              </p>
              <span className="shrink-0 text-xs text-slate-500">{p.badges.length} badge{p.badges.length === 1 ? "" : "s"}</span>
            </div>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {p.badges.map((b) => (
                <li key={b.key}>
                  <BadgeIcon badgeKey={b.key} kind={b.kind} periodType={periodType} size="sm"
                    name={`${badgeName(b.key)}: ${b.detail}`} ringGap={me ? "#EFF6FF" : "#F8FAFC"} />
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-xs leading-snug text-slate-500">{p.badges.map((b) => badgeName(b.key)).join(", ")}</p>
          </div>
        );
      })}
    </div>
  );
};

/**
 * The weekly / monthly report (Performance page → Reports).
 * Shows one finished week or month at a time; ‹ › move between them.
 */
const StaffReport = ({ staffId = null, initialType = "week", initialStart = null }) => {
  const [type, setType] = useState(initialType);
  // null = the last finished week / month
  const [start, setStart] = useState(/^\d{4}-\d{2}-\d{2}$/.test(initialStart || "") ? initialStart : null);
  const { loading, report: r, error } = useStaffReport({ type, start, staffId });
  const catalogue = useBadgeCatalogue();
  const word = periodWord(type);
  const meId = staffId || localStorage.getItem("id");

  const changeType = (t) => { setType(t); setStart(null); };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            {r?.period ? `Your ${word}, ${periodLabel(r.period)}` : `Your ${word}`}
          </h2>
          <p className="text-sm text-slate-500">
            {type === "week" ? "A new report every Monday morning" : "A new report on the 1st of every month"} · compared with the {word} before and with your centre
          </p>
        </div>
        <div className="flex items-center gap-2">
          <PeriodToggle type={type} onChange={changeType} />
          <button
            type="button"
            disabled={!r?.period?.prevStart}
            onClick={() => setStart(r.period.prevStart)}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            aria-label={`Previous ${word}`}
          >
            <FiChevronLeft className="h-4 w-4" /> Earlier
          </button>
          <button
            type="button"
            disabled={!r?.period?.nextStart}
            onClick={() => setStart(r.period.nextStart)}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            aria-label={`Next ${word}`}
          >
            Later <FiChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {loading && !r ? (
        <div className="flex h-48 items-center justify-center text-slate-500"><FiLoader className="mr-2 h-5 w-5 animate-spin" /> Loading the report…</div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">{error}</div>
      ) : r?.empty ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-slate-500">
          There's no report for {periodLabel(r.period)} — you weren't on the team yet.
        </div>
      ) : r && (
        <div className={`space-y-5 transition-opacity ${loading ? "opacity-60" : ""}`}>
          <div className="flex flex-col gap-6 rounded-2xl bg-navy-800 p-6 text-white md:flex-row md:items-center">
            <div className="shrink-0 md:w-48">
              <p className="text-sm text-navy-100">Your place in the centre</p>
              <p className="mt-1 text-5xl font-extrabold tracking-tight">{r.ranked ? `#${r.rank}` : "—"}</p>
              <p className="mt-1 text-sm text-navy-100">{r.ranked ? `of ${r.peers} staff` : "sat this one out"}</p>
            </div>
            <div className="flex-1 space-y-4 md:border-l md:border-navy-600 md:pl-6">
              <p className="text-base leading-relaxed text-white">{reportStory(r)}</p>
              {r.badges.length > 0 && (
                <div className="flex flex-wrap gap-2.5">
                  {r.badges.map((b) => (
                    <div key={b.key} className="flex items-center gap-2.5 rounded-full bg-navy-700 py-1.5 pl-1.5 pr-4">
                      <BadgeIcon badgeKey={b.key} kind={b.kind} periodType={type} size="md" decorative ringGap="#1f3a5f" />
                      <div className="leading-tight">
                        <p className="text-sm font-bold">{catalogue?.get(b.key)?.name || b.key}</p>
                        <p className="text-xs text-navy-100">{b.kind === "crown" ? (type === "month" ? "Monthly crown" : "Crown") : "Milestone"} · {b.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {r.kpis.map((k) => <KpiCard key={k.key} k={k} word={word} />)}
          </div>
          <p className="-mt-2 text-xs text-slate-500">The bar shows you against the centre's best; the dark mark is the centre average.</p>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Chart series={r.series} type={type} />
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <h3 className="mb-4 text-sm font-bold text-slate-900">Close to your next badge</h3>
              {r.next.length ? (
                <NextBadges next={r.next} catalogue={catalogue} />
              ) : (
                <p className="text-sm text-slate-500">Nothing close yet — every bit of work this {word} counts towards next {word}'s badges.</p>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900"><FiAward className="h-4 w-4 text-amber-600" /> Centre wall — everyone's badges</h3>
              <span className="text-xs text-slate-500">{new Set(r.wall.map((w) => w.staffId)).size} of {r.peers} staff earned a badge</span>
            </div>
            {r.wall.length ? (
              <CentreWall wall={r.wall} meId={meId} catalogue={catalogue} periodType={type} />
            ) : (
              <p className="text-sm text-slate-500">No badges at the centre this {word}.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default StaffReport;
