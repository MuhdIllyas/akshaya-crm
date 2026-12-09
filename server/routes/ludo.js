/* The hidden Ludo game: everything that is not live play (that is server/ludo.js).
   Mounted at /api/games/ludo. Tables: migrations/2026-12-17-ludo.sql

     GET /access        may I open the game room right now?            (any staff login)
     GET /leaderboard   ?period=week|month|all &game=ludo|kallan|both  + my record and badges (any staff login, when allowed)
     GET /settings      the centre's switch: off / set hours / always  (admin; superadmin with ?centre_id)
     PUT /settings      { mode, from, to }
     GET /summary       last 30 days at the centre: games, by hour, by person (admin; superadmin with ?centre_id) */

import express from "express";
import { authMiddleware } from "./staff.js";
import pool from "../db.js";
import { getSetting, setSetting } from "../utils/orgSettings.js";
import { ludoAccess, cleanAccess, ACCESS_MODES } from "../ludo.js";

const router = express.Router();
const ANY_STAFF = ["staff", "supervisor", "admin", "superadmin"];
const IST = `AT TIME ZONE 'Asia/Kolkata'`;
const noTable = (err) => err.code === "42P01" || err.code === "42703"; // a table or column from a migration not run yet

router.get("/access", authMiddleware(ANY_STAFF), async (req, res) => {
  try {
    res.json(await ludoAccess(req.user));
  } catch (err) {
    console.error("ludo access error:", err.message);
    res.json({ allowed: false, mode: "off" });
  }
});

/* ---------------- leaderboard ---------------- */

const PERIOD_START = {
  week: `date_trunc('week', now() ${IST})`,
  month: `date_trunc('month', now() ${IST})`,
  all: `'-infinity'::timestamp`,
};

const GAMES = ["ludo", "kallan", "both"];
const BADGES = {
  ludo: [
    { key: "crown", name: "Ludo crown", kind: "crown", rule: "Top of last week. Passed on every Monday." },
    { key: "first_win", name: "First win", kind: "milestone", rule: "Win a game." },
    { key: "games_25", name: "25 games", kind: "milestone", rule: "Play 25 games." },
    { key: "clean_sweep", name: "Clean sweep", kind: "milestone", rule: "Get all four tokens home before anyone else gets one." },
  ],
  kallan: [
    { key: "crown", name: "Kallan & Police crown", kind: "crown", rule: "Top of last week. Passed on every Monday." },
    { key: "first_win", name: "First win", kind: "milestone", rule: "Win a game." },
    { key: "sharp_eye", name: "Sharp eye", kind: "milestone", rule: "Catch Kallan 10 times as Police." },
    { key: "master_thief", name: "Master thief", kind: "milestone", rule: "Get away 10 times as Kallan." },
    { key: "royal_run", name: "Royal run", kind: "milestone", rule: "Be Raja three rounds in a row." },
  ],
};
BADGES.both = [
  { key: "crown", name: "Game room crown", kind: "crown", rule: "Top of last week across both games. Passed on every Monday." },
  { key: "first_win", name: "First win", kind: "milestone", rule: "Win a game of either kind." },
  { key: "games_25", name: "25 games", kind: "milestone", rule: "Play 25 games." },
];

