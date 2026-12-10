import { useEffect } from "react";
import { warmLocation, markLocationAllowed, locationAllowedBefore } from "/src/utils/attendanceLocation";
import { getMyAttendanceRule } from "/src/services/salaryService";

/* For a screen with a punch button: when the centre needs GPS attendance, start the
   phone's GPS as the screen comes to the front, so a tap on Punch goes through at once.
   It runs for WARM_MS and starts again each time the screen comes back to the front,
   so a phone left on this screen all day does not keep its GPS on.
   It never makes the phone ask for location permission: it only starts once location
   was allowed before (the browser says so, or a punch here already used it). */
const WARM_MS = 2 * 60 * 1000;

export default function useWarmLocation(enabled = true) {
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    let stop = null;
    let timer = null;
    let ruleOn = false;

    const end = () => {
      clearTimeout(timer);
      timer = null;
      if (stop) { stop(); stop = null; }
    };
    const begin = async () => {
      if (!alive || !ruleOn || document.visibilityState === "hidden" || stop) return;
      if (!(await locationAllowedBefore()) || !alive || stop) return;
      stop = warmLocation();
      timer = setTimeout(end, WARM_MS);
    };
    const onVisible = () => (document.visibilityState === "hidden" ? end() : begin());

    getMyAttendanceRule().then((rule) => {
      ruleOn = !!rule?.required;
      begin();
    });
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
      end();
    };
  }, [enabled]);
}

export { markLocationAllowed };
