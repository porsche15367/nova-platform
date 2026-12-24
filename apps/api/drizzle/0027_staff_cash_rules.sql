-- Staff cash. What each person still holds follows the entries: the payment hands it over, settlements bring it down, and undoing either puts it back.
CREATE FUNCTION finance_entry_staff_cash() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  undone finance_entries%ROWTYPE;
  pay finance_payments%ROWTYPE;
  back uuid;
  n bigint;
BEGIN
  IF (NEW.source::text = 'SETTLEMENT') <> (NEW.settles_id IS NOT NULL) THEN RAISE EXCEPTION 'FIN_STAFF_ACCOUNT'; END IF;
  SELECT coalesce(-sum(l.amount), 0) INTO n FROM finance_lines l JOIN finance_accounts a ON a.id = l.account_id WHERE l.entry_id = NEW.id AND a.purpose = 'STAFF_CASH';

  IF NEW.settles_id IS NOT NULL THEN
    IF n <= 0 OR EXISTS (SELECT 1 FROM finance_lines l JOIN finance_accounts a ON a.id = l.account_id WHERE l.entry_id = NEW.id AND l.amount < 0 AND a.purpose IS DISTINCT FROM 'STAFF_CASH') THEN RAISE EXCEPTION 'FIN_STAFF_ACCOUNT'; END IF;
    IF NEW.entry_date < (SELECT paid_on FROM finance_payments WHERE id = NEW.settles_id) THEN RAISE EXCEPTION 'FIN_STAFF_CASH_DATE'; END IF;
    UPDATE finance_staff_cash SET left_over = left_over - n WHERE payment_id = NEW.settles_id AND company_id = NEW.company_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'FIN_STAFF_ACCOUNT'; END IF;
    RETURN NULL;
  END IF;

  IF NEW.source = 'PAYMENT' THEN
    SELECT * INTO pay FROM finance_payments WHERE id = NEW.payment_id;
    IF pay.settle_by IS NOT NULL THEN
      IF -n <> pay.amount THEN RAISE EXCEPTION 'FIN_STAFF_ACCOUNT'; END IF;
      INSERT INTO finance_staff_cash (payment_id, company_id, amount, left_over, settle_by) VALUES (pay.id, pay.company_id, pay.amount, pay.amount, pay.settle_by);
    END IF;
    RETURN NULL;
  END IF;

  IF NEW.source = 'REVERSAL' THEN
    SELECT * INTO undone FROM finance_entries WHERE id = NEW.reverses_entry_id;
    IF undone.settles_id IS NOT NULL THEN
      UPDATE finance_staff_cash SET left_over = left_over - n WHERE payment_id = undone.settles_id;
      RETURN NULL;
    END IF;
    IF undone.source = 'PAYMENT' THEN back := undone.payment_id; END IF;
  ELSIF NEW.cheque_step = 'BOUNCE' THEN
    back := (SELECT payment_id FROM finance_cheques WHERE id = NEW.cheque_id);
  END IF;
  -- The cash came back whole, or its cheque bounced, so nobody holds it.
  IF back IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM finance_staff_cash WHERE payment_id = back AND left_over <> amount) THEN RAISE EXCEPTION 'FIN_STAFF_CASH_SETTLED'; END IF;
    DELETE FROM finance_staff_cash WHERE payment_id = back;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_entry_staff_cash AFTER UPDATE ON finance_entries FOR EACH ROW WHEN (NEW.status = 'POSTED') EXECUTE FUNCTION finance_entry_staff_cash();
--> statement-breakpoint

-- Only an entry changes what is held. The rest is reminders.
CREATE FUNCTION finance_staff_cash_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() = 1 AND (TG_OP <> 'UPDATE' OR (NEW.payment_id, NEW.company_id, NEW.amount, NEW.left_over, NEW.settle_by) IS DISTINCT FROM (OLD.payment_id, OLD.company_id, OLD.amount, OLD.left_over, OLD.settle_by)) THEN
    RAISE EXCEPTION 'FIN_STAFF_ACCOUNT';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_staff_cash_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_staff_cash FOR EACH ROW EXECUTE FUNCTION finance_staff_cash_guard();
--> statement-breakpoint

-- The same as before, and staff cash is part of what was approved.
CREATE OR REPLACE FUNCTION finance_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' OR NEW.version <> 1 THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('PAID', 'CANCELLED') THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
  IF (NEW.company_id, NEW.number, NEW.kind, NEW.reverses_entry_id) IS DISTINCT FROM (OLD.company_id, OLD.number, OLD.kind, OLD.reverses_entry_id) THEN
    RAISE EXCEPTION 'FIN_PAYMENT_STATE';
  END IF;
  IF NEW.version <> OLD.version THEN
    IF NEW.version <> OLD.version + 1 OR NEW.status <> 'PENDING' THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
  ELSIF (NEW.payee, NEW.memo, NEW.money_account_id, NEW.amount, NEW.already_paid, NEW.due_date, NEW.prepared_by, NEW.cheque_number, NEW.cheque_bank_id, NEW.pass_cheque_id, NEW.supplier_id, NEW.settle_by)
        IS DISTINCT FROM (OLD.payee, OLD.memo, OLD.money_account_id, OLD.amount, OLD.already_paid, OLD.due_date, OLD.prepared_by, OLD.cheque_number, OLD.cheque_bank_id, OLD.pass_cheque_id, OLD.supplier_id, OLD.settle_by) THEN
    RAISE EXCEPTION 'FIN_PAYMENT_STATE';
  END IF;
  IF NEW.status = 'APPROVED' AND NOT finance_is_approved(NEW.id, NEW.version) THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
  IF NEW.status = 'PAID' AND OLD.status <> 'APPROVED' THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
  RETURN NEW;
END $$;
