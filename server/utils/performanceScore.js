// Shared by the Performance page (routes/staffPerformance.js) and the weekly /
// monthly reports and badges (utils/staffBadges.js), so their numbers match.

// 🔥 FIXED: was an uncorrelated subquery that re-scanned the ENTIRE wallet_transactions
// table (no staff_id/date/reference_id filter) on every single usage — 18 uses per file,
// up to ~4 concurrent requests per page load. Cost grew with table size ("after some usage")
// until it starved the pg pool. Now a LATERAL join filtered to ONE reference_id per row,
// so Postgres can use an index seek instead of a full scan + sort each time.
// Requires: CREATE INDEX idx_wallet_tx_service_payment ON wallet_transactions
//   (reference_id, category, type, reference_type, created_at DESC)
//   WHERE category = 'Service Payment' AND type = 'credit' AND reference_type = 'payment';
export const paymentsLateralJoin = (seAlias = 'se') => `
  LEFT JOIN LATERAL (
    SELECT
      SUM(amount) AS amount,
      SUM(amount) AS received_amount,
      MAX(created_at) AS payment_date
    FROM (
      SELECT DISTINCT ON (COALESCE(NULLIF(correction_group_id::text, ''), id::text))
        amount, is_reversal, created_at
      FROM wallet_transactions
      WHERE reference_id = ${seAlias}.id
        AND category = 'Service Payment'
        AND type = 'credit'
        AND reference_type = 'payment'
      ORDER BY COALESCE(NULLIF(correction_group_id::text, ''), id::text), created_at DESC, is_reversal ASC
    ) lt
    WHERE (lt.is_reversal IS NULL OR lt.is_reversal = FALSE)
  ) p ON true
`;

/* One formula everywhere (matches the tooltip on the Performance page):
   service charges 50% (avg service charge per active day; SERVICE_CHARGE_FULL_MARKS_PER_DAY = full marks)
   + collection rate 30% + consistency 20%.
   (Used to be driven by revenue, which includes department fees that are not the staff's earning.) */
export const SERVICE_CHARGE_FULL_MARKS_PER_DAY = 600; // ₹ per active day that earns the full 50 points — tune to your centres
export const computeIncentiveScore = ({ collectionRate, avgDailyServiceCharge, activeDays, totalDays }) => {
  const collectionScore = Math.min(Math.max(Number(collectionRate) || 0, 0), 100);
  const chargeScore = Math.min(((Number(avgDailyServiceCharge) || 0) / SERVICE_CHARGE_FULL_MARKS_PER_DAY) * 100, 100);
  const consistencyScore = totalDays > 0 ? Math.min(((Number(activeDays) || 0) / totalDays) * 100, 100) : 0;
  return Math.round(chargeScore * 0.5 + collectionScore * 0.3 + consistencyScore * 0.2);
};
