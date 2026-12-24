-- Commission from developers. A part is earned only by its own entry, is owed until receipts cover it, and is never paid twice.

-- A receipt counts until its entry is undone, or its cheque bounces or is removed.
CREATE FUNCTION commission_receipt_live(receipt uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM commission_receipts r LEFT JOIN finance_cheques c ON c.id = r.cheque_id
     WHERE r.id = receipt AND (c.id IS NULL OR c.status NOT IN ('BOUNCED', 'CANCELLED'))
       AND NOT EXISTS (SELECT 1 FROM finance_entries u WHERE u.reverses_entry_id = r.entry_id AND u.status = 'POSTED'))
$$;
--> statement-breakpoint

CREATE FUNCTION commission_received(part uuid) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT p.paid_before + coalesce((SELECT sum(rp.amount) FROM commission_receipt_parts rp WHERE rp.part_id = p.id AND commission_receipt_live(rp.receipt_id)), 0)::bigint
    FROM commission_parts p WHERE p.id = part
$$;
--> statement-breakpoint

-- Runs once the entry is posted and every other rule has passed.
CREATE FUNCTION finance_entry_commission() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  part commission_parts%ROWTYPE;
  undone finance_entries%ROWTYPE;
BEGIN
  IF (NEW.source::text = 'COMMISSION') <> (NEW.commission_part_id IS NOT NULL) THEN RAISE EXCEPTION 'FIN_COMMISSION_STATE'; END IF;
  IF NEW.commission_part_id IS NOT NULL THEN
    SELECT * INTO part FROM commission_parts WHERE id = NEW.commission_part_id FOR UPDATE;
    IF part.company_id <> NEW.company_id OR part.earned_on IS NOT NULL THEN RAISE EXCEPTION 'FIN_COMMISSION_STATE'; END IF;
    IF EXISTS (
      SELECT 1 FROM (
        SELECT account_id, amount FROM finance_lines WHERE entry_id = NEW.id
        UNION ALL SELECT id, CASE purpose WHEN 'DEVELOPERS' THEN -part.amount ELSE part.amount END FROM finance_accounts WHERE company_id = NEW.company_id AND purpose IN ('DEVELOPERS', 'COMMISSION')
      ) x GROUP BY account_id HAVING sum(amount) <> 0
    ) THEN
      RAISE EXCEPTION 'FIN_COMMISSION_STATE';
    END IF;
    UPDATE commission_parts SET earned_on = NEW.entry_date, due_date = NEW.entry_date + days WHERE id = part.id;
  ELSIF NEW.source = 'REVERSAL' THEN
    SELECT * INTO undone FROM finance_entries WHERE id = NEW.reverses_entry_id;
    IF undone.commission_part_id IS NOT NULL THEN
      PERFORM 1 FROM commission_parts WHERE id = undone.commission_part_id FOR UPDATE;
      IF commission_received(undone.commission_part_id) > 0 THEN RAISE EXCEPTION 'FIN_COMMISSION_PAID'; END IF;
      UPDATE commission_parts SET earned_on = NULL, due_date = NULL WHERE id = undone.commission_part_id;
    END IF;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_entry_commission AFTER UPDATE ON finance_entries FOR EACH ROW WHEN (NEW.status = 'POSTED') EXECUTE FUNCTION finance_entry_commission();
--> statement-breakpoint

-- By hand, a part can only be set while it waits, or marked as owed since before the books started.
CREATE FUNCTION commission_part_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN coalesce(NEW, OLD); END IF;
  -- That mark can be taken off again while nothing has been received for it here.
  IF TG_OP = 'UPDATE' AND OLD.opening AND NOT NEW.opening AND NEW.earned_on IS NULL AND NEW.amount = OLD.amount AND commission_received(OLD.id) = OLD.paid_before THEN RETURN NEW; END IF;
  IF TG_OP <> 'INSERT' AND OLD.earned_on IS NOT NULL THEN RAISE EXCEPTION 'FIN_COMMISSION_STATE'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.earned_on IS NOT NULL AND (NOT NEW.opening OR NEW.earned_on >= (SELECT start_date FROM finance_books WHERE company_id = NEW.company_id)) THEN RAISE EXCEPTION 'FIN_COMMISSION_STATE'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE TRIGGER commission_part_guard BEFORE INSERT OR UPDATE OR DELETE ON commission_parts FOR EACH ROW EXECUTE FUNCTION commission_part_guard();
