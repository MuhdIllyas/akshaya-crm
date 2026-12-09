// Rules of the hidden Ludo game. Pure functions on a plain game object: no
// sockets, no database, no timers (those live in server/ludo.js).
//
// A token's position `p`:
//   -1        in the yard
//   0 … 50    on the shared track, counted from its own start square
//   51 … 55   in its own home lane
//   56        home
// Seat s starts at track square s * 13, so a token's shared square is
// (s * 13 + p) % 52. Safe squares: the four start squares and the four stars.
//
// House rules:
//   - a 6 brings a token out of the yard, and gives another roll
//   - sending a token back, or getting one home, gives another roll
//   - three 6s in a row lose the turn
//   - home needs the exact number
//   - on a star or a start square nobody is sent back; anywhere else every
//     opponent token on the square goes back to its yard (no blocks)

export const TRACK = 52;
export const HOME = 56;
export const LAST_TRACK = 50;
export const SAFE_SQUARES = [0, 8, 13, 21, 26, 34, 39, 47];
export const POINTS = [5, 3, 1, 0]; // by place
export const SEATS_FOR = { 2: [0, 2], 3: [0, 1, 2], 4: [0, 1, 2, 3] };

export const squareOf = (seat, p) => (p >= 0 && p <= LAST_TRACK ? (seat * 13 + p) % TRACK : null);
export const isSafe = (square) => SAFE_SQUARES.includes(square);

/** players: [{ id, name, ... }] in joining order; they are spread over the seats. */
export function newGame(players) {
  const seats = SEATS_FOR[players.length];
  if (!seats) throw new Error("Ludo needs 2 to 4 players");
  return {
    players: players.map((pl, i) => ({ ...pl, seat: seats[i], tokens: [-1, -1, -1, -1], place: null, left: false })),
    turn: 0, // index into players
    dice: null,
    sixes: 0,
    legal: [],
    order: [], // player indexes in finishing order
    over: false,
    sweep: false,
  };
}

const active = (pl) => !pl.left && pl.place === null;
export const tokensHome = (pl) => pl.tokens.filter((p) => p === HOME).length;

export function legalMoves(game, playerIndex, dice) {
  const pl = game.players[playerIndex];
  const out = [];
  pl.tokens.forEach((p, t) => {
    if (p === HOME) return;
    if (p === -1) { if (dice === 6) out.push(t); return; }
    if (p + dice <= HOME) out.push(t);
  });
  // Two tokens on the same square move the same way: offer only one of them.
  const seen = new Set();
  return out.filter((t) => {
    const p = pl.tokens[t];
    if (seen.has(p)) return false;
    seen.add(p);
    return true;
  });
}

function nextTurn(game) {
  game.dice = null;
  game.legal = [];
  game.sixes = 0;
  const n = game.players.length;
  for (let i = 1; i <= n; i++) {
    const idx = (game.turn + i) % n;
    if (active(game.players[idx])) { game.turn = idx; return; }
  }
}

function finishIfDecided(game) {
  const still = game.players.map((pl, i) => (active(pl) ? i : -1)).filter((i) => i >= 0);
  if (still.length > 1) return;
  // The last one still playing takes the next place; people who left come last.
  still.forEach((i) => game.order.push(i));
  const left = game.players.map((pl, i) => (pl.left ? i : -1)).filter((i) => i >= 0 && !game.order.includes(i));
  // Those who left later (more tokens home, further along) rank above those who left with less.
  left.sort((a, b) => progress(game.players[b]) - progress(game.players[a]));
  game.order.push(...left);
  game.order.forEach((i, place) => { game.players[i].place = place + 1; });
  game.over = true;
  game.dice = null;
  game.legal = [];
}

const progress = (pl) => pl.tokens.reduce((sum, p) => sum + (p < 0 ? 0 : p + 1), 0);

/** Roll for the player whose turn it is. `value` is given by the caller (1–6). */
export function roll(game, value) {
  if (game.over || game.dice !== null) return { ok: false };
  const idx = game.turn;
  game.dice = value;
  game.sixes = value === 6 ? game.sixes + 1 : 0;
  if (game.sixes === 3) {
    nextTurn(game);
    return { ok: true, value, passed: true, reason: "three_sixes" };
  }
  game.legal = legalMoves(game, idx, value);
  if (!game.legal.length) {
    nextTurn(game);
    return { ok: true, value, passed: true, reason: "no_move" };
  }
  return { ok: true, value, passed: false };
}

/** Move token `t` of the player whose turn it is by the rolled number. */
export function move(game, t) {
  if (game.over || game.dice === null || !game.legal.includes(t)) return { ok: false };
  const idx = game.turn;
  const pl = game.players[idx];
  const dice = game.dice;
  const from = pl.tokens[t];
  const to = from === -1 ? 0 : from + dice;
  pl.tokens[t] = to;

  const captured = [];
  const square = squareOf(pl.seat, to);
  if (square !== null && !isSafe(square)) {
    game.players.forEach((other, oi) => {
      if (oi === idx || !active(other)) return;
      other.tokens.forEach((p, ot) => {
        if (squareOf(other.seat, p) === square) {
          other.tokens[ot] = -1;
          captured.push({ player: oi, token: ot });
        }
      });
    });
  }

  const reachedHome = to === HOME;
  let finished = false;
  if (reachedHome && tokensHome(pl) === 4) {
    finished = true;
    if (!game.order.length) game.sweep = game.players.every((o, oi) => oi === idx || tokensHome(o) === 0);
    game.order.push(idx);
    pl.place = game.order.length;
    finishIfDecided(game);
  }

  const again = !finished && (dice === 6 || captured.length > 0 || reachedHome);
  if (!game.over) {
    if (again) { game.dice = null; game.legal = []; }
    else nextTurn(game);
  }
  return { ok: true, player: idx, token: t, from, to, captured, reachedHome, finished, again };
}

/** The player whose turn it is does nothing (timed out before rolling). */
export function pass(game) {
  if (game.over) return;
  nextTurn(game);
}

/** A player leaves the table for good: their tokens come off the board. */
export function leave(game, playerIndex) {
  const pl = game.players[playerIndex];
  if (game.over || pl.left || pl.place !== null) return;
  pl.left = true;
  const wasTurn = game.turn === playerIndex;
  finishIfDecided(game);
  if (!game.over && wasTurn) nextTurn(game);
}

/** A sensible move for the computer (and for a player who ran out of time). */
export function pickMove(game) {
  const idx = game.turn;
  const pl = game.players[idx];
  const dice = game.dice;
  let best = game.legal[0];
  let bestScore = -Infinity;
  for (const t of game.legal) {
    const from = pl.tokens[t];
    const to = from === -1 ? 0 : from + dice;
    const square = squareOf(pl.seat, to);
    let score = to;
    if (to === HOME) score += 200;
    if (from === -1) score += 60;
    if (square !== null && !isSafe(square)) {
      const hits = game.players.some((o, oi) => oi !== idx && active(o) && o.tokens.some((p) => squareOf(o.seat, p) === square));
      if (hits) score += 150;
    }
    if (square !== null && isSafe(square)) score += 25;
    if (to > LAST_TRACK && from <= LAST_TRACK) score += 40;
    if (score > bestScore) { bestScore = score; best = t; }
  }
  return best;
}

export const pointsFor = (place, leftEarly) => (leftEarly ? 0 : POINTS[place - 1] ?? 0);
