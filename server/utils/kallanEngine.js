// Rules of the hidden Kallan & Police chit game. Pure functions on a plain game
// object: no sockets, no database, no timers (those live in server/ludo.js,
// which runs the tables for both games).
//
// Every round each player gets one chit. Raja opens first and calls Police;
// Police then points at one of the others. Caught Kallan: everyone scores their
// chit. Wrong person: Police and Kallan swap (Kallan gets 500, Police 0).
// The first total to reach 5000 at the end of a round wins.
//
// 4 players: Raja, Manthri, Police, Kallan. 5 add Judge, 6 add Vakkeel.
// Judge and Vakkeel only hold points.

export const TARGET = 5000;
export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 6;
export const CHIT_POINTS = { raja: 1000, manthri: 800, judge: 700, vakkeel: 600, police: 500, kallan: 0 };
const CHITS_FOR = {
  4: ["raja", "manthri", "police", "kallan"],
  5: ["raja", "manthri", "judge", "police", "kallan"],
  6: ["raja", "manthri", "judge", "vakkeel", "police", "kallan"],
};
export const POINTS = [5, 3, 1, 0]; // leaderboard points by place

/** players: [{ id, name, ... }] in seat order, 4 to 6 of them. */
export function newGame(players) {
  if (!CHITS_FOR[players.length]) throw new Error("Kallan & Police needs 4 to 6 players");
  return {
    players: players.map((pl) => ({
      ...pl, total: 0, place: null, left: false,
      catches: 0, tries: 0, escapes: 0, rajaRun: 0, bestRajaRun: 0,
    })),
    round: 0,
    chits: [], // chits[i] = chit of player i this round
    phase: "deal", // deal → guess → reveal
    guess: null, // { by, target, caught }
    gains: null, // points each player got this round
    order: [],
    over: false,
  };
}

export const indexOf = (game, chit) => game.chits.indexOf(chit);
export const policeIndex = (game) => indexOf(game, "police");
export const rajaIndex = (game) => indexOf(game, "raja");

/** Deal a new round. `shuffle` takes an array and returns it shuffled (the server's random source). */
export function deal(game, shuffle) {
  game.round += 1;
  game.chits = shuffle(CHITS_FOR[game.players.length].slice());
  game.phase = "deal";
  game.guess = null;
  game.gains = null;
  game.players.forEach((pl, i) => {
    if (game.chits[i] === "raja") { pl.rajaRun += 1; pl.bestRajaRun = Math.max(pl.bestRajaRun, pl.rajaRun); }
    else pl.rajaRun = 0;
  });
}

/** Raja has shown his chit and called Police: Police may now point. */
export function openGuess(game) {
  if (game.phase === "deal") game.phase = "guess";
}

/** Whom Police may point at: everyone but Raja and Police. */
export const suspects = (game) =>
  game.players.map((_, i) => i).filter((i) => game.chits[i] !== "raja" && game.chits[i] !== "police");

export function guess(game, target) {
  if (game.over || game.phase !== "guess") return { ok: false, reason: "not_now" };
  if (!suspects(game).includes(target)) return { ok: false, reason: "not_a_suspect" };
  const police = policeIndex(game);
  const kallan = indexOf(game, "kallan");
  const caught = target === kallan;
  game.gains = game.chits.map((c) => CHIT_POINTS[c]);
  if (!caught) { game.gains[police] = 0; game.gains[kallan] = CHIT_POINTS.police; }
  game.players.forEach((pl, i) => { pl.total += game.gains[i]; });
  const pp = game.players[police];
  pp.tries += 1;
  if (caught) pp.catches += 1; else game.players[kallan].escapes += 1;
  game.guess = { by: police, target, caught };
  game.phase = "reveal";
  if (game.players.some((pl) => !pl.left && pl.total >= TARGET)) end(game);
  return { ok: true, caught, police, kallan, target };
}

/** A random suspect: for the computer, an away Police or a Police whose time ran out. */
export const randomGuess = (game, pick) => {
  const s = suspects(game);
  return s[pick(s.length)];
};

/** Places by total; anyone who left comes last. */
function end(game) {
  const idx = game.players.map((_, i) => i);
  const rank = (i) => [game.players[i].left ? 1 : 0, -game.players[i].total, -game.players[i].catches, i];
  idx.sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    for (let k = 0; k < ra.length; k++) if (ra[k] !== rb[k]) return ra[k] - rb[k];
    return 0;
  });
  game.order = idx;
  idx.forEach((i, n) => { game.players[i].place = n + 1; });
  game.over = true;
}

/** A player walks away mid-game: the seat plays on by itself (random guesses), they get no points. */
export function leave(game, playerIndex) {
  game.players[playerIndex].left = true;
}

/** End the game now (fewer than two people left at the table). */
export function stop(game) {
  if (!game.over) end(game);
}

export const pointsFor = (place, leftEarly) => (leftEarly ? 0 : POINTS[place - 1] ?? 0);
