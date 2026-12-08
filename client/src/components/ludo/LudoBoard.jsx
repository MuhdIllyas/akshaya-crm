import React, { useEffect, useRef, useState } from "react";
import {
  SEAT_COLOURS, TRACK, START_SQUARES, STAR_SQUARES, HOME_LANES, yardOrigin, yardSpot, tokenXY, DICE_PIPS,
} from "./ludoGeometry";

/* The Ludo board and the dice, drawn as SVG in cell units (15 × 15).
   The server decides everything; this only draws the state it is given. */

const INK = "#0a192f";
const LINE = "#c3cedd";
const STAR = "M0 -0.36 L0.11 -0.12 L0.36 -0.09 L0.17 0.08 L0.22 0.33 L0 0.2 L-0.22 0.33 L-0.17 0.08 L-0.36 -0.09 L-0.11 -0.12 Z";
const EMPTY = [-1, -1, -1, -1];

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/* A moved token walks square by square instead of jumping; tokens that were
   sent back go to their yard once it arrives. */
function useShownTokens(table) {
  const actual = table.players.map((p) => p.tokens || EMPTY);
  const [shown, setShown] = useState(actual);
  const lastMove = useRef(table.lastMove?.n || 0);
  const tableId = useRef(table.id);

  useEffect(() => {
    const mv = table.lastMove;
    const fresh = mv && mv.n !== lastMove.current && tableId.current === table.id;
    lastMove.current = mv?.n || 0;
    tableId.current = table.id;
    if (!fresh || reducedMotion()) { setShown(actual); return undefined; }
    let p = mv.from;
    const timer = setInterval(() => {
      p = p < 0 ? 0 : p + 1;
      if (p >= mv.to) { clearInterval(timer); setShown(actual); return; }
      setShown((prev) => prev.map((toks, i) => (i === mv.player ? toks.map((v, t) => (t === mv.token ? p : v)) : toks)));
    }, 130);
    return () => clearInterval(timer);
    // `table` is a new object for every state the server sends
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table]);

  return shown.length === actual.length ? shown : actual;
}

export function LudoBoard({ table, myIndex, canMove, onMove }) {
  const shown = useShownTokens(table);
  const legal = canMove ? table.legal : [];

  // Tokens sharing a cell are spread out a little so each one can be seen.
  const tokens = [];
  table.players.forEach((pl, i) => {
    if (pl.seat == null || pl.left) return;
    (shown[i] || EMPTY).forEach((p, t) => tokens.push({ i, t, p, seat: pl.seat, ...tokenXY(pl.seat, t, p) }));
  });
  const groups = new Map();
  tokens.forEach((tk) => {
    if (tk.p < 0 || tk.p === 56) return;
    const k = `${tk.x},${tk.y}`;
    groups.set(k, [...(groups.get(k) || []), tk]);
  });
  groups.forEach((list) => {
    if (list.length < 2) return;
    list.forEach((tk, n) => {
      const angle = (2 * Math.PI * n) / list.length - Math.PI / 4;
      tk.x += Math.cos(angle) * 0.2;
      tk.y += Math.sin(angle) * 0.2;
      tk.small = true;
    });
  });
  // Mine on top, and the ones I can move above everything, so they are never covered.
  tokens.sort((a, b) => Number(a.i === myIndex) - Number(b.i === myIndex));

  const seatsInPlay = new Set(table.players.filter((p) => !p.left).map((p) => p.seat));
  const occupied = (seat, t) => {
    const idx = table.players.findIndex((p) => p.seat === seat);
    return idx >= 0 && (shown[idx] || EMPTY)[t] < 0;
  };

  return (
    <svg viewBox="0 0 15 15" className="block h-auto w-full max-w-[540px] rounded-xl" role="group" aria-label="Ludo board" style={{ border: `3px solid ${INK}`, background: "#ffffff" }}>
      {/* shared track */}
      {TRACK.map(([r, c], sq) => {
        const startSeat = START_SQUARES.indexOf(sq);
        const safe = startSeat >= 0 || STAR_SQUARES.includes(sq);
        return (
          <g key={sq}>
            <rect x={c} y={r} width="1" height="1" fill={startSeat >= 0 ? SEAT_COLOURS[startSeat].fill : "#ffffff"} stroke={LINE} strokeWidth="0.04" />
            {safe && (
              <path d={STAR} transform={`translate(${c + 0.5} ${r + 0.5})`} fill="none" strokeLinejoin="round" strokeWidth="0.07"
                stroke={startSeat >= 0 ? SEAT_COLOURS[startSeat].ink : INK} />
            )}
          </g>
        );
      })}
      {/* home lanes */}
      {HOME_LANES.map((lane, seat) => lane.map(([r, c]) => (
        <rect key={`${seat}-${r}-${c}`} x={c} y={r} width="1" height="1" fill={SEAT_COLOURS[seat].tint} stroke={LINE} strokeWidth="0.04" />
      )))}
      {/* yards */}
      {SEAT_COLOURS.map((col, seat) => {
        const o = yardOrigin(seat);
        return (
          <g key={seat} opacity={seatsInPlay.has(seat) ? 1 : 0.35}>
            <rect x={o.x} y={o.y} width="6" height="6" fill={col.fill} />
            <rect x={o.x + 1} y={o.y + 1} width="4" height="4" rx="0.5" fill="#ffffff" />
            {[0, 1, 2, 3].map((t) => {
              const s = yardSpot(seat, t);
              return <circle key={t} cx={s.x} cy={s.y} r="0.5" fill={occupied(seat, t) ? "#ffffff" : "none"} stroke={col.fill} strokeWidth="0.1" />;
            })}
          </g>
        );
      })}
      {/* home */}
      <polygon points="6,6 7.5,7.5 6,9" fill={SEAT_COLOURS[0].fill} />
      <polygon points="6,6 9,6 7.5,7.5" fill={SEAT_COLOURS[1].fill} />
      <polygon points="9,6 9,9 7.5,7.5" fill={SEAT_COLOURS[2].fill} />
      <polygon points="6,9 7.5,7.5 9,9" fill={SEAT_COLOURS[3].fill} />
      <rect x="6" y="6" width="3" height="3" fill="none" stroke={INK} strokeWidth="0.08" />

      {/* tokens */}
      {tokens.map((tk) => {
        const movable = tk.i === myIndex && legal.includes(tk.t);
        const col = SEAT_COLOURS[tk.seat];
        const r = tk.p === 56 ? 0.17 : tk.small ? 0.27 : 0.36;
        const label = `${col.name} token ${tk.t + 1}${movable ? ", move" : ""}`;
        return (
          <g
            key={`${tk.i}-${tk.t}`}
            style={{ transform: `translate(${tk.x}px, ${tk.y}px)`, transition: "transform 120ms linear", cursor: movable ? "pointer" : "default", outline: "none" }}
            role={movable ? "button" : "img"}
            aria-label={label}
            tabIndex={movable ? 0 : undefined}
            onClick={movable ? () => onMove(tk.t) : undefined}
            onKeyDown={movable ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onMove(tk.t); } } : undefined}
            className={movable ? "ludo-movable" : undefined}
          >
            {movable && <circle r={r + 0.2} fill="none" stroke={INK} strokeWidth="0.09" className="ludo-pulse" />}
            {/* a bigger invisible target, easier to hit on a phone */}
            {movable && <circle r="0.7" fill="transparent" />}
            <circle r={r} fill={col.fill} stroke="#ffffff" strokeWidth="0.09" />
            <circle r={r + 0.045} fill="none" stroke={INK} strokeWidth="0.05" />
            <circle r={r * 0.38} fill={col.ink} opacity="0.85" />
          </g>
        );
      })}
    </svg>
  );
}

