// ludo.js
// The hidden Ludo game: live tables over the main Socket.IO connection.
//
// Nothing in the app's menus leads here. The client opens the game room when a
// signed-in staff member types "ludo" on an empty part of a page, and every
// event below is checked again on the server: staff logins only, and only when
// the centre's admin allows it (Settings → Game room: off / set hours / always).
//
// A game lives in this process's memory (lost if the server restarts). Only a
// finished game between real people is saved, for the leaderboard
// (migrations/2026-12-17-ludo.sql). The dice is always rolled here.
//
// A roll that leaves only one possible move is played automatically; a player
// picks a token only when there is a choice.
//
// Work comes first: a player who misses three turns in a row (or whose browser
// goes away) is marked "away" and skipped; they keep their seat and carry on
// when they come back. If every person at a table is away for 5 minutes the
// game is dropped without a result.
//
// The same tables also run the second game, Kallan & Police (a table's `kind`
// is "ludo" or "kallan"; rules in utils/kallanEngine.js). There a player's chit
// is secret, so each person at the table gets their own copy of the state.
//
// Wired in server.js:  registerLudo(socketServer)  and  attachLudo(socket)  for each staff socket.

import { randomInt } from "crypto";
import pool from "./db.js";
import { runWithTenant } from "./tenancy/context.js";
import { roomFor } from "./tenancy/io.js";
import { getSetting } from "./utils/orgSettings.js";
import * as Ludo from "./utils/ludoEngine.js";
import * as Kallan from "./utils/kallanEngine.js";

const ALLOWED_ROLES = ["staff", "supervisor", "admin", "superadmin"];
const TURN_MS = 20000;
const BOT_MS = 1100;
const AWAY_STEP_MS = 700;
const ABANDON_MS = 5 * 60 * 1000;
const FINISHED_KEEP_MS = 2 * 60 * 1000;
const MISSES_BEFORE_AWAY = 3;
const REACTIONS = ["nice", "ohno", "hurry", "gg"];
const LOBBY = "ludo:lobby";
const KINDS = ["ludo", "kallan"];
// Kallan & Police: a few seconds to look at your chit, 2 minutes for Police to point, 5 s to see every chit.
const DEAL_MS = 3500;
const GUESS_MS = 2 * 60 * 1000;
const COMPUTER_GUESS_MS = 2600;
const REVEAL_MS = 5000;

let server = null;
let nextTableId = 1;
const tables = new Map(); // "<org>|<table id>" → table
const seatOf = new Map(); // "<org>|<staff id>" → table id (the one table a person sits at)

class LudoError extends Error {}
const fail = (message) => { throw new LudoError(message); };

/* ---------------- who may play, and when ---------------- */

export const ACCESS_MODES = ["off", "hours", "always"];
export const DEFAULT_ACCESS = { mode: "always", from: "13:00", to: "14:00" };
const isHHMM = (v) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

export const cleanAccess = (raw) => ({
  mode: ACCESS_MODES.includes(raw?.mode) ? raw.mode : DEFAULT_ACCESS.mode,
  from: isHHMM(raw?.from) ? raw.from : DEFAULT_ACCESS.from,
  to: isHHMM(raw?.to) ? raw.to : DEFAULT_ACCESS.to,
});

const istClock = () =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());

const withinHours = (from, to, now = istClock()) => (from <= to ? now >= from && now < to : now >= from || now < to);

/** Must run inside the organization (runWithTenant). */
export async function ludoAccess(user) {
  const role = String(user?.role || "").toLowerCase();
  if (!user?.id || !ALLOWED_ROLES.includes(role)) return { allowed: false, mode: "off" };
  // A superadmin belongs to no centre, so no centre's switch applies to them.
  if (!user.centre_id) return { allowed: true, mode: "always" };
  const map = (await getSetting("ludo_access")) || {};
  const rule = cleanAccess(map[String(user.centre_id)]);
  const allowed = rule.mode === "always" || (rule.mode === "hours" && withinHours(rule.from, rule.to));
  return { allowed, ...rule };
}

/* ---------------- tables ---------------- */

