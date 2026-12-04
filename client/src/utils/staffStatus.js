// Staff employment status: "Active", "On Leave" or "Terminated".
// Only Active staff can sign in, and only they are offered in pickers
// (assign to, reports to, wallet owner…). Past records still show everyone.
// A missing status counts as Active (older rows).

export const isActiveStaff = (s) => !s?.status || String(s.status).trim().toLowerCase() === "active";

/** Active staff, plus `keepId` (the current value of a form) so an existing choice still shows. */
export const activeStaffOptions = (list, keepId = null) =>
  (Array.isArray(list) ? list : []).filter(
    (s) => isActiveStaff(s) || (keepId != null && keepId !== "" && String(s.id) === String(keepId))
  );
