import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FiX, FiArrowLeft, FiStar, FiAward, FiUser, FiCpu, FiClock, FiVolume2, FiVolumeX, FiZap, FiZapOff } from "react-icons/fi";
import { socket } from "@/services/socket";
import { loadStaffDirectory, useOnlineUsers } from "@/components/staff/staffDirectory";
import { LudoBoard, Dice, LudoStyles } from "./LudoBoard";
import { SEAT_COLOURS } from "./ludoGeometry";
import { play, isMuted, setMuted, isStill, setStill } from "./ludoSound";
import { myId, REACTIONS, PLACE, btn, btnPlain, btnMain, btnGo, card, GAME_NAMES } from "./gameUi";
import KallanGame from "./KallanGame";

/* The hidden game room: opened by LudoHost when someone types "ludo" on an
   empty part of the app. Two games: Ludo and Kallan & Police (KallanGame.jsx). It sits over the page (which stays as it was) and
   talks to server/ludo.js over the main socket. Esc hides it; a seat at a
   table is kept, and typing "ludo" again brings it back. */

const API = import.meta.env.VITE_API_URL;
const authHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` });

const call = (event, data = {}) =>
  new Promise((resolve) => {
    socket.timeout(6000).emit(event, data, (err, reply) => resolve(err ? { error: "No answer from the server. Check the connection." } : reply || {}));
  });

const GAME_KEY = "game_room_game";

const Swatch = ({ seat }) => (
  <span className="h-4 w-4 shrink-0 rounded-full" style={{ background: seat == null ? "#94a3b8" : SEAT_COLOURS[seat].fill, boxShadow: "0 0 0 1.5px #0a192f" }} aria-hidden="true" />
);

export default function LudoRoom({ onClose, joinTableId = null }) {
  const [tables, setTables] = useState([]);
  const [table, setTable] = useState(null);
  const [turnSeconds, setTurnSeconds] = useState(20);
  const [guessSeconds, setGuessSeconds] = useState(120);
  const [game, setGameState] = useState(() => (localStorage.getItem(GAME_KEY) === "kallan" ? "kallan" : "ludo"));
  const setGame = (g) => { localStorage.setItem(GAME_KEY, g); setGameState(g); };
  const [tab, setTab] = useState("play");
  const [boardGame, setBoardGame] = useState(() => (localStorage.getItem(GAME_KEY) === "kallan" ? "kallan" : "ludo"));
  const [notice, setNotice] = useState("");
  const [ready, setReady] = useState(false);
  const [reactions, setReactions] = useState({});
  const [soundOff, setSoundOff] = useState(isMuted());
  const [still, setStillState] = useState(isStill());
  const tableRef = useRef(null);
  const panelRef = useRef(null);
  tableRef.current = table;

  // Every answer from the server goes through here: "closed" means the centre's
  // game hours ended (or the admin switched it off), so the room simply shuts.
  const act = useCallback(async (event, data) => {
    const r = await call(event, data);
    if (r.closed) { onClose(); return r; }
    if (r.error) setNotice(r.error);
    else if (r.table !== undefined) setTable(r.table);
    return r;
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    const open = async () => {
      const r = await call("ludo:open");
      if (!alive) return;
      if (r.closed) return onClose();
      if (r.error) { setNotice(r.error); setReady(true); return; }
      setTables(r.tables || []);
      setTurnSeconds(r.turnSeconds || 20);
      setGuessSeconds(r.guessSeconds || 120);
      setTable(r.table || null);
      setReady(true);
      if (joinTableId && !r.table) act("ludo:join", { tableId: joinTableId });
    };
    open();

    const onTables = (list) => setTables(list || []);
    const onState = (state) => {
      const mine = state.players.some((p) => String(p.id) === myId());
      if (mine || tableRef.current?.id === state.id) setTable(state);
    };
    const onClosed = ({ id, reason }) => {
      if (tableRef.current?.id !== id) return;
      setTable(null);
      if (reason === "abandoned") setNotice("That game was closed because everyone was away.");
    };
    const onReaction = ({ playerId, reaction, at }) => {
      setReactions((prev) => ({ ...prev, [playerId]: { reaction, at } }));
      setTimeout(() => setReactions((prev) => (prev[playerId]?.at === at ? { ...prev, [playerId]: null } : prev)), 3000);
    };
    socket.on("ludo:tables", onTables);
    socket.on("ludo:state", onState);
    socket.on("ludo:closed", onClosed);
    socket.on("ludo:reaction", onReaction);
    socket.on("connect", open); // after a dropped connection: back into the rooms
    return () => {
      alive = false;
      socket.off("ludo:tables", onTables);
      socket.off("ludo:state", onState);
      socket.off("ludo:closed", onClosed);
      socket.off("ludo:reaction", onReaction);
      socket.off("connect", open);
      socket.emit("ludo:close", {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    panelRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const leave = async () => {
    const t = tableRef.current;
    const seated = t?.players.some((p) => String(p.id) === myId());
    if (seated) await act("ludo:leave");
    else if (t) socket.emit("ludo:unwatch", { tableId: t.id });
    setTable(null);
  };

  return (
    <div className="fixed inset-0 z-[9990] overflow-y-auto bg-navy-900/85 p-3 sm:p-8" role="dialog" aria-modal="true" aria-label="Game room">
      <LudoStyles />
      <div ref={panelRef} tabIndex={-1} className={`mx-auto flex max-w-5xl flex-col gap-5 rounded-2xl bg-slate-50 p-4 text-slate-900 outline-none sm:p-7 ${still ? "ludo-still" : ""}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold text-slate-900">{table ? table.name : "Game room"}</h2>
            <p className="text-sm text-slate-600">
              {table ? tableLine(table) : "Ludo and Kallan & Police with your colleagues. Esc hides this and your work is still there."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {table ? (
              <button type="button" className={btnPlain} onClick={leave}>
                <FiArrowLeft aria-hidden="true" /> {leaveLabel(table)}
              </button>
            ) : (
              <>
                <button type="button" className={tab === "play" ? btnMain : btnPlain} aria-pressed={tab === "play"} onClick={() => setTab("play")}>Play</button>
                <button type="button" className={tab === "board" ? btnMain : btnPlain} aria-pressed={tab === "board"} onClick={() => setTab("board")}>Leaderboard</button>
              </>
            )}
            <button
              type="button"
              className={btnPlain}
              aria-pressed={!soundOff}
              aria-label={soundOff ? "Sound is off. Switch sound on" : "Sound is on. Switch sound off"}
              title={soundOff ? "Sound off" : "Sound on"}
              onClick={() => { setMuted(!soundOff); setSoundOff(!soundOff); if (soundOff) play("turn"); }}
            >
              {soundOff ? <FiVolumeX className="h-5 w-5" aria-hidden="true" /> : <FiVolume2 className="h-5 w-5" aria-hidden="true" />}
            </button>
            <button
              type="button"
              className={btnPlain}
              aria-pressed={!still}
              aria-label={still ? "Animations are off. Switch animations on" : "Animations are on. Switch animations off"}
              title={still ? "Animations off" : "Animations on"}
              onClick={() => { setStill(!still); setStillState(!still); }}
            >
              {still ? <FiZapOff className="h-5 w-5" aria-hidden="true" /> : <FiZap className="h-5 w-5" aria-hidden="true" />}
            </button>
            <button type="button" className={btnPlain} onClick={onClose}><FiX aria-hidden="true" /> Hide (Esc)</button>
          </div>
        </div>

        {notice && (
          <div role="status" className="flex items-start justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <span>{notice}</span>
            <button type="button" className="font-semibold underline" onClick={() => setNotice("")}>OK</button>
          </div>
        )}

        {!ready ? (
          <p className="py-16 text-center text-slate-600">Opening the game room…</p>
        ) : table ? (
          table.status === "waiting"
            ? <Waiting table={table} act={act} />
            : table.kind === "kallan"
              ? <KallanGame key={table.id} table={table} act={act} guessSeconds={guessSeconds} reactions={reactions} onLeave={leave} />
              : <Game key={table.id} table={table} act={act} turnSeconds={turnSeconds} reactions={reactions} onLeave={leave} />
        ) : (
          <>
            <div className="flex flex-wrap gap-1 self-start rounded-xl bg-slate-200/70 p-1" role="group" aria-label="Game">
              {(tab === "board" ? ["ludo", "kallan", "both"] : ["ludo", "kallan"]).map((g) => (
                <button key={g} type="button" aria-pressed={(tab === "board" ? boardGame : game) === g}
                  className={`min-h-[40px] rounded-lg px-4 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-500/50 ${(tab === "board" ? boardGame : game) === g ? "bg-white text-navy-900 shadow-sm" : "text-slate-700 hover:text-slate-900"}`}
                  onClick={() => (tab === "board" ? setBoardGame(g) : setGame(g))}>
                  {GAME_NAMES[g] || "Both games"}
                </button>
              ))}
            </div>
            {tab === "play" ? <Lobby key={game} game={game} tables={tables} act={act} /> : <Leaderboard game={boardGame} />}
          </>
        )}
      </div>
    </div>
  );
}