const key = (org, id) => `${org.slug}|${id}`;
const tableRoom = (id) => `ludo:t:${id}`;
const emit = (org, room, event, data) => server?.to(roomFor(org, room)).emit(event, data);

const people = (t) => (t.game ? t.game.players : t.players);
const humans = (t) => people(t).filter((p) => !p.bot);

/** What one person may see of a table. In Kallan & Police only open chits and the viewer's own are shown. */
const view = (t, viewer = null) => ({
  id: t.id,
  kind: t.kind,
  name: t.name,
  hostId: t.hostId,
  size: t.size,
  practice: t.practice,
  status: t.status,
  players: people(t).map((p) => ({
    id: p.id, name: p.name, centre: p.centre, bot: !!p.bot,
    seat: p.seat ?? null, tokens: p.tokens ?? null, place: p.place ?? null,
    left: !!p.left, away: !!p.away, points: p.points ?? null,
    ...(t.kind === "kallan" ? kallanPlayer(t, p, viewer) : {}),
  })),
  ...(t.kind === "kallan" && t.game ? {
    round: t.game.round, phase: t.game.phase, guess: t.game.guess, gains: t.game.phase === "reveal" ? t.game.gains : null,
    target: Kallan.TARGET, lastGuess: t.lastGuess || null,
  } : {}),
  turn: t.game && !t.game.over ? (t.game.turn ?? null) : null,
  dice: t.game?.dice ?? null,
  legal: t.game?.legal ?? [],
  deadline: t.deadline || null,
  now: Date.now(), // the server's clock, so the countdown is right on a computer whose clock is off
  paused: !!t.paused,
  lastRoll: t.lastRoll || null,
  lastMove: t.lastMove || null,
  startedAt: t.startedAt || null,
});

function kallanPlayer(t, p, viewer) {
  const g = t.game;
  if (!g) return {};
  const i = g.players.indexOf(p);
  const chit = g.chits[i] || null;
  const open = g.over || g.phase === "reveal" || (g.phase === "guess" && (chit === "raja" || chit === "police"));
  return {
    total: p.total, catches: p.catches, tries: p.tries, escapes: p.escapes,
    chit: open || (viewer != null && String(p.id) === String(viewer)) ? chit : null,
  };
}

const summary = (t) => ({
  id: t.id, kind: t.kind, name: t.name, size: t.size, status: t.status, practice: t.practice,
  players: people(t).filter((p) => !p.left).map((p) => ({ id: p.id, name: p.name, bot: !!p.bot })),
  startedAt: t.startedAt || null,
});

const lobbyList = (org) =>
  [...tables.values()]
    .filter((t) => t.org.slug === org.slug && !t.practice && t.status !== "finished")
    .map(summary);

const pushLobby = (org) => emit(org, LOBBY, "ludo:tables", lobbyList(org));
function pushTable(t) {
  if (!server) return;
  const room = roomFor(t.org, tableRoom(t.id));
  if (t.kind !== "kallan") return server.to(room).emit("ludo:state", view(t));
  // Chits are secret: every socket at the table gets its own copy.
  for (const s of server.sockets.sockets.values()) {
    if (s.rooms.has(room)) s.emit("ludo:state", view(t, s.user?.id));
  }
}

function dropTable(t, reason) {
  clearTimeout(t.timer);
  clearTimeout(t.abandonTimer);
  tables.delete(key(t.org, t.id));
  people(t).forEach((p) => {
    if (!p.bot && seatOf.get(key(t.org, p.id)) === t.id) seatOf.delete(key(t.org, p.id));
  });
  if (reason) emit(t.org, tableRoom(t.id), "ludo:closed", { id: t.id, reason });
  pushLobby(t.org);
}

/* ---------------- playing ---------------- */

