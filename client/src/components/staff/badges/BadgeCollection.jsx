import React, { useEffect, useState } from "react";
import { FiLoader } from "react-icons/fi";
import BadgeIcon from "./BadgeIcon";
import { BADGE_CATEGORIES } from "./badgeMeta";
import { fetchBadgeCollection, periodShort } from "./badgeStore";

/** Every badge, how many times this person earned it, and what each one is for. */
const BadgeCollection = ({ staffId = null }) => {
  const [badges, setBadges] = useState(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchBadgeCollection(staffId)
      .then((r) => alive && setBadges(r.badges || []))
      .catch(() => alive && setError(true));
    return () => { alive = false; };
  }, [staffId]);

  if (error) return <p className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700">Couldn't load your badges.</p>;
  if (!badges) return <div className="flex h-32 items-center justify-center text-slate-500"><FiLoader className="mr-2 h-5 w-5 animate-spin" /> Loading badges…</div>;

  const total = badges.reduce((n, b) => n + b.count, 0);
  const kinds = badges.filter((b) => b.count > 0).length;

  return (
    <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Your badges</h3>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            <b className="text-slate-700">Crowns</b> go to whoever led the centre on something that week or month (ties share).
            <b className="text-slate-700"> Milestones</b> go to everyone who clears the bar. New badges arrive every Monday and on the 1st.
          </p>
        </div>
        <p className="text-sm text-slate-600"><b className="text-lg text-slate-900">{total}</b> earned · {kinds} of {badges.length} kinds</p>
      </div>

      {Object.entries(BADGE_CATEGORIES).map(([cat, meta]) => {
        const list = badges.filter((b) => b.category === cat);
        if (!list.length) return null;
        return (
          <div key={cat}>
            <h4 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
              <span className="h-2 w-2 rounded-full" style={{ background: meta.fg }} /> {meta.label}
            </h4>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
              {list.map((b) => (
                <div key={b.key} className={`flex gap-3 rounded-xl border p-3.5 ${b.count ? "border-slate-200" : "border-dashed border-slate-200 bg-slate-50/60"}`}>
                  <div className={b.count ? "" : "opacity-40 grayscale"}>
                    <BadgeIcon badgeKey={b.key} kind={b.kind} periodType={b.monthly ? "month" : "week"} size="md" decorative />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-slate-900">{b.name}</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">{b.kind === "crown" ? "Crown" : "Milestone"}</span>
                    </div>
                    <p className="mt-0.5 text-xs leading-snug text-slate-600">{b.rule}{b.types?.length === 1 ? ` (${b.types[0] === "month" ? "monthly" : "weekly"} only)` : ""}.</p>
                    <p className={`mt-1 text-xs font-semibold ${b.count ? "text-emerald-700" : "text-slate-400"}`}>
                      {b.count
                        ? `Earned ${b.count === 1 ? "once" : `${b.count} times`} · last ${periodShort(b.last_type, b.last_start)}`
                        : "Not earned yet"}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default BadgeCollection;
