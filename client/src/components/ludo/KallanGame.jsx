import React, { useEffect, useRef, useState } from "react";
import { FiAward, FiClock } from "react-icons/fi";
import { socket } from "@/services/socket";
import { play } from "./ludoSound";
import { myId, REACTIONS, PLACE, btn, btnGo, card } from "./gameUi";

/* Kallan & Police at a table (server/ludo.js runs it, rules in
   server/utils/kallanEngine.js). The server only sends the chits this person
   may see: their own, Raja and Police once Raja has called, and every chit
   when the round is shown. */

const CHITS = {
  raja: { name: "Raja", points: 1000, bg: "#fef3c7", ink: "#78350f", ring: "#d97706" },
  manthri: { name: "Manthri", points: 800, bg: "#ccfbf1", ink: "#134e4a", ring: "#0d9488" },
  judge: { name: "Judge", points: 700, bg: "#ede9fe", ink: "#4c1d95", ring: "#7c3aed" },
  vakkeel: { name: "Vakkeel", points: 600, bg: "#e2e8f0", ink: "#1e293b", ring: "#475569" },
  police: { name: "Police", points: 500, bg: "#dbeafe", ink: "#1e3a8a", ring: "#2563eb" },
  kallan: { name: "Kallan", points: 0, bg: "#fce7f3", ink: "#831843", ring: "#db2777" },
};

const ICON_PATHS = {
  raja: ["m3 8 4 4 5-7 5 7 4-4-2 11H5z"],
  manthri: ["M6 3h11a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6zM9 8h7M9 12h7M9 16h4"],
  judge: ["m14 4 6 6M11 7l6 6M8 10l5-5 6 6-5 5zM12 14l-8 8M3 21h8"],
  vakkeel: ["M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z", "M9 7V4h6v3M3 13h18"],
  police: ["M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z", "m9 12 2 2 4-4"],
  kallan: ["M3 10c0-2 2-3 4-3h10c2 0 4 1 4 3s-2 5-5 5c-2 0-3-2-4-2s-2 2-4 2c-3 0-5-3-5-5z", "M8 10.5h.01M16 10.5h.01"],
};