function startGame(t) {
  t.status = "playing";
  t.startedAt = new Date().toISOString();
  if (t.kind === "kallan") {
    // Chits need at least four hands: computer players fill the empty seats.
    for (let i = 1; t.players.length < Kallan.MIN_PLAYERS; i++) {
      if (!t.players.some((p) => p.id === `bot${i}`)) t.players.push({ id: `bot${i}`, name: `Computer ${i}`, centre: "", bot: true });
    }
    t.game = Kallan.newGame(t.players.map((p) => ({ ...p, away: false, misses: 0 })));
    t.guesses = 0;
    Kallan.deal(t.game, shuffle);
  } else {
    t.game = Ludo.newGame(t.players.map((p) => ({ ...p, away: false, misses: 0 })));
    t.rolls = 0;
    t.moves = 0;
  }
  schedule(t);
  pushTable(t);
  pushLobby(t.org);
}

function doRoll(t) {
  const g = t.game;
  const player = g.turn;
  const value = randomInt(1, 7);
  const r = Ludo.roll(g, value);
  if (!r.ok) return;
  t.lastRoll = { n: ++t.rolls, player, value, passed: r.passed, reason: r.reason || null };
  // Let the dice animation finish on screen before the next thing happens.
  schedule(t, 1100);
  pushTable(t);
}

function doMove(t, token) {
  const g = t.game;
  const r = Ludo.move(g, token);
  if (!r.ok) return;
  t.lastMove = { n: ++t.moves, player: r.player, token: r.token, from: r.from, to: r.to, captured: r.captured, home: r.reachedHome };
  if (g.over) finish(t);
  else schedule(t, 500);
  pushTable(t);
}

