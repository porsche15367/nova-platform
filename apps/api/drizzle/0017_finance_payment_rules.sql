-- Money leaves only through a payment the approver approved. The checks sit here, under the code, like the rest of the books' rules.

-- The newest decision on this version of the payment is an approval.
CREATE FUNCTION finance_is_approved(payment uuid, v integer) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT decision = 'APPROVED' FROM finance_approvals WHERE payment_id = payment AND version = v ORDER BY id DESC LIMIT 1), false)
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION finance_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  books finance_books%ROWTYPE;
  undone finance_entries%ROWTYPE;
  pay finance_payments%ROWTYPE;
  n integer;
  total numeric;
  closed boolean;
  money_out boolean;
  only_cash boolean;
  is_opening boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN RAISE EXCEPTION 'FIN_POSTED'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'POSTED' THEN RAISE EXCEPTION 'FIN_POSTED'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.company_id <> OLD.company_id THEN RAISE EXCEPTION 'FIN_POSTED'; END IF;
  IF NEW.status <> 'POSTED' THEN RETURN NEW; END IF;

  -- One posting at a time per company: this row also carries the month lock and the next number.
  SELECT * INTO books FROM finance_books WHERE company_id = NEW.company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FIN_NOT_STARTED'; END IF;

  SELECT count(*), coalesce(sum(l.amount), 0), coalesce(bool_or(NOT a.active), false),
         coalesce(bool_or(a.money_kind IS NOT NULL AND l.amount < 0), false),
         coalesce(bool_and(a.money_kind IS NOT DISTINCT FROM 'CASH'), false)
    INTO n, total, closed, money_out, only_cash
    FROM finance_lines l JOIN finance_accounts a ON a.id = l.account_id
   WHERE l.entry_id = NEW.id;
  IF n < 2 THEN RAISE EXCEPTION 'FIN_LINES'; END IF;
  IF total <> 0 THEN RAISE EXCEPTION 'FIN_BALANCE'; END IF;
  IF closed THEN RAISE EXCEPTION 'FIN_CLOSED_ACCOUNT'; END IF;

  is_opening := NEW.source = 'OPENING';
  IF NEW.source = 'REVERSAL' THEN
    SELECT * INTO undone FROM finance_entries WHERE id = NEW.reverses_entry_id;
    IF undone.company_id <> NEW.company_id OR undone.status <> 'POSTED' OR undone.source = 'REVERSAL' OR NEW.entry_date < undone.entry_date
       OR EXISTS (SELECT 1 FROM finance_lines WHERE entry_id IN (NEW.id, undone.id) GROUP BY account_id HAVING sum(amount) <> 0) THEN
      RAISE EXCEPTION 'FIN_REVERSAL';
    END IF;
    is_opening := undone.source = 'OPENING';
  END IF;

  IF books.locked_through IS NOT NULL AND NEW.entry_date <= books.locked_through THEN RAISE EXCEPTION 'FIN_LOCKED'; END IF;
  IF is_opening THEN
    IF NEW.entry_date <> books.start_date - 1 THEN RAISE EXCEPTION 'FIN_OPENING_DATE'; END IF;
  ELSIF NEW.entry_date < books.start_date THEN
    RAISE EXCEPTION 'FIN_BEFORE_START';
  END IF;
  IF NEW.source = 'OPENING' AND EXISTS (
    SELECT 1 FROM finance_entries e WHERE e.company_id = NEW.company_id AND e.source = 'OPENING' AND e.status = 'POSTED'
       AND NOT EXISTS (SELECT 1 FROM finance_entries r WHERE r.reverses_entry_id = e.id AND r.status = 'POSTED')
  ) THEN
    RAISE EXCEPTION 'FIN_OPENING_TWICE';
  END IF;

  -- Free to pass: moving cash between the company's own cash and bank accounts, and the opening balances.
  -- Everything else that takes money out must be an approved payment, exactly as it was approved, once.
  IF money_out AND NOT only_cash AND NOT is_opening AND NEW.payment_id IS NULL THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
  IF NEW.payment_id IS NOT NULL THEN
    SELECT * INTO pay FROM finance_payments WHERE id = NEW.payment_id FOR UPDATE;
    IF NOT FOUND OR pay.company_id <> NEW.company_id OR pay.status <> 'APPROVED' OR NOT finance_is_approved(pay.id, pay.version) THEN
      RAISE EXCEPTION 'FIN_NEEDS_APPROVAL';
    END IF;
    IF pay.kind = 'REVERSAL' THEN
      IF NEW.source <> 'REVERSAL' OR NEW.reverses_entry_id <> pay.reverses_entry_id THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
    ELSIF NEW.source <> 'PAYMENT' OR EXISTS (
      SELECT 1 FROM (
        SELECT account_id, amount FROM finance_lines WHERE entry_id = NEW.id
        UNION ALL SELECT account_id, -amount FROM finance_payment_lines WHERE payment_id = pay.id
        UNION ALL SELECT pay.money_account_id, pay.amount
      ) x GROUP BY account_id HAVING sum(amount) <> 0
    ) THEN
      RAISE EXCEPTION 'FIN_NEEDS_APPROVAL';
    END IF;
    UPDATE finance_payments SET status = 'PAID', paid_on = NEW.entry_date WHERE id = pay.id;
  END IF;

  NEW.number := books.next_entry_number;
  UPDATE finance_books SET next_entry_number = next_entry_number + 1 WHERE company_id = NEW.company_id;
  INSERT INTO finance_month_totals (company_id, account_id, month, debit, credit)
    SELECT NEW.company_id, l.account_id, date_trunc('month', NEW.entry_date)::date,
           sum(greatest(l.amount, 0)), sum(greatest(-l.amount, 0))
      FROM finance_lines l WHERE l.entry_id = NEW.id GROUP BY l.account_id
    ON CONFLICT (account_id, month) DO UPDATE
      SET debit = finance_month_totals.debit + excluded.debit, credit = finance_month_totals.credit + excluded.credit;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- A payment starts by waiting. Changing what it says makes a new version, which waits again. Paid and cancelled are final.
