-- Cheques. Each one sits in Cheques received or Cheques given until it clears, and only a posted entry that names it can move it.

-- The lines a step must have, from the cheque itself. The code books with this, and the entry's trigger checks against it.
CREATE FUNCTION finance_cheque_lines(cheque uuid, step text) RETURNS TABLE (account_id uuid, amount bigint) LANGUAGE sql STABLE AS $$
  WITH c AS (SELECT * FROM finance_cheques WHERE id = cheque),
  held AS (SELECT hold_account_id AS account_id, CASE WHEN direction = 'IN' THEN amount ELSE -amount END AS amount FROM c)
  -- Into its account when received, and out of it at the end. One already passed on is no longer there.
  SELECT account_id, CASE WHEN step = 'TAKE' THEN amount ELSE -amount END FROM held WHERE step = 'TAKE' OR NOT EXISTS (SELECT 1 FROM c WHERE status = 'PASSED')
  UNION ALL SELECT bank_account_id, CASE WHEN direction = 'IN' THEN amount ELSE -amount END FROM c WHERE step = 'CLEAR'
  UNION ALL SELECT from_account_id, CASE WHEN (step = 'BOUNCE') = (direction = 'IN') THEN amount ELSE -amount END FROM c WHERE step IN ('TAKE', 'BOUNCE') AND from_account_id IS NOT NULL
  -- What the payment had settled is owed again.
  UNION ALL SELECT l.account_id, -l.amount FROM c JOIN finance_payment_lines l ON l.payment_id = c.payment_id WHERE step = 'BOUNCE'
$$;
--> statement-breakpoint

