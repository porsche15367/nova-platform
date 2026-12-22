-- Not interested / Not reachable leads have no response clock: a salesman's action stops it. Before PR 24 a plain
-- Move could restart one on such a lead, which then showed as overdue and escalated. Stop those clocks the way an
-- action does (bumping clock_seq so any queued expiry or switch job is stale). clock_expired_at stays as history.
UPDATE "leads"
SET "clock_deadline" = NULL,
    "auto_switch_due_at" = NULL,
    "clock_seq" = "clock_seq" + 1,
    "updated_at" = now()
WHERE "status" IN ('NOT_INTERESTED', 'NOT_REACHABLE')
  AND "clock_deadline" IS NOT NULL;