CREATE FUNCTION finance_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
  ELSIF (NEW.payee, NEW.memo, NEW.money_account_id, NEW.amount, NEW.already_paid, NEW.due_date, NEW.prepared_by)
        IS DISTINCT FROM (OLD.payee, OLD.memo, OLD.money_account_id, OLD.amount, OLD.already_paid, OLD.due_date, OLD.prepared_by) THEN
    RAISE EXCEPTION 'FIN_PAYMENT_STATE';
  END IF;
  IF NEW.status = 'APPROVED' AND NOT finance_is_approved(NEW.id, NEW.version) THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
  IF NEW.status = 'PAID' AND OLD.status <> 'APPROVED' THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER finance_payment_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_payments FOR EACH ROW EXECUTE FUNCTION finance_payment_guard();
--> statement-breakpoint

-- Lines can change only while no decision was made on this version.
CREATE FUNCTION finance_payment_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  p finance_payments%ROWTYPE;
  target uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN target := OLD.payment_id; ELSE target := NEW.payment_id; END IF;
  IF TG_OP = 'UPDATE' AND NEW.payment_id <> OLD.payment_id THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
  SELECT * INTO p FROM finance_payments WHERE id = target FOR SHARE;
  IF p.status <> 'PENDING' OR EXISTS (SELECT 1 FROM finance_approvals WHERE payment_id = p.id AND version = p.version) THEN
    RAISE EXCEPTION 'FIN_PAYMENT_STATE';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER finance_payment_line_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_payment_lines FOR EACH ROW EXECUTE FUNCTION finance_payment_line_guard();
--> statement-breakpoint

-- A decision comes from the approver or a stand-in, on the payment as it stands, and never from who prepared it.
CREATE FUNCTION finance_approval_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p finance_payments%ROWTYPE;
BEGIN
  SELECT * INTO p FROM finance_payments WHERE id = NEW.payment_id FOR UPDATE;
  IF p.company_id <> NEW.company_id OR p.version <> NEW.version THEN RAISE EXCEPTION 'FIN_PAYMENT_CHANGED'; END IF;
  IF p.prepared_by = NEW.decided_by OR NOT (
    EXISTS (SELECT 1 FROM finance_books WHERE company_id = NEW.company_id AND approver_id = NEW.decided_by)
    OR EXISTS (SELECT 1 FROM finance_handovers WHERE company_id = NEW.company_id AND to_user_id = NEW.decided_by AND from_user_id = NEW.standing_in_for AND ended_at IS NULL)
  ) THEN
    RAISE EXCEPTION 'FIN_NOT_APPROVER';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER finance_approval_guard BEFORE INSERT ON finance_approvals FOR EACH ROW EXECUTE FUNCTION finance_approval_guard();
--> statement-breakpoint
CREATE TRIGGER finance_approvals_append_only BEFORE UPDATE OR DELETE ON finance_approvals FOR EACH ROW EXECUTE FUNCTION finance_refuse();
--> statement-breakpoint
CREATE TRIGGER finance_approvals_no_truncate BEFORE TRUNCATE ON finance_approvals FOR EACH STATEMENT EXECUTE FUNCTION finance_refuse();
--> statement-breakpoint
CREATE TRIGGER finance_payments_no_truncate BEFORE TRUNCATE ON finance_payments FOR EACH STATEMENT EXECUTE FUNCTION finance_refuse();
