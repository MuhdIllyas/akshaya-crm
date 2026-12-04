-- Re-rank the saved weekly / monthly staff reports with a tie-break.
--
-- The score tops out easily, so many staff tied on it and every one of them was
-- shown as #1. Equal scores are now split by service charge, then by collection
-- rate (same order as rankRows in server/utils/staffBadges.js). Only the rank
-- changes; figures and badges stay as they were. Safe to run more than once.

UPDATE staff_period_stats ps
   SET rank = x.new_rank
  FROM (
    SELECT staff_id, period_type, period_start,
           RANK() OVER (
             PARTITION BY centre_id, period_type, period_start
             ORDER BY COALESCE((metrics->>'score')::numeric, 0) DESC,
                      COALESCE((metrics->>'service_charge')::numeric, 0) DESC,
                      COALESCE((metrics->>'collection_rate')::numeric, 0) DESC
           ) AS new_rank
      FROM staff_period_stats
     WHERE ranked
  ) x
 WHERE ps.staff_id = x.staff_id
   AND ps.period_type = x.period_type
   AND ps.period_start = x.period_start
   AND ps.rank IS DISTINCT FROM x.new_rank;
