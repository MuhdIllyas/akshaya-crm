import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiX } from "react-icons/fi";
import BadgeIcon from "../badges/BadgeIcon";
import { useBadgeCatalogue, periodLabel } from "../badges/badgeStore";
import StaffName from "../StaffName";
import { NextBadges } from "./StaffReport";
import { useStaffReport } from "./useStaffReport";
import { formatValue, delta, periodWord, reportStory } from "./reportFormat";

const REPORT_PATH = "/dashboard/staff/performance?tab=reports";

/* ---------------- banner under the greeting ---------------- */

const DISMISS_KEY = "staffReportBannerDismissed";
const dismissedFor = () => localStorage.getItem(DISMISS_KEY) || "";

// On the 1st–3rd the new monthly report takes the banner; otherwise last week's.
const bannerType = () => {
  const day = Number(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(8, 10));
  return day <= 3 ? "month" : "week";
};

/** "Your report for 24 – 30 Nov is ready" — until opened or dismissed. */
export const ReportReadyBanner = () => {
  const navigate = useNavigate();
  const type = bannerType();
  const { report: r } = useStaffReport({ type });
  const [dismissed, setDismissed] = useState(dismissedFor);
  const catalogue = useBadgeCatalogue();
  if (!r || r.empty || !r.ranked) return null;
  const id = `${type}:${r.period.start}`;
  if (dismissed === id) return null;
  const close = () => { localStorage.setItem(DISMISS_KEY, id); setDismissed(id); };
  const all = r.badges.map((b) => catalogue?.get(b.key)?.name).filter(Boolean);
  const names = all.length > 3 ? [...all.slice(0, 2), `${all.length - 2} more`] : all;
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  const word = periodWord(type);
  return (
    <div className="mt-5 flex flex-wrap items-center gap-4 rounded-2xl bg-navy-800 px-5 py-4 text-white">
      {r.badges.length > 0 && (
        <div className="flex shrink-0">
          {r.badges.slice(0, 3).map((b) => (
            <span key={b.key} className="-mr-2 rounded-full border-[3px] border-navy-800">
              <BadgeIcon badgeKey={b.key} kind="milestone" size="md" decorative />
            </span>
          ))}
        </div>
      )}
      <div className="min-w-0 flex-1 pl-1">
        <p className="font-bold">Your {word === "week" ? "weekly" : "monthly"} report for {periodLabel(r.period)} is ready</p>
        <p className="mt-0.5 text-sm text-navy-100">
          {list ? `You earned ${list}. ` : ""}You were #{r.rank} of {r.peers} at your centre.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => { close(); navigate(`${REPORT_PATH}&type=${type}`); }}
          className="inline-flex min-h-[40px] items-center rounded-full bg-white px-4 text-sm font-bold text-slate-900 hover:bg-navy-50"
        >
          See my {word}
        </button>
        <button
          type="button"
          onClick={close}
          aria-label="Dismiss"
          className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-navy-600 text-white hover:bg-navy-700"
        >
          <FiX className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};

/* ---------------- "Your week in review" section ---------------- */

const SHOWN = ["service_charge", "customers", "avg_rating", "hours"];

// One row per person with their badges, so the whole team shows at a glance.
const PeopleWall = ({ wall, meId, catalogue, periodType }) => {
  const people = [];
  wall.forEach((w) => {
    let p = people.find((x) => x.staffId === w.staffId);
    if (!p) { p = { staffId: w.staffId, name: w.name, badges: [] }; people.push(p); }
    p.badges.push(w);
  });
  return (
    <ul className="flex flex-col gap-1.5">
      {people.map((p) => {
        const me = Number(p.staffId) === Number(meId);
        return (
          <li key={p.staffId} className={`flex items-center gap-3 rounded-xl px-2.5 py-1.5 ${me ? "bg-navy-50" : ""}`}>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">
              {me ? "You" : <StaffName id={p.staffId} name={p.name} showBadges={false} showDot={false} />}
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {p.badges.slice(0, 4).map((b) => (
                <BadgeIcon key={b.key} badgeKey={b.key} kind={b.kind} periodType={periodType} size="sm"
                  name={`${catalogue?.get(b.key)?.name || b.key}: ${b.detail}`} ringGap={me ? "#eff6ff" : "#ffffff"} />
              ))}
              {p.badges.length > 4 && <span className="text-xs font-semibold text-stone-500">+{p.badges.length - 4}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
};

const WeekInReview = ({ sectionTitle = "text-[22px] font-extrabold tracking-tight text-slate-900", card = "bg-white border border-stone-200 rounded-[20px]" }) => {
  const navigate = useNavigate();
  const [type, setType] = useState("week");
  const { loading, report: r } = useStaffReport({ type });
  const catalogue = useBadgeCatalogue();
  const word = periodWord(type);
  const meId = localStorage.getItem("id");

  if (!loading && (!r || r.empty)) return null;

  return (
    <section aria-labelledby="sd-review" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="sd-review" className={sectionTitle}>
          Your {word} in review{r?.period ? ` · ${periodLabel(r.period)}` : ""}
        </h2>
        <div role="group" aria-label="Report period" className="ml-auto flex flex-wrap gap-1">
          {[["week", "Last week"], ["month", "Last month"]].map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={type === key}
              onClick={() => setType(key)}
              className={`min-h-[36px] rounded-full px-3 text-sm font-semibold transition-colors ${type === key ? "bg-slate-900 text-white" : "text-stone-600 hover:bg-stone-200"}`}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => navigate(`${REPORT_PATH}&type=${type}`)}
            className="min-h-[36px] px-3 text-sm font-bold text-navy-700 hover:underline"
          >
            Full report →
          </button>
        </div>
      </div>

      {!r ? (
        <div className={`${card} h-48 animate-pulse`} />
      ) : (
        <div className={`grid grid-cols-1 gap-4 lg:grid-cols-3 ${loading ? "opacity-60" : ""}`}>
          <div className={`${card} flex flex-col gap-4 p-5`}>
            <div className="flex items-baseline gap-3">
              <span className="text-4xl font-extrabold tracking-tight text-navy-700">{r.ranked ? `#${r.rank}` : "—"}</span>
              <span className="text-sm text-stone-600">{r.ranked ? `of ${r.peers} at the centre` : "sat this one out"}</span>
            </div>
            <p className="text-[15px] leading-relaxed text-stone-700">{reportStory(r)}</p>
            <dl className="border-t border-stone-200">
              {r.kpis.filter((k) => SHOWN.includes(k.key)).map((k) => {
                const d = delta(k.format, k.value, k.prev);
                return (
                  <div key={k.key} className="flex items-center gap-3 border-b border-stone-100 py-2.5 text-sm">
                    <dt className="flex-1 text-stone-600">{k.label}</dt>
                    <dd className="font-bold text-slate-900">{formatValue(k.format, k.value)}</dd>
                    <dd className={`w-20 text-right text-xs font-bold ${d?.up == null ? "text-stone-500" : d.up ? "text-emerald-700" : "text-rose-700"}`} aria-label={d?.label}>
                      {d?.text || ""}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </div>

          <div className={`${card} flex flex-col gap-3 p-5`}>
            <h3 className="text-[15px] font-extrabold text-slate-900">Badges you earned</h3>
            {r.badges.length ? r.badges.slice(0, r.badges.length > 5 ? 4 : 5).map((b) => (
              <div key={b.key} className="flex items-center gap-3">
                <BadgeIcon badgeKey={b.key} kind={b.kind} periodType={type} size="md" decorative />
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">{catalogue?.get(b.key)?.name || b.key}</p>
                  <p className="truncate text-xs text-stone-600">{b.kind === "crown" ? (type === "month" ? "Monthly crown" : "Crown") : "Milestone"} · {b.detail}</p>
                </div>
              </div>
            )) : (
              <p className="text-sm text-stone-600">None this {word} — here's what's within reach.</p>
            )}
            {r.badges.length > 5 && (
              <button type="button" onClick={() => navigate(`${REPORT_PATH}&type=${type}`)} className="text-left text-sm font-semibold text-navy-700 hover:underline">
                and {r.badges.length - 4} more — see them all
              </button>
            )}
            {r.next.length > 0 && (
              <>
                <h3 className="mt-2 border-t border-stone-200 pt-3 text-[15px] font-extrabold text-slate-900">Almost there</h3>
                <NextBadges next={r.next.slice(0, 2)} catalogue={catalogue} compact />
              </>
            )}
          </div>

          <div className={`${card} flex flex-col gap-3 p-5`}>
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[15px] font-extrabold text-slate-900">Centre wall</h3>
              <span className="text-xs text-stone-600">{new Set(r.wall.map((w) => w.staffId)).size} of {r.peers} earned a badge</span>
            </div>
            {r.wall.length ? (
              <PeopleWall wall={r.wall} meId={meId} catalogue={catalogue} periodType={type} />
            ) : (
              <p className="text-sm text-stone-600">No badges at the centre this {word}.</p>
            )}
            {r.wall.length > 0 && (
              <button type="button" onClick={() => navigate(`${REPORT_PATH}&type=${type}`)} className="mt-auto text-left text-sm font-semibold text-navy-700 hover:underline">
                See what everyone earned
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
};

export default WeekInReview;