const tableLine = (t) => {
  const name = GAME_NAMES[t.kind] || "Ludo";
  if (t.status === "waiting") return `${name} · ${t.players.length} of ${t.size} seats taken · waiting to start`;
  if (t.practice) return `${name} practice against the computer · not counted on the leaderboard`;
  return `${name} · ${t.players.length} players${t.status === "finished" ? " · finished" : ""}`;
};
const leaveLabel = (t) => {
  const seated = t.players.some((p) => String(p.id) === myId());
  if (!seated) return "Stop watching";
  return t.status === "playing" ? "Leave the game" : "Back to game room";
};

/* ---------------- lobby ---------------- */

const SIZES = { ludo: [2, 3, 4], kallan: [4, 5, 6] };
const SIZE_NOTE = { 4: "Raja, Manthri, Police, Kallan", 5: "+ Judge", 6: "+ Judge, Vakkeel" };

function Lobby({ game, tables, act }) {
  const kallan = game === "kallan";
  const [size, setSize] = useState(SIZES[game][0]);
  const [busy, setBusy] = useState(false);
  const [record, setRecord] = useState(null);

  useEffect(() => {
    fetch(`${API}/api/games/ludo/leaderboard?period=all&game=${game}`, { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setRecord(d.me))
      .catch(() => {});
  }, [game]);

  const create = async (practice) => {
    setBusy(true);
    await act("ludo:create", { size, practice, kind: game });
    setBusy(false);
  };

  return (
    <div className="flex flex-wrap gap-5">
      <div className="flex min-w-0 flex-[999_1_480px] flex-col gap-5">
        <section className={card}>
          <h3 className="text-lg font-semibold">Start a {GAME_NAMES[game]} table</h3>
          {kallan && <p className="mt-1 text-sm text-slate-600">Chits are dealt every round. Police must find Kallan. First to 5000 wins.</p>}
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Number of players">
            {SIZES[game].map((n) => (
              <button key={n} type="button" aria-pressed={size === n} onClick={() => setSize(n)}
                className={`${btn} border ${kallan ? "flex-col !items-start py-2" : ""} ${size === n ? "border-2 border-navy-700 bg-navy-50 text-navy-900" : "border-slate-300 bg-white text-slate-900 hover:bg-slate-50"}`}>
                <span>{n} players</span>
                {kallan && <span className="text-xs font-normal text-slate-600">{SIZE_NOTE[n]}</span>}
              </button>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={btnGo} disabled={busy} onClick={() => create(false)}><FiUser aria-hidden="true" /> Play with colleagues</button>
            <button type="button" className={btnPlain} disabled={busy} onClick={() => create(true)}><FiCpu aria-hidden="true" /> Practise against the computer</button>
          </div>
          <p className="mt-3 text-sm text-slate-600">
            Practice games do not count on the leaderboard.{kallan && " If fewer than four people join, computer players fill the empty seats."}
          </p>
        </section>

        <section className={card}>
          <h3 className="text-lg font-semibold">Open tables</h3>
          {tables.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">No table is open. Start one and invite someone who is online.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-200">
              {tables.map((t) => {
                const waiting = t.status === "waiting";
                const full = t.players.length >= t.size;
                return (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="font-semibold">{t.name} <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">{GAME_NAMES[t.kind] || "Ludo"}</span></p>
                      <p className="text-sm text-slate-600">
                        {t.players.map((p) => p.name).join(", ")} · {waiting ? `${t.players.length} of ${t.size} seats taken` : "playing"}
                      </p>
                    </div>
                    {waiting && !full
                      ? <button type="button" className={btnMain} onClick={() => act("ludo:join", { tableId: t.id })}>Join</button>
                      : <button type="button" className={btnPlain} onClick={() => act("ludo:watch", { tableId: t.id })}>Watch</button>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-5">
        <section className="rounded-2xl bg-navy-800 p-5 text-white">
          <h3 className="text-lg font-semibold">My record</h3>
          <dl className="mt-3 grid grid-cols-3 gap-3">
            {[["Played", record?.played], ["Won", record?.won], ["Points", record?.points]].map(([label, value]) => (
              <div key={label}>
                <dd className="text-2xl font-bold">{value ?? "–"}</dd>
                <dt className="text-xs text-navy-100">{label}</dt>
              </div>
            ))}
          </dl>
        </section>
        {kallan ? <KallanRules /> : <section className={card}>
          <h3 className="text-lg font-semibold">House rules</h3>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-slate-700">
            <li>A 6 brings a token out, and gives another roll.</li>
            <li>If only one token can move, it moves by itself. You pick only when there is a choice.</li>
            <li>Sending a token back, or getting one home, gives another roll.</li>
            <li>Three 6s in a row lose the turn.</li>
            <li>Stars and the coloured start squares are safe: nobody is sent back there.</li>
            <li>Home needs the exact number.</li>
          </ul>
        </section>}
      </div>
    </div>
  );
}

const CHIT_LIST = [
  ["Raja", "1000", "bg-amber-100 text-amber-900"],
  ["Manthri", "800", "bg-teal-100 text-teal-900"],
  ["Judge", "700 · 5+ players", "bg-violet-100 text-violet-900"],
  ["Vakkeel", "600 · 6 players", "bg-slate-200 text-slate-900"],
  ["Police", "500 if caught", "bg-blue-100 text-blue-900"],
  ["Kallan", "0 · 500 if not caught", "bg-pink-100 text-pink-900"],
];

function KallanRules() {
  return (
    <section className={card}>
      <h3 className="text-lg font-semibold">The chits</h3>
      <ul className="mt-3 grid grid-cols-2 gap-2">
        {CHIT_LIST.map(([name, pts, tone]) => (
          <li key={name} className={`rounded-xl px-3 py-2 ${tone}`}>
            <span className="block text-sm font-bold">{name}</span>
            <span className="block text-xs">{pts}</span>
          </li>
        ))}
      </ul>
      <h3 className="mt-5 text-lg font-semibold">House rules</h3>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-slate-700">
        <li>Only you see your chit. Raja opens first and calls Police.</li>
        <li>Police has 2 minutes to point at Kallan.</li>
        <li>Caught: everyone keeps their chit's points.</li>
        <li>Wrong: Police and Kallan swap points.</li>
        <li>First to 5000 wins. Judge and Vakkeel just hold their points.</li>
      </ul>
    </section>
  );
}

/* ---------------- a table waiting to start ---------------- */

function Waiting({ table, act }) {
  const online = useOnlineUsers();
  const [staff, setStaff] = useState(new Map());
  const [invited, setInvited] = useState({});
  const host = String(table.hostId) === myId();

  useEffect(() => { loadStaffDirectory().then(setStaff); }, []);

  const seated = new Set(table.players.map((p) => String(p.id)));
  const others = useMemo(
    () => [...staff.values()].filter((s) => online.has(String(s.id)) && !seated.has(String(s.id))).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [staff, online, table]
  );

  const invite = async (id) => {
    const r = await act("ludo:invite", { staffId: id });
    if (!r.error) setInvited((prev) => ({ ...prev, [id]: true }));
  };

  return (
    <div className="flex flex-wrap gap-5">
      <section className={`${card} min-w-0 flex-[999_1_420px]`}>
        <h3 className="text-lg font-semibold">Seats</h3>
        <ul className="mt-2 divide-y divide-slate-200">
          {Array.from({ length: table.size }, (_, i) => table.players[i] || null).map((p, i) => (
            <li key={i} className="flex items-center gap-3 py-3">
              <Swatch seat={null} />
              {p ? <span className="font-semibold">{p.name}{String(p.id) === myId() ? " (you)" : ""}</span> : <span className="text-slate-600">Empty seat</span>}
              {p && String(p.id) === String(table.hostId) && <span className="text-sm text-slate-600">opened the table</span>}
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {host ? (
            <button type="button" className={btnGo} disabled={table.players.length < 2} onClick={() => act("ludo:start")}>
              Start with {table.players.length} {table.players.length === 1 ? "player" : "players"}
              {table.kind === "kallan" && table.players.length < 4 && ` + ${4 - table.players.length} computer`}
            </button>
          ) : (
            <p className="text-sm text-slate-600">Waiting for the table to be started.</p>
          )}
          {host && table.players.length < 2 && <p className="text-sm text-slate-600">One more player is needed.</p>}
        </div>
        <p className="mt-3 text-sm text-slate-600">The game starts by itself when every seat is taken.</p>
      </section>

      <section className={`${card} min-w-0 flex-[1_1_300px]`}>
        <h3 className="text-lg font-semibold">Online now</h3>
        {others.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">Nobody else is online right now.</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-200">
            {others.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 truncate font-medium">{s.name}</span>
                <button type="button" className={btnPlain} disabled={!!invited[s.id]} onClick={() => invite(s.id)}>
                  {invited[s.id] ? "Invited" : "Invite"}
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm text-slate-600">An invite is a small pop-up on their screen. Nothing is sent to their phone.</p>
      </section>
    </div>
  );
}

/* ---------------- a game ---------------- */

function Game({ table, act, turnSeconds, reactions, onLeave }) {
  const [settledRoll, setSettledRoll] = useState(table.lastRoll?.n || 0);
  const [left, setLeft] = useState(null);
  const offset = useRef(0);

  const me = myId();
  const myIndex = table.players.findIndex((p) => String(p.id) === me);
  const mine = myIndex >= 0 ? table.players[myIndex] : null;
  const playing = table.status === "playing";
  const cur = playing && table.turn != null ? table.players[table.turn] : null;
  const myTurn = !!cur && table.turn === myIndex;
  const rolling = !!table.lastRoll && table.lastRoll.n !== settledRoll;
  const canRoll = myTurn && table.dice === null && !rolling;
  // With a single possible move the server plays it; there is nothing to pick.
  const choice = table.legal.length > 1;
  const canMove = myTurn && table.dice !== null && !rolling && choice;

  // A chime when it becomes my turn (once the dice has stopped), and one for the result.
  const myTurnReady = myTurn && table.dice === null && !rolling;
  useEffect(() => { if (myTurnReady) play("turn"); }, [myTurnReady]);
  useEffect(() => {
    if (table.status === "finished") play(mine?.place === 1 ? "win" : "over");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table.status]);

  // Countdown from the server's clock, not this computer's.
  useEffect(() => {
    if (!table.deadline) { setLeft(null); return undefined; }
    offset.current = Date.now() - table.now;
    const tick = () => setLeft(Math.max(0, Math.ceil((table.deadline + offset.current - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [table.deadline, table.now]);

  let status;
  const lr = table.lastRoll;
  const roller = lr ? table.players[lr.player] : null;
  const who = (p) => (String(p?.id) === me ? "You" : p?.name);
  if (!playing) status = "Game over";
  else if (table.paused) status = "Paused: everyone is away from the table.";
  else if (rolling) status = `${who(roller)} rolled…`;
  else if (myTurn && table.dice !== null) status = choice ? `You rolled ${table.dice}. Pick a token to move.` : `You rolled ${table.dice}.`;
  else if (lr?.passed && lr.reason === "three_sixes") status = `${who(roller)} rolled three 6s and lost the turn. ${myTurn ? "Your turn." : `${cur?.name}'s turn.`}`;
  else if (lr?.passed) status = `${who(roller)} rolled ${lr.value}: no token can move. ${myTurn ? "Your turn." : `${cur?.name}'s turn.`}`;
  else if (myTurn) status = "Your turn. Roll the dice.";
  else status = `${cur?.name}'s turn`;

  const ranked = [...table.players].sort((a, b) => (a.place || 9) - (b.place || 9));

  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="flex min-w-0 flex-[1_1_380px] flex-col items-center gap-3">
        <LudoBoard table={table} myIndex={myIndex} canMove={canMove} onMove={(token) => act("ludo:move", { token })} />
        <p className="flex max-w-[540px] items-start gap-2 text-sm text-slate-700">
          <FiStar className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span><strong className="font-semibold">Star squares are safe.</strong> Tokens that meet on a star, or on a coloured start square, share it and nobody is sent back.</span>
        </p>
      </div>

      <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4">
        {table.status === "finished" && (
          <section className="rounded-2xl bg-navy-800 p-5 text-white">
            <h3 className="flex items-center gap-2 text-lg font-semibold"><FiAward aria-hidden="true" /> Result</h3>
            <ol className="mt-2 space-y-1.5">
              {ranked.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3">
                  <span className="font-medium">{PLACE[(p.place || 1) - 1]} · {p.name}{p.left ? " (left early)" : ""}</span>
                  {!table.practice && <span className="font-semibold">{p.points} pts</span>}
                </li>
              ))}
            </ol>
            {table.practice && <p className="mt-2 text-sm text-navy-100">Practice game: not counted.</p>}
            {mine && <button type="button" className={`${btn} mt-4 bg-white text-navy-900 hover:bg-navy-50`} onClick={onLeave}>Back to game room</button>}
          </section>
        )}

        <section className={card}>
          <h3 className="text-lg font-semibold">Players</h3>
          <ul className="mt-1 divide-y divide-slate-200">
            {table.players.map((p, i) => {
              const r = reactions[p.id];
              const home = (p.tokens || []).filter((x) => x === 56).length;
              return (
                <li key={p.id} className={`flex items-center justify-between gap-3 py-2.5 ${playing && table.turn === i ? "font-semibold" : ""}`}>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Swatch seat={p.seat} />
                    <span className="truncate">{p.name}{String(p.id) === me ? " (you)" : ""}</span>
                    {r && <span className="shrink-0 rounded-full bg-navy-700 px-2.5 py-0.5 text-xs font-semibold text-white">{REACTIONS.find((x) => x.key === r.reaction)?.label}</span>}
                  </span>
                  <span className="shrink-0 text-sm font-normal text-slate-600">
                    {p.left ? "Left" : p.place ? PLACE[p.place - 1] : p.away ? "Away" : playing && table.turn === i ? "Playing now" : `${home} home`}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        {playing && (
          <section className={`${card} flex items-center gap-4`}>
            <Dice value={table.lastRoll?.value} rollN={table.lastRoll?.n} onSettle={setSettledRoll} />
            <div className="flex min-w-0 flex-col gap-2.5">
              <p aria-live="polite" className="text-[15px] font-semibold">{status}</p>
              {mine && !mine.left && mine.place == null && (
                <button type="button" className={`${btnGo} self-start`} disabled={!canRoll} onClick={() => act("ludo:roll")}>Roll the dice</button>
              )}
              {left != null && !rolling && (
                <p className="flex items-center gap-1.5 text-sm text-slate-600">
                  <FiClock className="h-4 w-4" aria-hidden="true" /> {left} s left of {turnSeconds}
                </p>
              )}
            </div>
          </section>
        )}

        {mine?.away && playing && (
          <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
            <p className="font-semibold text-amber-900">You were away, so your turns are being skipped.</p>
            <button type="button" className={`${btnGo} mt-3`} onClick={() => act("ludo:back")}>I'm back</button>
          </section>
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

        {playing && !table.practice && (
          <p className="text-sm text-slate-600">
            Work comes first. If you miss three turns you are marked away and skipped; you keep your seat and carry on when you are back.
          </p>
        )}
      </div>
    </div>
  );
}

/* ---------------- leaderboard ---------------- */

const PERIODS = [["week", "This week"], ["month", "This month"], ["all", "All time"]];

const EXTRA_COLUMN = {
  ludo: ["Tokens home", (r) => r.tokens_home],
  kallan: ["Caught / tries", (r) => `${r.catches} / ${r.tries}`],
};

function Leaderboard({ game }) {
  const [period, setPeriod] = useState("week");
  const extra = EXTRA_COLUMN[game];
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setData(null);
    setError("");
    fetch(`${API}/api/games/ludo/leaderboard?period=${period}&game=${game}`, { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Failed to load the leaderboard"))))
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [period, game]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Period">
        {PERIODS.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={period === key} className={period === key ? btnMain : btnPlain} onClick={() => setPeriod(key)}>{label}</button>
        ))}
      </div>

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[999_1_480px] flex-col gap-4">
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {!data && !error && <p className="py-10 text-center text-slate-600">Loading…</p>}
          {data && data.rows.length === 0 && (
            <div className={card}>
              <p className="font-semibold">No games yet {period === "week" ? "this week" : period === "month" ? "this month" : ""}.</p>
              <p className="mt-1 text-sm text-slate-600">Finish a game with a colleague and it shows up here.</p>
            </div>
          )}
          {data && data.rows.length > 0 && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {data.rows.slice(0, 3).map((r, i) => (
                  <div key={r.staff_id} className={`min-w-0 rounded-2xl border p-4 ${i === 0 ? "border-navy-800 bg-navy-800 text-white" : "border-slate-200 bg-white"}`}>
                    <p className="text-sm font-bold">{PLACE[i]}</p>
                    <p className="truncate text-base font-semibold">{r.name}{r.me ? " (you)" : ""}</p>
                    <p className={`truncate text-sm ${i === 0 ? "text-navy-100" : "text-slate-600"}`}>{r.centre || " "}</p>
                    <p className="pt-1 text-2xl font-bold">{r.points} pts</p>
                  </div>
                ))}
              </div>
              <div className={`${card} overflow-x-auto py-2`}>
                <table className="w-full min-w-[440px] text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-slate-600">
                      <th scope="col" className="py-2.5 pr-2 font-semibold">Rank</th>
                      <th scope="col" className="px-2 py-2.5 font-semibold">Staff</th>
                      <th scope="col" className="px-2 py-2.5 font-semibold">Centre</th>
                      <th scope="col" className="px-2 py-2.5 text-right font-semibold">Played</th>
                      <th scope="col" className="px-2 py-2.5 text-right font-semibold">Won</th>
                      {extra && <th scope="col" className="px-2 py-2.5 text-right font-semibold">{extra[0]}</th>}
                      {game === "kallan" && <th scope="col" className="px-2 py-2.5 text-right font-semibold">Got away</th>}
                      <th scope="col" className="py-2.5 pl-2 text-right font-semibold">Points</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((r) => (
                      <tr key={r.staff_id} className={`border-t border-slate-200 ${r.me ? "bg-navy-50" : ""}`}>
                        <td className="py-3 pr-2 font-semibold">{r.rank}</td>
                        <td className="px-2 py-3 font-semibold">{r.name}{r.me ? " (you)" : ""}</td>
                        <td className="px-2 py-3 text-slate-600">{r.centre}</td>
                        <td className="px-2 py-3 text-right">{r.played}</td>
                        <td className="px-2 py-3 text-right">{r.won}</td>
                        {extra && <td className="px-2 py-3 text-right">{extra[1](r)}</td>}
                        {game === "kallan" && <td className="px-2 py-3 text-right">{r.escapes}</td>}
                        <td className="py-3 pl-2 text-right font-semibold">{r.points}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <div className="flex min-w-0 flex-[1_1_270px] flex-col gap-4">
          <section className={card}>
            <h3 className="text-lg font-semibold">How points work</h3>
            <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
              <dt>1st place</dt><dd className="font-semibold">5 pts</dd>
              <dt>2nd place</dt><dd className="font-semibold">3 pts</dd>
              <dt>3rd place</dt><dd className="font-semibold">1 pt</dd>
              <dt>Left the game early</dt><dd className="font-semibold">0 pts</dd>
            </dl>
            <p className="mt-2 text-sm text-slate-600">Being away for work is not leaving: you keep your seat.</p>
          </section>
          <section className={card}>
            <h3 className="text-lg font-semibold">Game badges</h3>
            {data?.crown && <p className="mt-1 text-sm text-slate-600">This week's crown: <strong className="font-semibold text-slate-900">{data.crown.name}</strong></p>}
            <ul className="mt-2 space-y-2.5 text-sm">
              {(data?.badges || []).map((b) => (
                <li key={b.key} className="flex items-start gap-2.5">
                  <FiAward className={`mt-0.5 h-4 w-4 shrink-0 ${b.earned ? "text-amber-700" : "text-slate-400"}`} aria-hidden="true" />
                  <span>
                    <strong className="font-semibold">{b.name}</strong>
                    <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${b.earned ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700"}`}>
                      {b.earned ? "Yours" : b.progress || "Not yet"}
                    </span>
                    <span className="block text-slate-600">{b.rule}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
