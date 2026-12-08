import React, { useEffect, useRef, useState } from "react";
import {
  SEAT_COLOURS, TRACK, START_SQUARES, STAR_SQUARES, HOME_LANES, yardOrigin, yardSpot, tokenXY, DICE_PIPS,
} from "./ludoGeometry";
import { play, isStill } from "./ludoSound";

/* The Ludo board and the dice, drawn as SVG in cell units (15 × 15).
   The server decides everything; this only draws the state it is given. */

const INK = "#0a192f";
const LINE = "#c3cedd";
const STAR = "M0 -0.36 L0.11 -0.12 L0.36 -0.09 L0.17 0.08 L0.22 0.33 L0 0.2 L-0.22 0.33 L-0.17 0.08 L-0.36 -0.09 L-0.11 -0.12 Z";
const EMPTY = [-1, -1, -1, -1];
const STEP_MS = 180; // one square of a token's walk

const reducedMotion = isStill;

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
    const landed = () => {
      setShown(actual);
      if (mv.captured?.length) play("capture");
      else if (mv.home) play("home");
      else play("step");
    };
    if (!fresh) { setShown(actual); return undefined; }
    if (reducedMotion()) { landed(); return undefined; }
    if (mv.from < 0) play("out");
    let p = mv.from;
    const timer = setInterval(() => {
      p = p < 0 ? 0 : p + 1;
      if (p >= mv.to) { clearInterval(timer); landed(); return; }
      play("step");
      setShown((prev) => prev.map((toks, i) => (i === mv.player ? toks.map((v, t) => (t === mv.token ? p : v)) : toks)));
    }, STEP_MS);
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
  // A star (or start square) with a token on it fades, so the token is what you see.
  const taken = new Set();
  table.players.forEach((pl, i) => {
    if (pl.seat == null || pl.left) return;
    (shown[i] || EMPTY).forEach((p) => { if (p >= 0 && p <= 50) taken.add((pl.seat * 13 + p) % 52); });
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
              <path d={STAR} transform={`translate(${c + 0.5} ${r + 0.5})`} fill="none" strokeLinejoin="round" strokeWidth="0.06"
                stroke={startSeat >= 0 ? SEAT_COLOURS[startSeat].ink : "#64748b"}
                style={{ opacity: taken.has(sq) ? 0.12 : 1, transition: "opacity 150ms" }} />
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
            style={{ transform: `translate(${tk.x}px, ${tk.y}px)`, transition: `transform ${STEP_MS - 20}ms ease-in-out`, cursor: movable ? "pointer" : "default", outline: "none" }}
            role={movable ? "button" : "img"}
            aria-label={label}
            tabIndex={movable ? 0 : undefined}
            onClick={movable ? () => onMove(tk.t) : undefined}
            onKeyDown={movable ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onMove(tk.t); } } : undefined}
            className={movable ? "ludo-token ludo-movable" : "ludo-token"}
          >
            {movable && <circle r={r + 0.2} fill="none" stroke={INK} strokeWidth="0.09" className="ludo-pulse" />}
            {/* a bigger invisible target, easier to hit on a phone */}
            {movable && <circle r="0.7" fill="transparent" />}
            {/* re-made on every square, so the hop plays for each step of the walk */}
            <g key={tk.p} className={tk.p >= 0 ? "ludo-hop" : undefined}>
              <ellipse cy={r * 0.55} rx={r * 0.95} ry={r * 0.5} fill={INK} opacity="0.22" />
              <circle r={r + 0.1} fill="#ffffff" />
              <circle r={r + 0.1} fill="none" stroke={INK} strokeWidth="0.06" />
              <circle r={r} fill={col.fill} />
              <circle r={r * 0.4} fill={col.ink} opacity="0.9" />
            </g>
          </g>
        );
      })}
    </svg>
  );
}

/* The dice: a real cube. It is thrown up, spins at least two full turns on
   both axes, bounces, and comes to rest on the number the server rolled. */
const FACE_UP = { 1: [0, 0], 2: [90, 0], 3: [0, -90], 4: [0, 90], 5: [-90, 0], 6: [0, 180] }; // cube rotation [x, y] that shows each face
const FACE_AT = { 1: "", 6: "rotateY(180deg)", 3: "rotateY(90deg)", 4: "rotateY(-90deg)", 5: "rotateX(90deg)", 2: "rotateX(-90deg)" };
export const DICE_MS = 1000;

// The next resting angle for an axis: the face's own angle, at least `spin` degrees further on.
const spinTo = (current, base, spin) => base + Math.ceil((current + spin - base) / 360) * 360;