const shuffle = (list) => {
  for (let i = list.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
};

/** Nobody is at the table: stop the clock, and give up after a while. Returns true when paused. */
function pauseIfEmpty(t) {
  if (humans(t).filter((p) => !p.left && p.place === null).every((p) => p.away)) {
    t.paused = true;
    if (!t.abandonTimer) t.abandonTimer = setTimeout(() => dropTable(t, "abandoned"), ABANDON_MS);
    return true;
  }
  t.paused = false;
  clearTimeout(t.abandonTimer);
  t.abandonTimer = null;
  return false;
}

/* Kallan & Police: deal → (Raja calls Police) → Police points → every chit opens → next deal. */
function doGuess(t, target) {
  const g = t.game;
  const r = Kallan.guess(g, target);
  if (!r.ok) return;
  t.lastGuess = { n: ++t.guesses, round: g.round, police: r.police, target: r.target, kallan: r.kallan, caught: r.caught };
  if (g.over) finish(t);
  else schedule(t);
  pushTable(t);
}

function scheduleKallan(t) {
  const g = t.game;
  if (g.phase === "deal") {
    t.timer = setTimeout(() => { Kallan.openGuess(g); schedule(t); pushTable(t); }, DEAL_MS);
    return;
  }
  if (g.phase === "reveal") {
    t.timer = setTimeout(() => { Kallan.deal(g, shuffle); schedule(t); pushTable(t); }, REVEAL_MS);
    return;
  }
  const police = g.players[Kallan.policeIndex(g)];
  const guessFor = () => doGuess(t, Kallan.randomGuess(g, (n) => randomInt(0, n)));
  if (police.bot || police.left || police.away) {
    t.timer = setTimeout(guessFor, COMPUTER_GUESS_MS);
    return;
  }
  t.deadline = Date.now() + GUESS_MS;
  t.timer = setTimeout(() => {
    // Time ran out: a guess is made for them, and they count as away until they come back.
    police.misses = (police.misses || 0) + 1;
    police.away = true;
    guessFor();
  }, GUESS_MS);
}

/** Set up whatever has to happen next without anyone clicking: the turn clock, the computer, an away player. */
function schedule(t, settle = 0) {
  clearTimeout(t.timer);
  t.deadline = null;
  const g = t.game;
  if (!g || g.over) return;
  if (pauseIfEmpty(t)) return;
  if (t.kind === "kallan") return scheduleKallan(t);

  const cur = g.players[g.turn];
  const act = () => (g.dice === null ? doRoll(t) : doMove(t, Ludo.pickMove(g)));

  // Only one token can move: it moves by itself, nobody has to click. A player
  // picks only when there is a real choice (two tokens out, or a 6 that could
  // bring a new token out instead of moving one that is already out).
  if (g.dice !== null && g.legal.length === 1) {
    t.timer = setTimeout(() => doMove(t, g.legal[0]), Math.max(settle, 300));
    return;
  }

  if (cur.bot) {
    t.timer = setTimeout(act, BOT_MS + settle);
    return;
  }
  if (cur.away) {
    // Skipped: no roll at all, so an away player neither gains nor loses.
    t.timer = setTimeout(() => {
      if (g.dice === null) Ludo.pass(g); else doMove(t, Ludo.pickMove(g));
      if (!g.over) { schedule(t); pushTable(t); }
    }, AWAY_STEP_MS + settle);
    return;
  }
  t.deadline = Date.now() + TURN_MS + settle;
  t.timer = setTimeout(() => {
    cur.misses = (cur.misses || 0) + 1;
    if (cur.misses >= MISSES_BEFORE_AWAY) cur.away = true;
    if (g.dice === null) { Ludo.pass(g); schedule(t); pushTable(t); }
    else doMove(t, Ludo.pickMove(g));
  }, TURN_MS + settle);
}

function finish(t) {
  clearTimeout(t.timer);
  clearTimeout(t.abandonTimer);
  t.deadline = null;
  t.status = "finished";
  const g = t.game;
  const rules = t.kind === "kallan" ? Kallan : Ludo;
  g.players.forEach((p) => {
    p.points = t.practice ? 0 : rules.pointsFor(p.place, p.left);
  });
  pushLobby(t.org);
  t.timer = setTimeout(() => dropTable(t), FINISHED_KEEP_MS);
  if (t.practice || humans(t).length < 2) return;

  const winner = g.players[g.order[0]];
  runWithTenant(t.org, async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const saved = await client.query(
        `INSERT INTO ludo_games (centre_id, players, started_at, game) VALUES ($1, $2, $3, $4) RETURNING id`,
        [t.centreId || null, g.players.length, t.startedAt, t.kind]
      );
      for (const p of g.players) {
        if (p.bot) continue;
        if (t.kind === "kallan") {
          await client.query(
            `INSERT INTO ludo_results (game_id, staff_id, centre_id, place, points, left_early, game, score, catches, tries, escapes, royal_run)
             VALUES ($1, $2, $3, $4, $5, $6, 'kallan', $7, $8, $9, $10, $11)`,
            [saved.rows[0].id, p.id, p.centreId || null, p.place, p.points, !!p.left, p.total, p.catches, p.tries, p.escapes, p.bestRajaRun >= 3]
          );
          continue;
        }
        await client.query(
          `INSERT INTO ludo_results (game_id, staff_id, centre_id, place, points, tokens_home, left_early, clean_sweep)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [saved.rows[0].id, p.id, p.centreId || null, p.place, p.points, Ludo.tokensHome(p), !!p.left, p === winner && g.sweep && !p.left]
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("ludo.js: saving the result failed:", ["42P01", "42703"].includes(err.code) ? "run migrations/2026-12-17-ludo.sql and 2026-12-18-kallan.sql" : err.message);
    } finally {
      client.release();
    }
  });
}

/* ---------------- leaving ---------------- */

function leaveTable(org, staffId) {
  const id = seatOf.get(key(org, staffId));
  if (!id) return;
  seatOf.delete(key(org, staffId));
  const t = tables.get(key(org, id));
  if (!t) return;

  if (t.status === "waiting") {
    t.players = t.players.filter((p) => String(p.id) !== String(staffId));
    if (!t.players.length) return dropTable(t);
    if (String(t.hostId) === String(staffId)) t.hostId = t.players[0].id;
    pushTable(t);
    pushLobby(org);
    return;
  }
  if (t.status === "playing") {
    const idx = t.game.players.findIndex((p) => String(p.id) === String(staffId));
    if (idx < 0) return;
    if (t.kind === "kallan") {
      Kallan.leave(t.game, idx);
      const staying = humans(t).filter((p) => !p.left).length;
      if (!staying) return dropTable(t);
      // A game between colleagues ends when only one of them is left at the table.
      if (staying < 2 && humans(t).length >= 2) { Kallan.stop(t.game); finish(t); }
      else schedule(t);
      pushTable(t);
      pushLobby(org);
      return;
    }
    Ludo.leave(t.game, idx);
    if (t.game.over) finish(t);
    else if (!humans(t).some((p) => !p.left)) return dropTable(t);
    else schedule(t);
    pushTable(t);
    pushLobby(org);
    return;
  }
  // Finished: once every person has gone back to the game room the table can go.
  if (!humans(t).some((p) => seatOf.get(key(org, p.id)) === t.id)) dropTable(t);
}

const hasOtherSocket = (org, staffId, exceptId) =>
  [...server.sockets.sockets.values()].some(
    (s) => s.id !== exceptId && s.org?.slug === org.slug && String(s.user?.id) === String(staffId)
  );

/* ---------------- wiring ---------------- */

export function registerLudo(socketServer) {
  server = socketServer;
}

export function attachLudo(socket) {
  const org = socket.org;
  const user = socket.user;
  if (!org || !user?.id) return;
  const me = String(user.id);

  const myTable = () => {
    const id = seatOf.get(key(org, me));
    return id ? tables.get(key(org, id)) : null;
  };
  const myTurnTable = () => {
    const t = myTable();
    if (!t || t.status !== "playing" || t.kind !== "ludo") fail("You are not in a game");
    const cur = t.game.players[t.game.turn];
    if (String(cur.id) !== me) fail("It is not your turn");
    cur.misses = 0;
    cur.away = false;
    return t;
  };
  const whoAmI = async () => {
    const { rows } = await pool.query(
      `SELECT s.id, s.name, s.centre_id, c.name AS centre
         FROM staff s LEFT JOIN centres c ON c.id = s.centre_id
        WHERE s.id = $1`,
      [user.id]
    );
    if (!rows[0]) fail("Account not found");
    return { id: rows[0].id, name: rows[0].name, centreId: rows[0].centre_id, centre: rows[0].centre || "" };
  };

  const on = (event, handler) =>
    socket.on(event, (data, ack) =>
      runWithTenant(org, async () => {
        const reply = typeof ack === "function" ? ack : () => {};
        try {
          // Leaving always works, also after the centre's game hours have ended.
          if (!["ludo:close", "ludo:leave", "ludo:unwatch"].includes(event)) {
            const access = await ludoAccess(user);
            if (!access.allowed) return reply({ error: "closed", closed: true });
          }
          reply({ ok: true, ...((await handler(data || {})) || {}) });
        } catch (err) {
          if (!(err instanceof LudoError)) console.error(`ludo.js: ${event} failed:`, err.message);
          reply({ error: err instanceof LudoError ? err.message : "Something went wrong" });
        }
      })
    );

  on("ludo:open", async () => {
    socket.join(roomFor(org, LOBBY));
    const t = myTable();
    if (t) {
      socket.join(roomFor(org, tableRoom(t.id)));
      const p = people(t).find((x) => String(x.id) === me);
      if (p?.away) { p.away = false; p.misses = 0; if (t.status === "playing") schedule(t); pushTable(t); }
    }
    return { tables: lobbyList(org), table: t ? view(t, me) : null, turnSeconds: TURN_MS / 1000, guessSeconds: GUESS_MS / 1000 };
  });

  on("ludo:close", async () => {
    socket.leave(roomFor(org, LOBBY));
  });

  on("ludo:create", async ({ size, practice, kind }) => {
    if (myTable()) fail("Leave your current table first");
    const game = KINDS.includes(kind) ? kind : "ludo";
    const sizes = game === "kallan" ? [4, 5, 6] : [2, 3, 4];
    const seats = sizes.includes(Number(size)) ? Number(size) : sizes[0];
    const who = await whoAmI();
    const t = {
      id: nextTableId++, kind: game, org, hostId: who.id, centreId: who.centreId, size: seats, practice: !!practice,
      name: practice ? "Practice" : `${String(who.name).split(" ")[0]}'s table`,
      status: "waiting", players: [who], game: null,
    };
    tables.set(key(org, t.id), t);
    seatOf.set(key(org, me), t.id);
    socket.join(roomFor(org, tableRoom(t.id)));
    if (t.practice) {
      for (let i = 1; i < seats; i++) t.players.push({ id: `bot${i}`, name: `Computer ${seats > 2 ? i : ""}`.trim(), centre: "", bot: true });
      startGame(t);
    } else {
      pushLobby(org);
    }
    return { table: view(t, me) };
  });

  on("ludo:join", async ({ tableId }) => {
    if (myTable()) fail("Leave your current table first");
    const t = tables.get(key(org, Number(tableId)));
    if (!t || t.status !== "waiting") fail("That table has already started");
    if (t.players.length >= t.size) fail("That table is full");
    t.players.push(await whoAmI());
    seatOf.set(key(org, me), t.id);
    socket.join(roomFor(org, tableRoom(t.id)));
    if (t.players.length === t.size) startGame(t);
    else { pushTable(t); pushLobby(org); }
    return { table: view(t, me) };
  });

  on("ludo:start", async () => {
    const t = myTable();
    if (!t || t.status !== "waiting") fail("No table to start");
    if (String(t.hostId) !== me) fail("Only the person who opened the table can start it");
    if (t.players.length < 2) fail("Wait for one more player");
    startGame(t);
    return { table: view(t, me) };
  });

  on("ludo:watch", async ({ tableId }) => {
    const t = tables.get(key(org, Number(tableId)));
    if (!t) fail("That table has closed");
    socket.join(roomFor(org, tableRoom(t.id)));
    return { table: view(t, me) };
  });

  on("ludo:unwatch", async ({ tableId }) => {
    const t = myTable();
    if (!t || t.id !== Number(tableId)) socket.leave(roomFor(org, tableRoom(Number(tableId))));
  });

  on("ludo:leave", async () => {
    const t = myTable();
    if (t) socket.leave(roomFor(org, tableRoom(t.id)));
    leaveTable(org, me);
  });

  on("ludo:invite", async ({ staffId }) => {
    const t = myTable();
    if (!t || t.status !== "waiting") fail("Open a table first");
    if (!Number.isInteger(Number(staffId)) || String(staffId) === me) fail("Pick someone else");
    const from = people(t).find((p) => String(p.id) === me);
    emit(org, `user:${Number(staffId)}`, "ludo:invited", { tableId: t.id, tableName: t.name, from: from?.name || "A colleague" });
  });

  on("ludo:roll", async () => {
    const t = myTurnTable();
    if (t.game.dice !== null) fail("Move a token first");
    doRoll(t);
  });

  on("ludo:guess", async ({ target }) => {
    const t = myTable();
    if (!t || t.status !== "playing" || t.kind !== "kallan") fail("You are not in a game");
    const g = t.game;
    const police = g.players[Kallan.policeIndex(g)];
    if (String(police.id) !== me || g.phase !== "guess") fail("Only Police can point, after Raja calls");
    if (!Kallan.suspects(g).includes(Number(target))) fail("Point at someone who is not Raja");
    police.misses = 0;
    police.away = false;
    doGuess(t, Number(target));
  });

  on("ludo:move", async ({ token }) => {
    const t = myTurnTable();
    if (!t.game.legal.includes(Number(token))) fail("That token cannot move");
    doMove(t, Number(token));
  });

  on("ludo:back", async () => {
    const t = myTable();
    const p = t && t.status === "playing" && t.game.players.find((x) => String(x.id) === me);
    if (!p || !p.away) return;
    p.away = false;
    p.misses = 0;
    schedule(t);
    pushTable(t);
  });

  on("ludo:react", async ({ reaction }) => {
    const t = myTable();
    if (!t || !REACTIONS.includes(reaction)) return;
    emit(org, tableRoom(t.id), "ludo:reaction", { playerId: user.id, reaction, at: Date.now() });
  });

  socket.on("disconnect", () => {
    if (hasOtherSocket(org, me, socket.id)) return;
    const t = myTable();
    if (!t) return;
    if (t.status === "playing") {
      const p = t.game.players.find((x) => String(x.id) === me);
      if (p && !p.left && p.place === null) {
        p.away = true;
        schedule(t);
        pushTable(t);
      }
    } else {
      leaveTable(org, me);
    }
  });
}
