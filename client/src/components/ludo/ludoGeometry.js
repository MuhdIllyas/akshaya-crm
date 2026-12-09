// Where things sit on the 15 × 15 Ludo board. Everything is in cell units:
// the centre of the cell in row r, column c is { x: c + 0.5, y: r + 0.5 }.
// Token positions (p) follow server/utils/ludoEngine.js.

// Seat 0 top-left, then clockwise: 1 top-right, 2 bottom-right, 3 bottom-left.
// Dark / light alternate so the four are told apart without relying on hue alone.
export const SEAT_COLOURS = [
  { name: "Blue", fill: "#1e40af", tint: "#c7d5f7", ink: "#ffffff" },
  { name: "Amber", fill: "#f59e0b", tint: "#fde6b5", ink: "#0a192f" },
  { name: "Rose", fill: "#be185d", tint: "#f5c6dc", ink: "#ffffff" },
  { name: "Teal", fill: "#14b8a6", tint: "#bfeee8", ink: "#0a192f" },
];

// The 52 shared squares, clockwise from seat 0's start square: [row, col].
const run = (from, to, fixed, rowFixed) => {
  const out = [];
  const step = from <= to ? 1 : -1;
  for (let v = from; v !== to + step; v += step) out.push(rowFixed ? [fixed, v] : [v, fixed]);
  return out;
};
export const TRACK = [
  ...run(1, 5, 6, true), // row 6, columns 1–5
  ...run(5, 0, 6, false), // up column 6
  [0, 7],
  [0, 8],
  ...run(1, 5, 8, false), // down column 8
  ...run(9, 14, 6, true), // row 6, columns 9–14
  [7, 14],
  [8, 14],
  ...run(13, 9, 8, true), // row 8, right to left
  ...run(9, 14, 8, false), // down column 8
  [14, 7],
  [14, 6],
  ...run(13, 9, 6, false), // up column 6
  ...run(5, 0, 8, true), // row 8, right to left
  [7, 0],
  [6, 0],
];

export const START_SQUARES = [0, 13, 26, 39];
export const STAR_SQUARES = [8, 21, 34, 47];

// The five home-lane cells of each seat, from the track inwards.
export const HOME_LANES = [
  run(1, 5, 7, true),
  run(1, 5, 7, false),
  run(13, 9, 7, true),
  run(13, 9, 7, false),
];

const YARD_ORIGIN = [[0, 0], [0, 9], [9, 9], [9, 0]]; // [row, col] of each 6 × 6 yard
const YARD_SPOTS = [[1.9, 1.9], [1.9, 4.1], [4.1, 1.9], [4.1, 4.1]];
const HOME_SPOT = [[7.5, 6.4], [6.4, 7.5], [7.5, 8.6], [8.6, 7.5]]; // [y, x] inside each triangle

export const yardOrigin = (seat) => ({ x: YARD_ORIGIN[seat][1], y: YARD_ORIGIN[seat][0] });
export const yardSpot = (seat, token) => ({
  x: YARD_ORIGIN[seat][1] + YARD_SPOTS[token][1],
  y: YARD_ORIGIN[seat][0] + YARD_SPOTS[token][0],
});

const centre = ([r, c]) => ({ x: c + 0.5, y: r + 0.5 });

/** Where token `token` of `seat` is drawn when it is at position `p`. */
export function tokenXY(seat, token, p) {
  if (p < 0) return yardSpot(seat, token);
  if (p <= 50) return centre(TRACK[(seat * 13 + p) % 52]);
  if (p <= 55) return centre(HOME_LANES[seat][p - 51]);
  // Home: the four sit side by side in the seat's triangle.
  const [y, x] = HOME_SPOT[seat];
  const spread = (token - 1.5) * 0.36;
  return seat % 2 === 0 ? { x, y: y + spread } : { x: x + spread, y };
}

export const DICE_PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
