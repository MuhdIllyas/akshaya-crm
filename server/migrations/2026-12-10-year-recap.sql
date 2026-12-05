-- Year recap (see server/utils/yearRecap.js).
--
-- After a year ends, each staff member's figures for it are worked out once and
-- frozen here, so the recap never changes afterwards. seen_at = when they
-- closed it the first time (it pops up once; My Profile can replay it).
-- The centre's thank-you message is not frozen: it lives in org_settings
-- (key year_recap_message) so the admin can still edit it in January.

CREATE TABLE IF NOT EXISTS staff_year_recaps (
  staff_id   INTEGER   NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  year       INTEGER   NOT NULL,
  centre_id  INTEGER,
  data       JSONB     NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  seen_at    TIMESTAMP,
  PRIMARY KEY (staff_id, year)
);
