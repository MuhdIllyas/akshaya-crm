// Small pieces shared by the game room's screens (LudoRoom.jsx, KallanGame.jsx).

export const myId = () => String(localStorage.getItem("id") || "");

export const REACTIONS = [
  { key: "nice", label: "Nice move" },
  { key: "ohno", label: "Oh no" },
  { key: "hurry", label: "Your turn!" },
  { key: "gg", label: "Good game" },
];
export const PLACE = ["1st", "2nd", "3rd", "4th", "5th", "6th"];

export const btn = "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-500/50 disabled:opacity-50";
export const btnPlain = `${btn} border border-slate-300 bg-white text-slate-900 hover:bg-slate-50`;
export const btnMain = `${btn} bg-navy-700 text-white hover:bg-navy-800`;
export const btnGo = `${btn} bg-amber-700 text-white hover:bg-amber-800`;
export const card = "rounded-2xl border border-slate-200 bg-white p-5";

export const GAME_NAMES = { ludo: "Ludo", kallan: "Kallan & Police" };
