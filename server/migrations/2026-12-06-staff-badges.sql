-- Weekly / monthly staff reports and badges (see server/utils/staffBadges.js).
--
-- staff_period_stats: every staff member's figures for one finished week or month,
-- saved once so a report never changes afterwards. One row per staff per period.
-- staff_badge_awards: the badges handed out for that period.
-- staff_badge_runs: marks a centre's period as worked out (also when nobody won anything).

CREATE TABLE IF NOT EXISTS staff_badge_runs (
  centre_id    INTEGER     NOT NULL,          -- 0 = staff with no centre
  period_type  VARCHAR(5)  NOT NULL CHECK (period_type IN ('week', 'month')),
  period_start DATE        NOT NULL,
  period_end   DATE        NOT NULL,
  computed_at  TIMESTAMP   NOT NULL DEFAULT NOW(),
  PRIMARY KEY (centre_id, period_type, period_start)
);

CREATE TABLE IF NOT EXISTS staff_period_stats (
  staff_id     INTEGER     NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  centre_id    INTEGER     NOT NULL,
  period_type  VARCHAR(5)  NOT NULL CHECK (period_type IN ('week', 'month')),
  period_start DATE        NOT NULL,
  period_end   DATE        NOT NULL,
  ranked       BOOLEAN     NOT NULL DEFAULT TRUE,   -- false = sat the period out (no work, no attendance)
  rank         INTEGER,                              -- place in the centre by performance score
  metrics      JSONB       NOT NULL,
  created_at   TIMESTAMP   NOT NULL DEFAULT NOW(),
  PRIMARY KEY (staff_id, period_type, period_start)
);
CREATE INDEX IF NOT EXISTS idx_staff_period_stats_centre
  ON staff_period_stats (centre_id, period_type, period_start);

CREATE TABLE IF NOT EXISTS staff_badge_awards (
  id           SERIAL PRIMARY KEY,
  staff_id     INTEGER     NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  centre_id    INTEGER     NOT NULL,
  badge_key    VARCHAR(40) NOT NULL,
  kind         VARCHAR(10) NOT NULL CHECK (kind IN ('crown', 'milestone')),
  period_type  VARCHAR(5)  NOT NULL CHECK (period_type IN ('week', 'month')),
  period_start DATE        NOT NULL,
  period_end   DATE        NOT NULL,
  value        NUMERIC,
  detail       TEXT,                                 -- e.g. "62 customers"
  created_at   TIMESTAMP   NOT NULL DEFAULT NOW(),
  UNIQUE (staff_id, badge_key, period_type, period_start)
);
CREATE INDEX IF NOT EXISTS idx_staff_badge_awards_period
  ON staff_badge_awards (period_type, period_start);
CREATE INDEX IF NOT EXISTS idx_staff_badge_awards_staff
  ON staff_badge_awards (staff_id, period_start DESC);