--> statement-breakpoint

-- What goes to a part is never more than the part. Locking it makes two receipts at once take turns.
CREATE FUNCTION commission_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  part commission_parts%ROWTYPE;
BEGIN
  SELECT * INTO part FROM commission_parts WHERE id = NEW.part_id FOR UPDATE;
  IF part.company_id <> (SELECT company_id FROM commission_receipts WHERE id = NEW.receipt_id) OR part.earned_on IS NULL THEN RAISE EXCEPTION 'FIN_COMMISSION_STATE'; END IF;
  IF commission_received(part.id) + NEW.amount > part.amount THEN RAISE EXCEPTION 'FIN_COMMISSION_OVER'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE TRIGGER commission_receipt_guard BEFORE INSERT ON commission_receipt_parts FOR EACH ROW EXECUTE FUNCTION commission_receipt_guard();
--> statement-breakpoint

-- The parts of a receipt add up to what it took off Owed by developers.
CREATE FUNCTION commission_receipt_whole() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r commission_receipts%ROWTYPE;
  took bigint;
BEGIN
  SELECT * INTO r FROM commission_receipts WHERE id = NEW.id;
  IF r.cheque_id IS NOT NULL THEN
    SELECT c.amount INTO took FROM finance_cheques c JOIN finance_accounts a ON a.id = c.from_account_id WHERE c.id = r.cheque_id AND c.company_id = r.company_id AND c.direction = 'IN' AND a.purpose = 'DEVELOPERS';
  ELSE
    SELECT -sum(l.amount) INTO took FROM finance_entries e JOIN finance_lines l ON l.entry_id = e.id JOIN finance_accounts a ON a.id = l.account_id
     WHERE e.id = r.entry_id AND e.company_id = r.company_id AND e.source::text = 'RECEIPT' AND e.status = 'POSTED' AND a.purpose = 'DEVELOPERS';
  END IF;
  IF took IS DISTINCT FROM (SELECT sum(amount) FROM commission_receipt_parts WHERE receipt_id = r.id)::bigint THEN RAISE EXCEPTION 'FIN_COMMISSION_OVER'; END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER commission_receipt_whole AFTER INSERT ON commission_receipts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION commission_receipt_whole();
--> statement-breakpoint

CREATE FUNCTION commission_receipt_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'FIN_COMMISSION_STATE';
END $$;
--> statement-breakpoint

CREATE TRIGGER commission_receipts_fixed BEFORE UPDATE OR DELETE ON commission_receipts FOR EACH ROW EXECUTE FUNCTION commission_receipt_fixed();
--> statement-breakpoint
CREATE TRIGGER commission_receipt_parts_fixed BEFORE UPDATE OR DELETE ON commission_receipt_parts FOR EACH ROW EXECUTE FUNCTION commission_receipt_fixed();
--> statement-breakpoint

-- A bounced cheque put back in the bank counts again, so nothing else may have paid its parts meanwhile.
CREATE FUNCTION commission_cheque_back() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM commission_receipts r JOIN commission_receipt_parts rp ON rp.receipt_id = r.id JOIN commission_parts p ON p.id = rp.part_id
     WHERE r.cheque_id = NEW.id AND (p.earned_on IS NULL OR commission_received(p.id) > p.amount)
  ) THEN
    RAISE EXCEPTION 'FIN_COMMISSION_OVER';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

CREATE TRIGGER commission_cheque_back AFTER UPDATE OF status ON finance_cheques FOR EACH ROW WHEN (OLD.status = 'BOUNCED' AND NEW.status = 'WAITING') EXECUTE FUNCTION commission_cheque_back();