export function Dice({ value, rollN, onSettle, size = 76 }) {
  const first = FACE_UP[value] || FACE_UP[1];
  const [angle, setAngle] = useState({ x: first[0], y: first[1] });
  const [phase, setPhase] = useState("idle"); // idle | rolling
  const seen = useRef(rollN || 0);
  const at = useRef({ x: first[0], y: first[1] });

  useEffect(() => {
    if (!rollN || rollN === seen.current || !FACE_UP[value]) return undefined;
    seen.current = rollN;
    const [bx, by] = FACE_UP[value];
    const still = reducedMotion();
    const next = still ? { x: bx, y: by } : { x: spinTo(at.current.x, bx, 720), y: spinTo(at.current.y, by, 1080) };
    at.current = next;
    setAngle(next);
    play("dice");
    if (still) { onSettle?.(rollN); return undefined; }
    setPhase("rolling");
    const done = setTimeout(() => { setPhase("idle"); onSettle?.(rollN); }, DICE_MS);
    return () => clearTimeout(done);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rollN]);

  const half = size / 2;
  const rolling = phase === "rolling";
  return (
    <div className="relative shrink-0" style={{ width: size + 24, height: size + 34 }} role="img" aria-label={rolling ? "Dice rolling" : `Dice shows ${value || 1}`}>
      <span className={`ludo-dice-shadow ${rolling ? "ludo-dice-shadow-rolling" : ""}`} style={{ width: size * 0.9, left: 12 + size * 0.05, bottom: 2 }} aria-hidden="true" />
      <div className={rolling ? "ludo-dice-throw" : undefined} style={{ position: "absolute", left: 12, top: 10, width: size, height: size, perspective: size * 5 }}>
        <div
          style={{
            position: "relative", width: size, height: size, transformStyle: "preserve-3d",
            transform: `rotateX(${angle.x}deg) rotateY(${angle.y}deg)`,
            transition: rolling ? `transform ${DICE_MS}ms cubic-bezier(.15,.6,.25,1)` : "none",
          }}
        >
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div
              key={n}
              className="absolute inset-0 grid grid-cols-3 grid-rows-3"
              style={{
                transform: `${FACE_AT[n]} translateZ(${half}px)`, backfaceVisibility: "hidden",
                padding: size * 0.16, gap: size * 0.06, borderRadius: size * 0.18,
                background: "linear-gradient(145deg, #ffffff 0%, #e8edf4 100%)", border: `2.5px solid ${INK}`, boxSizing: "border-box",
              }}
            >
              {Array.from({ length: 9 }, (_, i) => (
                <span key={i} className="rounded-full" style={{ background: DICE_PIPS[n].includes(i) ? INK : "transparent" }} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export const LudoStyles = () => (
  <style>{`
    @keyframes ludoThrow{0%{transform:translateY(0)}22%{transform:translateY(-34px)}50%{transform:translateY(0)}64%{transform:translateY(-13px)}78%{transform:translateY(0)}87%{transform:translateY(-4px)}94%,100%{transform:translateY(0)}}
    @keyframes ludoShadow{0%,50%,78%,94%,100%{transform:scale(1);opacity:.3}22%{transform:scale(.55);opacity:.12}64%{transform:scale(.8);opacity:.2}87%{transform:scale(.93);opacity:.26}}
    @keyframes ludoHop{0%{transform:translateY(0) scale(1)}45%{transform:translateY(-.3px) scale(1.2)}100%{transform:translateY(0) scale(1)}}
    @keyframes ludoPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(1.25)}}
    .ludo-dice-throw{animation:ludoThrow 1s ease-out}
    .ludo-dice-shadow{position:absolute;height:9px;border-radius:50%;background:#0a192f;opacity:.3;filter:blur(3px)}
    .ludo-dice-shadow-rolling{animation:ludoShadow 1s ease-out}
    .ludo-hop{animation:ludoHop 170ms ease-out;transform-box:fill-box;transform-origin:center}
    .ludo-pulse{animation:ludoPulse 1s ease-in-out infinite;transform-box:fill-box;transform-origin:center}
    .ludo-movable:focus-visible .ludo-pulse{stroke-width:.16}
    .ludo-still .ludo-dice-throw,.ludo-still .ludo-dice-shadow-rolling,.ludo-still .ludo-hop,.ludo-still .ludo-pulse{animation:none}
    .ludo-still .ludo-token{transition:none !important}
  `}</style>
);