const ChitIcon = ({ chit, size = 30 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {(ICON_PATHS[chit] || []).map((d) => <path key={d} d={d} />)}
  </svg>
);

function KallanStyles() {
  return (
    <style>{`
      .kp-chit{perspective:900px;width:118px;height:150px}
      .kp-inner{position:relative;width:100%;height:100%;transition:transform .7s cubic-bezier(.2,.8,.2,1);transform-style:preserve-3d}
      .kp-chit.kp-open .kp-inner{transform:rotateY(180deg)}
      .kp-face{position:absolute;inset:0;backface-visibility:hidden;-webkit-backface-visibility:hidden;border-radius:16px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;border:3px solid #fff;box-shadow:0 8px 18px rgba(15,23,42,.22)}
      .kp-back{background:repeating-linear-gradient(45deg,#1e3a8a 0 9px,#1e40af 9px 18px)}
      .kp-front{transform:rotateY(180deg)}
      .kp-pick{transition:transform .15s}
      .kp-pick:hover .kp-chit,.kp-pick:focus-visible .kp-chit{transform:translateY(-6px)}
      .kp-chit{transition:transform .15s}
      @keyframes kp-deal{from{transform:translateY(-30px) scale(.85);opacity:0}to{transform:none;opacity:1}}
      .kp-dealt{animation:kp-deal .45s cubic-bezier(.2,.8,.2,1) both}
      .ludo-still .kp-inner,.ludo-still .kp-chit{transition:none}
      .ludo-still .kp-dealt{animation:none}
    `}</style>
  );
}

/** One chit. Keyed by round, so each new deal starts face down and turns over when there is something to show. */
function Chit({ chit, points, delay = 0, label }) {
  const [shown, setShown] = useState(null);
  useEffect(() => {
    if (!chit) { setShown(null); return undefined; }
    const timer = setTimeout(() => { setShown(chit); play("flip"); }, delay);
    return () => clearTimeout(timer);
  }, [chit, delay]);
  const meta = CHITS[shown || chit];
  return (
    <div className={`kp-chit ${shown ? "kp-open" : ""}`} role="img" aria-label={label}>
      <div className="kp-inner">
        <div className="kp-face kp-back" />
        <div className="kp-face kp-front" style={{ background: meta?.bg, color: meta?.ink }}>
          {meta && <>
            <ChitIcon chit={shown || chit} />
            <span className="text-lg font-bold">{meta.name}</span>
            <span className="text-sm font-semibold">{(points ?? meta.points).toLocaleString("en-IN")}</span>
          </>}
        </div>
      </div>
    </div>
  );
}

const fmt = (n) => Number(n || 0).toLocaleString("en-IN");
// 95 → "1:35"
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export default function KallanGame({ table, act, guessSeconds, reactions, onLeave }) {
  const [left, setLeft] = useState(null);
  const offset = useRef(0);
  const me = myId();
  const players = table.players;
  const myIndex = players.findIndex((p) => String(p.id) === me);
  const mine = myIndex >= 0 ? players[myIndex] : null;
  const playing = table.status === "playing";
  const phase = playing ? table.phase : "over";
  const at = (chit) => players.findIndex((p) => p.chit === chit);
  const raja = at("raja");
  const police = at("police");
  const iAmPolice = mine?.chit === "police";
  const canPoint = playing && phase === "guess" && iAmPolice && !table.paused;
  const who = (i) => (i === myIndex ? "You" : players[i]?.name);
  const g = table.guess;

  // Sounds: a new deal, Raja's call, my turn to point, the result, the end.
  useEffect(() => { if (playing && table.round) play("deal"); }, [table.round, playing]);
  useEffect(() => { if (phase === "guess") play(iAmPolice ? "turn" : "call"); }, [phase, table.round, iAmPolice]);
  useEffect(() => { if (table.lastGuess) play(table.lastGuess.caught ? "caught" : "escape"); }, [table.lastGuess?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (table.status === "finished") play(mine?.place === 1 ? "win" : "over");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table.status]);

  // Police's countdown, from the server's clock.
  useEffect(() => {
    if (!table.deadline) { setLeft(null); return undefined; }
    offset.current = Date.now() - table.now;
    const tick = () => setLeft(Math.max(0, Math.ceil((table.deadline + offset.current - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [table.deadline, table.now]);

  // The last round stays on show when the game ends, so everyone sees how it was decided.
  const showRound = (phase === "reveal" || !playing) && !!g;
  const kallanAt = at("kallan");
  const roundLine = !g ? "" : g.caught
    ? `Caught! ${who(g.by)} found Kallan: ${who(g.target)}. Everyone keeps their chit's points.`
    : `Wrong! ${who(g.target)} ${g.target === myIndex ? "were" : "was"} ${CHITS[players[g.target]?.chit]?.name}. ${who(kallanAt)} got away with Police's 500.`;

  let status;
  let tone = "bg-white text-slate-900 border-slate-200";
  if (!playing) {
    const winner = players.find((p) => p.place === 1);
    const win = winner ? `${String(winner.id) === me ? "You win" : `${winner.name} wins`} with ${fmt(winner.total)}.` : "Game over.";
    status = showRound ? `${roundLine} ${win}` : win;
    tone = "bg-amber-100 text-amber-900 border-amber-300";
  } else if (table.paused) status = "Paused: everyone is away from the table.";
  else if (phase === "deal") status = mine ? `Round ${table.round}. Look at your chit.` : `Round ${table.round}: the chits are dealt.`;
  else if (phase === "guess") {
    tone = "bg-amber-50 text-amber-900 border-amber-300";
    status = `${who(raja)} ${raja === myIndex ? "are" : "is"} Raja and ${raja === myIndex ? "call" : "calls"} "Police!" `
      + (iAmPolice ? "You are Police: tap the one you think is Kallan." : `${who(police)} is Police and is looking for Kallan.`);
  } else if (showRound) {
    status = roundLine;
    tone = g.caught ? "bg-green-50 text-green-900 border-green-300" : "bg-red-50 text-red-900 border-red-300";
  }

  const ranked = [...players].sort((a, b) => (a.place || 99) - (b.place || 99) || b.total - a.total);
  const target = table.target || 5000;

  return (
    <div className="flex flex-wrap items-start gap-6">
      <KallanStyles />
      <div className="flex min-w-0 flex-[999_1_480px] flex-col gap-5">
        <p aria-live="polite" className={`rounded-xl border px-4 py-3 text-[15px] font-semibold ${tone}`}>{status}</p>

        <ul className="flex flex-wrap justify-center gap-x-5 gap-y-6 rounded-2xl bg-slate-100 p-5" aria-label="Chits">
          {players.map((p, i) => {
            const suspect = canPoint && i !== raja && i !== police;
            const r = reactions[p.id];
            let ring = "";
            if (showRound) {
              if (i === g.target) ring = g.caught ? "ring-4 ring-green-600" : "ring-4 ring-red-600";
              else if (p.chit === "kallan") ring = "ring-4 ring-amber-500";
            }
            const label = p.chit ? `${p.name}: ${CHITS[p.chit].name}` : `${p.name}: chit face down`;
            // Each new round deals afresh; my own chit turns over first, Raja and Police when Raja calls.
            // In the shown round a chit says what it actually scored (Kallan who got away: 500, that Police: 0).
            const chitEl = <Chit key={table.round} chit={p.chit} points={table.gains?.[i]} delay={i === myIndex && phase === "deal" ? 450 : 0} label={label} />;
            return (
              <li key={`${p.id}-${table.round}`} className="kp-dealt flex flex-col items-center gap-2" style={{ animationDelay: `${i * 70}ms` }}>
                {suspect ? (
                  <button type="button" className="kp-pick rounded-2xl focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-500" onClick={() => act("ludo:guess", { target: i })} aria-label={`Point at ${p.name}`}>
                    {chitEl}
                  </button>
                ) : (
                  <div className={`rounded-2xl ${ring}`}>{chitEl}</div>
                )}
                <div className="flex max-w-[140px] flex-col items-center text-center">
                  <span className="truncate text-sm font-semibold">{p.name}{i === myIndex ? " (you)" : ""}</span>
                  <span className="text-xs text-slate-600">
                    {p.left ? "Left" : p.away ? "Away" : p.bot ? "Computer" : `${fmt(p.total)} pts`}
                  </span>
                  {r && <span className="mt-1 rounded-full bg-navy-700 px-2.5 py-0.5 text-xs font-semibold text-white">{REACTIONS.find((x) => x.key === r.reaction)?.label}</span>}
                </div>
              </li>
            );
          })}
        </ul>

        {canPoint && left != null && (
          <p className="flex items-center gap-2 text-sm font-semibold text-amber-900">
            <FiClock className="h-4 w-4" aria-hidden="true" /> {clock(left)} left of {clock(guessSeconds)}. If time runs out, a guess is made for you.
          </p>
        )}
        {!canPoint && phase === "guess" && left != null && (
          <p className="flex items-center gap-2 text-sm text-slate-600"><FiClock className="h-4 w-4" aria-hidden="true" /> Police has {clock(left)} left</p>
        )}

        {mine && playing && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Quick messages">
            {REACTIONS.map((r) => (
              <button key={r.key} type="button" className={`${btn} rounded-full border border-slate-300 bg-white font-medium text-slate-900 hover:bg-slate-50`} onClick={() => socket.emit("ludo:react", { reaction: r.key })}>
                {r.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-4">
        {table.status === "finished" && (
          <section className="rounded-2xl bg-navy-800 p-5 text-white">
            <h3 className="flex items-center gap-2 text-lg font-semibold"><FiAward aria-hidden="true" /> Result</h3>
            <ol className="mt-2 space-y-1.5">
              {ranked.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate font-medium">{PLACE[(p.place || 1) - 1]} · {p.name}{p.left ? " (left early)" : ""}</span>
                  <span className="shrink-0 text-sm text-navy-100">{fmt(p.total)}</span>
                  {!table.practice && !p.bot && <span className="shrink-0 font-semibold">{p.points} pts</span>}
                </li>
              ))}
            </ol>
            {table.practice && <p className="mt-2 text-sm text-navy-100">Practice game: not counted.</p>}
            {mine && <button type="button" className={`${btn} mt-4 bg-white text-navy-900 hover:bg-navy-50`} onClick={onLeave}>Back to game room</button>}
          </section>
        )}

        <section className={card}>
          <h3 className="text-lg font-semibold">Scores <span className="text-sm font-normal text-slate-600">· first to {fmt(target)}</span></h3>
          <ul className="mt-3 space-y-3">
            {ranked.map((p) => {
              const i = players.indexOf(p);
              const gain = table.gains?.[i];
              return (
                <li key={p.id}>
                  <div className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate font-semibold">{p.name}{i === myIndex ? " (you)" : ""}</span>
                    {gain != null && <span className="font-semibold text-green-700">+{fmt(gain)}</span>}
                    <span className="font-bold tabular-nums">{fmt(p.total)}</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
                    <div className="h-full rounded-full bg-navy-700 transition-[width] duration-700" style={{ width: `${Math.min(100, (p.total / target) * 100)}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
          {playing && <p className="mt-3 text-xs text-slate-600">Round {table.round}</p>}
        </section>

        {mine?.away && playing && (
          <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
            <p className="font-semibold text-amber-900">You were away. When you are Police, a guess is made for you.</p>
            <button type="button" className={`${btnGo} mt-3`} onClick={() => act("ludo:back")}>I'm back</button>
          </section>
        )}

        {playing && !table.practice && (
          <p className="text-sm text-slate-600">Work comes first. Esc hides the game and you keep your seat; if you are Police while away, a guess is made for you.</p>
        )}
      </div>
    </div>
  );
}