router.get("/leaderboard", authMiddleware(ANY_STAFF), async (req, res) => {
  const period = PERIOD_START[req.query.period] ? req.query.period : "week";
  const game = GAMES.includes(req.query.game) ? req.query.game : "ludo";
  // Only this game's rows ("both" adds the two together). Literal values, never from the request.
  const only = game === "both" ? "TRUE" : `r.game = '${game}'`;
  const badges = BADGES[game];
  try {
    if (!(await ludoAccess(req.user)).allowed) return res.status(403).json({ error: "closed" });

    const board = await pool.query(
      `SELECT r.staff_id, s.name, COALESCE(c.name, '') AS centre,
              COUNT(*)::int AS played,
              COUNT(*) FILTER (WHERE r.place = 1 AND NOT r.left_early)::int AS won,
              COALESCE(SUM(r.points), 0)::int AS points,
              COALESCE(SUM(r.tokens_home), 0)::int AS tokens_home,
              COALESCE(SUM(r.catches), 0)::int AS catches,
              COALESCE(SUM(r.tries), 0)::int AS tries,
              COALESCE(SUM(r.escapes), 0)::int AS escapes
         FROM ludo_results r
         JOIN staff s ON s.id = r.staff_id
         LEFT JOIN centres c ON c.id = s.centre_id
        WHERE r.finished_at ${IST} >= ${PERIOD_START[period]} AND ${only}
        GROUP BY r.staff_id, s.name, c.name
        ORDER BY points DESC, won DESC, played ASC, s.name
        LIMIT 50`
    );

    const mine = await pool.query(
      `SELECT COUNT(*)::int AS played,
              COUNT(*) FILTER (WHERE r.place = 1 AND NOT r.left_early)::int AS won,
              COALESCE(SUM(r.points), 0)::int AS points,
              COALESCE(BOOL_OR(r.clean_sweep), FALSE) AS clean_sweep,
              COALESCE(BOOL_OR(r.royal_run), FALSE) AS royal_run,
              COALESCE(SUM(r.catches), 0)::int AS catches,
              COALESCE(SUM(r.escapes), 0)::int AS escapes
         FROM ludo_results r WHERE r.staff_id = $1 AND ${only}`,
      [req.user.id]
    );

    // Last finished week (Monday to Sunday): whoever topped it holds the crown this week.
    const crown = await pool.query(
      `SELECT r.staff_id, s.name, SUM(r.points)::int AS points
         FROM ludo_results r JOIN staff s ON s.id = r.staff_id
        WHERE r.finished_at ${IST} >= date_trunc('week', now() ${IST}) - INTERVAL '7 days'
          AND r.finished_at ${IST} <  date_trunc('week', now() ${IST})
          AND ${only}
        GROUP BY r.staff_id, s.name
       HAVING SUM(r.points) > 0
        ORDER BY points DESC, COUNT(*) FILTER (WHERE r.place = 1) DESC, s.name
        LIMIT 1`
    );

    const me = mine.rows[0];
    const holder = crown.rows[0] || null;
    const earned = {
      crown: !!holder && Number(holder.staff_id) === Number(req.user.id),
      first_win: me.won > 0,
      games_25: me.played >= 25,
      clean_sweep: me.clean_sweep,
      sharp_eye: me.catches >= 10,
      master_thief: me.escapes >= 10,
      royal_run: me.royal_run,
    };
    const progress = (key) => {
      if (earned[key]) return null;
      if (key === "games_25") return `${me.played} of 25`;
      if (key === "sharp_eye") return `${me.catches} of 10`;
      if (key === "master_thief") return `${me.escapes} of 10`;
      return null;
    };
    res.json({
      period,
      game,
      rows: board.rows.map((r, i) => ({ ...r, rank: i + 1, me: Number(r.staff_id) === Number(req.user.id) })),
      me: { played: me.played, won: me.won, points: me.points },
      crown: holder ? { staff_id: holder.staff_id, name: holder.name } : null,
      badges: badges.map((b) => ({ ...b, earned: earned[b.key], progress: progress(b.key) })),
    });
  } catch (err) {
    if (noTable(err)) {
      return res.json({ period, game, rows: [], me: { played: 0, won: 0, points: 0 }, crown: null, badges: badges.map((b) => ({ ...b, earned: false, progress: null })) });
    }
    console.error("ludo leaderboard error:", err.message);
    res.status(500).json({ error: "Failed to load the leaderboard" });
  }
});

/* ---------------- the admin's switch ---------------- */

const centreFor = (req) =>
  Number(req.user.role === "superadmin" ? (req.body?.centre_id ?? req.query.centre_id ?? req.user.centre_id) : req.user.centre_id) || null;

router.get("/settings", authMiddleware(["admin", "superadmin"]), async (req, res) => {
  try {
    const centreId = centreFor(req);
    const map = (await getSetting("ludo_access")) || {};
    res.json({ centre_id: centreId, ...cleanAccess(centreId ? map[String(centreId)] : null) });
  } catch (err) {
    console.error("ludo settings error:", err.message);
    res.status(500).json({ error: "Failed to load the setting" });
  }
});

router.put("/settings", authMiddleware(["admin", "superadmin"]), async (req, res) => {
  const centreId = centreFor(req);
  if (!centreId) return res.status(400).json({ error: "centre_id is required" });
  if (!ACCESS_MODES.includes(req.body?.mode)) return res.status(400).json({ error: "mode must be off, hours or always" });
  const rule = cleanAccess(req.body);
  if (rule.mode === "hours" && rule.from === rule.to) return res.status(400).json({ error: "The two times must be different" });
  try {
    const map = { ...((await getSetting("ludo_access")) || {}) };
    map[String(centreId)] = rule;
    await setSetting("ludo_access", map, req.user.id);
    res.json({ centre_id: centreId, ...rule });
  } catch (err) {
    console.error("save ludo settings error:", err.message);
    res.status(500).json({ error: "Failed to save" });
  }
});

router.get("/summary", authMiddleware(["admin", "superadmin"]), async (req, res) => {
  const centreId = centreFor(req);
  if (!centreId) return res.status(400).json({ error: "centre_id is required" });
  try {
    const where = `r.centre_id = $1 AND r.finished_at >= now() - INTERVAL '30 days'`;
    const [total, hours, staff] = await Promise.all([
      pool.query(`SELECT COUNT(DISTINCT r.game_id)::int AS games, COUNT(DISTINCT r.staff_id)::int AS players FROM ludo_results r WHERE ${where}`, [centreId]),
      pool.query(
        `SELECT EXTRACT(HOUR FROM r.finished_at ${IST})::int AS hour, COUNT(DISTINCT r.game_id)::int AS games
           FROM ludo_results r WHERE ${where} GROUP BY 1 ORDER BY 1`,
        [centreId]
      ),
      pool.query(
        `SELECT s.name, COUNT(*)::int AS played, MAX(r.finished_at) AS last_played
           FROM ludo_results r JOIN staff s ON s.id = r.staff_id
          WHERE ${where} GROUP BY s.name ORDER BY played DESC, s.name`,
        [centreId]
      ),
    ]);
    res.json({ days: 30, ...total.rows[0], by_hour: hours.rows, by_staff: staff.rows });
  } catch (err) {
    if (noTable(err)) return res.json({ days: 30, games: 0, players: 0, by_hour: [], by_staff: [] });
    console.error("ludo summary error:", err.message);
    res.status(500).json({ error: "Failed to load the summary" });
  }
});

export default router;
