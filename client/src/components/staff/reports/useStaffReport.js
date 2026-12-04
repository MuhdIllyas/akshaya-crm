import { useEffect, useState } from "react";
import { fetchStaffReport } from "../badges/badgeStore";

/** One finished week / month report: { loading, report, error }. */
export const useStaffReport = ({ type, start, staffId }) => {
  const [state, setState] = useState({ loading: true, report: null, error: null });
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fetchStaffReport({ type, start, staffId })
      .then((report) => alive && setState({ loading: false, report, error: null }))
      .catch(() => alive && setState({ loading: false, report: null, error: "Couldn't load the report. Try again in a moment." }));
    return () => { alive = false; };
  }, [type, start, staffId]);
  return state;
};
