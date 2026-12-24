-- The team's share of commission. A share goes in the books once per part, for exactly what each person earned.

UPDATE finance_accounts SET purpose = CASE code WHEN '2102' THEN 'TEAM_OWED' ELSE 'TEAM_COST' END
 WHERE ((code = '2102' AND type = 'LIABILITY') OR (code = '5101' AND type = 'EXPENSE')) AND is_leaf AND active AND money_kind IS NULL AND purpose IS NULL;
--> statement-breakpoint

CREATE FUNCTION commission_share_live(part uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT e.id FROM finance_entries e WHERE e.share_part_id = part AND e.status = 'POSTED'
     AND NOT EXISTS (SELECT 1 FROM finance_entries u WHERE u.reverses_entry_id = e.id AND u.status = 'POSTED') LIMIT 1
$$;
--> statement-breakpoint

CREATE FUNCTION finance_entry_share() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  part commission_parts%ROWTYPE;
  undone finance_entries%ROWTYPE;
  total bigint;
BEGIN
  IF (NEW.source::text = 'SHARE') <> (NEW.share_part_id IS NOT NULL) THEN RAISE EXCEPTION 'FIN_SHARE_STATE'; END IF;
  IF NEW.share_part_id IS NOT NULL THEN
    SELECT * INTO part FROM commission_parts WHERE id = NEW.share_part_id FOR UPDATE;
    IF part.company_id <> NEW.company_id OR part.earned_on IS NULL OR part.opening OR NEW.entry_date < part.earned_on
       OR EXISTS (SELECT 1 FROM finance_entries e WHERE e.share_part_id = part.id AND e.id <> NEW.id AND e.status = 'POSTED'
                    AND NOT EXISTS (SELECT 1 FROM finance_entries u WHERE u.reverses_entry_id = e.id AND u.status = 'POSTED')) THEN
      RAISE EXCEPTION 'FIN_SHARE_STATE';
    END IF;
    SELECT coalesce(sum(amount), 0) INTO total FROM commission_shares WHERE entry_id = NEW.id AND part_id = part.id AND company_id = NEW.company_id;
    IF total > part.amount THEN RAISE EXCEPTION 'FIN_SHARE_OVER'; END IF;
    IF total <= 0 OR EXISTS (
      SELECT 1 FROM (
        SELECT account_id, amount FROM finance_lines WHERE entry_id = NEW.id
        UNION ALL SELECT id, CASE purpose WHEN 'TEAM_COST' THEN -total ELSE total END FROM finance_accounts WHERE company_id = NEW.company_id AND purpose IN ('TEAM_COST', 'TEAM_OWED')
      ) x GROUP BY account_id HAVING sum(amount) <> 0
    ) THEN
      RAISE EXCEPTION 'FIN_SHARE_STATE';
    END IF;
  ELSIF NEW.source = 'REVERSAL' THEN
    SELECT * INTO undone FROM finance_entries WHERE id = NEW.reverses_entry_id;
    IF undone.commission_part_id IS NOT NULL THEN
      PERFORM 1 FROM commission_parts WHERE id = undone.commission_part_id FOR UPDATE;
      IF commission_share_live(undone.commission_part_id) IS NOT NULL THEN RAISE EXCEPTION 'FIN_COMMISSION_SHARED'; END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_entry_share AFTER UPDATE ON finance_entries FOR EACH ROW WHEN (NEW.status = 'POSTED') EXECUTE FUNCTION finance_entry_share();
--> statement-breakpoint

-- Shares are written with their draft entry, and never change once it is posted.
CREATE FUNCTION commission_share_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT status FROM finance_entries WHERE id = coalesce(NEW.entry_id, OLD.entry_id)) = 'POSTED' THEN RAISE EXCEPTION 'FIN_SHARE_STATE'; END IF;
  RETURN coalesce(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE TRIGGER commission_shares_fixed BEFORE INSERT OR UPDATE OR DELETE ON commission_shares FOR EACH ROW EXECUTE FUNCTION commission_share_fixed();
--> statement-breakpoint

-- A percentage is decided once, and its history is never rewritten.
CREATE FUNCTION commission_rate_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'PENDING' OR (NEW.company_id, NEW.role, NEW.user_id, NEW.deal_id, NEW.percent, NEW.starts_on, NEW.reason, NEW.proposed_by) IS DISTINCT FROM (OLD.company_id, OLD.role, OLD.user_id, OLD.deal_id, OLD.percent, OLD.starts_on, OLD.reason, OLD.proposed_by) THEN
    RAISE EXCEPTION 'FIN_SHARE_STATE';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER commission_rates_fixed BEFORE UPDATE OR DELETE ON commission_rates FOR EACH ROW EXECUTE FUNCTION commission_rate_fixed();