-- Cheques said to be from before the books started can't add up to more than the opening balance of their account.
CREATE FUNCTION finance_opening_covers(company uuid, account uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT sum(amount) FROM finance_cheques WHERE company_id = company AND hold_account_id = account AND opening AND status <> 'CANCELLED'), 0)
    <= coalesce((SELECT abs(sum(l.amount)) FROM finance_entries e JOIN finance_lines l ON l.entry_id = e.id
         WHERE e.company_id = company AND e.source = 'OPENING' AND e.status = 'POSTED' AND l.account_id = account
           AND NOT EXISTS (SELECT 1 FROM finance_entries r WHERE r.reverses_entry_id = e.id AND r.status = 'POSTED')), 0)
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION finance_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  books finance_books%ROWTYPE;
  undone finance_entries%ROWTYPE;
  pay finance_payments%ROWTYPE;
  chq finance_cheques%ROWTYPE;
  hold_kind money_kind;
  uses_cheques boolean;
  next_status cheque_status;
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
         coalesce(bool_and(a.money_kind IS NOT DISTINCT FROM 'CASH'), false),
         coalesce(bool_or(a.money_kind IN ('CHEQUES_IN', 'CHEQUES_OUT')), false)
    INTO n, total, closed, money_out, only_cash, uses_cheques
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

  IF NEW.source = 'REVERSAL' AND undone.cheque_id IS DISTINCT FROM NEW.cheque_id THEN RAISE EXCEPTION 'FIN_CHEQUE_STATE'; END IF;
  IF NEW.payment_id IS NOT NULL AND NEW.cheque_id IS NOT NULL THEN RAISE EXCEPTION 'FIN_CHEQUE_STATE'; END IF;
  -- The two cheque accounts always equal the cheques that wait, so an entry on them must be about one.
  IF uses_cheques AND NOT is_opening AND NEW.payment_id IS NULL AND NEW.cheque_id IS NULL THEN RAISE EXCEPTION 'FIN_NEEDS_CHEQUE'; END IF;
  -- Free to pass: moving cash between the company's own cash and bank accounts, the opening balances, and a cheque's own
  -- steps, which are checked against the cheque below. A cheque Nova gives was approved before it was handed over.
  -- Everything else that takes money out must be an approved payment, exactly as it was approved, once.
  IF money_out AND NOT only_cash AND NOT is_opening AND NEW.payment_id IS NULL AND NEW.cheque_id IS NULL THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;

  IF NEW.cheque_id IS NOT NULL THEN
    SELECT * INTO chq FROM finance_cheques WHERE id = NEW.cheque_id FOR UPDATE;
    IF NOT FOUND OR chq.company_id <> NEW.company_id THEN RAISE EXCEPTION 'FIN_CHEQUE_STATE'; END IF;
    IF NEW.entry_date < chq.since THEN RAISE EXCEPTION 'FIN_CHEQUE_DATE'; END IF;
    IF NEW.cheque_step = 'UNDO' THEN
      -- Taking back the last step. The lines were already checked to be its exact opposite.
      SELECT CASE
          WHEN chq.status = 'CLEARED' AND undone.cheque_step = 'CLEAR' THEN 'WAITING'::cheque_status
          WHEN chq.status = 'BOUNCED' AND undone.cheque_step = 'BOUNCE' AND chq.direction = 'IN' AND chq.payment_id IS NULL THEN 'WAITING'::cheque_status
          WHEN chq.status = 'WAITING' AND undone.cheque_step = 'TAKE' THEN 'CANCELLED'::cheque_status
        END INTO next_status;
      IF NEW.source <> 'REVERSAL' OR NEW.reverses_entry_id IS DISTINCT FROM chq.last_entry_id OR next_status IS NULL THEN RAISE EXCEPTION 'FIN_CHEQUE_STATE'; END IF;
    ELSE
      SELECT CASE
          WHEN NEW.cheque_step = 'TAKE' AND chq.status = 'NEW' AND chq.direction = 'IN' THEN 'WAITING'::cheque_status
          WHEN NEW.cheque_step = 'CLEAR' AND chq.status = 'WAITING' AND chq.bank_account_id IS NOT NULL THEN 'CLEARED'::cheque_status
          WHEN NEW.cheque_step = 'BOUNCE' AND chq.status IN ('WAITING', 'PASSED') THEN 'BOUNCED'::cheque_status
        END INTO next_status;
      IF NEW.source <> 'CHEQUE' OR next_status IS NULL THEN RAISE EXCEPTION 'FIN_CHEQUE_STATE'; END IF;
      IF EXISTS (
        SELECT 1 FROM (
          SELECT account_id, amount FROM finance_lines WHERE entry_id = NEW.id
          UNION ALL SELECT account_id, -amount FROM finance_cheque_lines(chq.id, NEW.cheque_step)
        ) x GROUP BY account_id HAVING sum(amount) <> 0
      ) THEN
        RAISE EXCEPTION 'FIN_CHEQUE_AMOUNT';
      END IF;
      IF chq.opening AND NEW.cheque_step = 'CLEAR' AND NOT finance_opening_covers(chq.company_id, chq.hold_account_id) THEN RAISE EXCEPTION 'FIN_CHEQUE_OPENING'; END IF;
    END IF;
    UPDATE finance_cheques SET status = next_status, last_entry_id = NEW.id, since = NEW.entry_date, remind_at = NULL, remind_reason = NULL WHERE id = chq.id;
  ELSIF NEW.cheque_step IS NOT NULL THEN
    RAISE EXCEPTION 'FIN_CHEQUE_STATE';
  END IF;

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
    IF pay.kind = 'PAYMENT' THEN
      SELECT money_kind INTO hold_kind FROM finance_accounts WHERE id = pay.money_account_id;
      IF hold_kind = 'CHEQUES_OUT' AND pay.cheque_number IS NOT NULL THEN
        -- Handing over the cheque that was approved, exactly as it was approved.
        INSERT INTO finance_cheques (company_id, direction, status, number, bank, party, amount, due_date, hold_account_id, bank_account_id, payment_id, last_entry_id, since, created_by)
          SELECT pay.company_id, 'OUT', 'WAITING', pay.cheque_number, b.name_en, pay.payee, pay.amount, pay.due_date, pay.money_account_id, pay.cheque_bank_id, pay.id, NEW.id, NEW.entry_date, NEW.created_by
            FROM finance_accounts b WHERE b.id = pay.cheque_bank_id
          RETURNING id INTO NEW.cheque_id;
        NEW.cheque_step := 'GIVE';
      ELSIF hold_kind = 'CHEQUES_IN' AND pay.pass_cheque_id IS NOT NULL THEN
        SELECT * INTO chq FROM finance_cheques WHERE id = pay.pass_cheque_id FOR UPDATE;
        IF NOT FOUND OR chq.company_id <> pay.company_id OR chq.direction <> 'IN' OR chq.status <> 'WAITING' THEN RAISE EXCEPTION 'FIN_CHEQUE_STATE'; END IF;
        IF chq.amount <> pay.amount OR chq.hold_account_id <> pay.money_account_id THEN RAISE EXCEPTION 'FIN_CHEQUE_AMOUNT'; END IF;
        IF NEW.entry_date < chq.since THEN RAISE EXCEPTION 'FIN_CHEQUE_DATE'; END IF;
        UPDATE finance_cheques SET status = 'PASSED', payment_id = pay.id, last_entry_id = NEW.id, since = NEW.entry_date, remind_at = NULL, remind_reason = NULL WHERE id = chq.id;
        NEW.cheque_id := chq.id;
        NEW.cheque_step := 'PASS';
      ELSIF hold_kind IS DISTINCT FROM 'CASH' OR pay.cheque_number IS NOT NULL OR pay.pass_cheque_id IS NOT NULL THEN
        RAISE EXCEPTION 'FIN_NEEDS_CHEQUE';
      END IF;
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
  ELSIF (NEW.payee, NEW.memo, NEW.money_account_id, NEW.amount, NEW.already_paid, NEW.due_date, NEW.prepared_by, NEW.cheque_number, NEW.cheque_bank_id, NEW.pass_cheque_id)
        IS DISTINCT FROM (OLD.payee, OLD.memo, OLD.money_account_id, OLD.amount, OLD.already_paid, OLD.due_date, OLD.prepared_by, OLD.cheque_number, OLD.cheque_bank_id, OLD.pass_cheque_id) THEN
    RAISE EXCEPTION 'FIN_PAYMENT_STATE';
  END IF;
  IF NEW.status = 'APPROVED' AND NOT finance_is_approved(NEW.id, NEW.version) THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
  IF NEW.status = 'PAID' AND OLD.status <> 'APPROVED' THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- A cheque's facts never change, and its status only follows an entry. pg_trigger_depth() > 1 means the entry's trigger is doing it.