/* The dice: tumbles through faces for a moment, then lands on the server's number. */
export function Dice({ value, rollN, onSettle, size = 84 }) {
  const [face, setFace] = useState(value || 1);
  const [phase, setPhase] = useState("idle"); // idle | rolling | landed
  const seen = useRef(rollN || 0);

  useEffect(() => {
    if (!rollN || rollN === seen.current) { if (value) setFace(value); return undefined; }
    seen.current = rollN;
    if (reducedMotion()) { setFace(value); setPhase("landed"); onSettle?.(rollN); return undefined; }
    setPhase("rolling");
    const flick = setInterval(() => setFace(1 + Math.floor(Math.random() * 6)), 90);
    const done = setTimeout(() => {
      clearInterval(flick);
      setFace(value);
      setPhase("landed");
      onSettle?.(rollN);
    }, 800);
    return () => { clearInterval(flick); clearTimeout(done); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rollN]);

  const pips = DICE_PIPS[face] || [];
  return (
    <div
      role="img"
      aria-label={phase === "rolling" ? "Dice rolling" : `Dice shows ${face}`}
      className={`ludo-dice grid shrink-0 grid-cols-3 grid-rows-3 rounded-2xl bg-white ${phase === "rolling" ? "ludo-dice-rolling" : phase === "landed" ? "ludo-dice-landed" : ""}`}
      style={{ width: size, height: size, padding: size * 0.13, gap: size * 0.06, border: `3px solid ${INK}`, boxShadow: `0 5px 0 ${INK}` }}
    >
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} className="rounded-full" style={{ background: pips.includes(i) ? INK : "transparent" }} />
      ))}
    </div>
  );
}

export const LudoStyles = () => (
  <style>{`
    @keyframes ludoTumble{0%{transform:rotate(0) scale(1)}25%{transform:rotate(190deg) scale(1.2) translateY(-12px)}55%{transform:rotate(420deg) scale(.94)}80%{transform:rotate(650deg) scale(1.08) translateY(-4px)}100%{transform:rotate(720deg) scale(1)}}
    @keyframes ludoLand{0%{transform:scale(1.18)}60%{transform:scale(.95)}100%{transform:scale(1)}}
    @keyframes ludoPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(1.25)}}
    .ludo-dice-rolling{animation:ludoTumble .8s cubic-bezier(.3,.7,.3,1)}
    .ludo-dice-landed{animation:ludoLand .25s ease-out}
    .ludo-pulse{animation:ludoPulse 1s ease-in-out infinite;transform-box:fill-box;transform-origin:center}
    .ludo-movable:focus-visible .ludo-pulse{stroke-width:.16}
    @media (prefers-reduced-motion: reduce){.ludo-dice-rolling,.ludo-dice-landed,.ludo-pulse{animation:none}}
  `}</style>
);