CREATE FUNCTION finance_cheque_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'FIN_CHEQUE_STATE'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF pg_trigger_depth() = 1 AND NOT (NEW.payment_id IS NULL AND NEW.last_entry_id IS NULL
         AND ((NEW.opening AND NEW.status = 'WAITING') OR (NOT NEW.opening AND NEW.direction = 'IN' AND NEW.status = 'NEW'))) THEN
      RAISE EXCEPTION 'FIN_CHEQUE_STATE';
    END IF;
  ELSE
    IF (NEW.company_id, NEW.direction, NEW.number, NEW.bank, NEW.party, NEW.amount, NEW.due_date, NEW.hold_account_id, NEW.from_account_id, NEW.opening)
       IS DISTINCT FROM (OLD.company_id, OLD.direction, OLD.number, OLD.bank, OLD.party, OLD.amount, OLD.due_date, OLD.hold_account_id, OLD.from_account_id, OLD.opening) THEN
      RAISE EXCEPTION 'FIN_CHEQUE_STATE';
    END IF;
    IF pg_trigger_depth() = 1 THEN
      IF (NEW.payment_id, NEW.last_entry_id, NEW.since) IS DISTINCT FROM (OLD.payment_id, OLD.last_entry_id, OLD.since)
         OR (NEW.status <> OLD.status AND NOT (OLD.opening AND OLD.status = 'WAITING' AND OLD.last_entry_id IS NULL AND NEW.status = 'CANCELLED'))
         -- Which account a received cheque clears into is known only when it clears.
         OR (NEW.bank_account_id IS DISTINCT FROM OLD.bank_account_id AND NOT (OLD.direction = 'IN' AND OLD.status = 'WAITING')) THEN
        RAISE EXCEPTION 'FIN_CHEQUE_STATE';
      END IF;
    END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM finance_accounts a WHERE
      (a.id = NEW.hold_account_id AND (a.company_id <> NEW.company_id OR NOT a.is_leaf OR a.money_kind IS DISTINCT FROM (CASE NEW.direction WHEN 'IN' THEN 'CHEQUES_IN' ELSE 'CHEQUES_OUT' END)::money_kind))
      OR (a.id = NEW.bank_account_id AND (a.company_id <> NEW.company_id OR NOT a.is_leaf OR a.money_kind IS DISTINCT FROM 'CASH'))
      OR (a.id = NEW.from_account_id AND (a.company_id <> NEW.company_id OR NOT a.is_leaf OR a.money_kind IS NOT NULL))
  ) THEN
    RAISE EXCEPTION 'FIN_CHEQUE_ACCOUNT';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_cheque_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_cheques FOR EACH ROW EXECUTE FUNCTION finance_cheque_guard();
--> statement-breakpoint

CREATE FUNCTION finance_cheque_opening() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT finance_opening_covers(NEW.company_id, NEW.hold_account_id) THEN RAISE EXCEPTION 'FIN_CHEQUE_OPENING'; END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_cheque_opening AFTER INSERT ON finance_cheques FOR EACH ROW WHEN (NEW.opening) EXECUTE FUNCTION finance_cheque_opening();
--> statement-breakpoint

CREATE TRIGGER finance_cheques_no_truncate BEFORE TRUNCATE ON finance_cheques FOR EACH STATEMENT EXECUTE FUNCTION finance_refuse();
