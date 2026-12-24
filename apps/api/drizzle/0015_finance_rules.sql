-- The rules of the books, enforced by the database whatever the code above it does.
-- Each refusal raises 'FIN_<CODE>', which FinanceService turns into a clear answer (see FINANCE_ERRORS in @nova/shared).

-- Accounts: what the parent decides can't be changed, and everything under a money account is money too.
CREATE FUNCTION finance_account_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_money money_kind;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.company_id, NEW.type) IS DISTINCT FROM (OLD.company_id, OLD.type) THEN
    RAISE EXCEPTION 'FIN_ACCOUNT_FIXED';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.money_kind IS DISTINCT FROM OLD.money_kind THEN
    RAISE EXCEPTION 'FIN_ACCOUNT_FIXED';
  END IF;
  IF NEW.parent_id IS NOT NULL THEN
    SELECT money_kind INTO parent_money FROM finance_accounts WHERE id = NEW.parent_id;
    IF parent_money IS NOT NULL AND NEW.money_kind IS DISTINCT FROM parent_money THEN
      RAISE EXCEPTION 'FIN_ACCOUNT_FIXED';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER finance_account_guard BEFORE INSERT OR UPDATE ON finance_accounts FOR EACH ROW EXECUTE FUNCTION finance_account_guard();
--> statement-breakpoint

-- Entries: always born as drafts; every check happens at the moment of posting; after that nothing changes.
CREATE FUNCTION finance_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  books finance_books%ROWTYPE;
  undone finance_entries%ROWTYPE;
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

  -- Money out needs the CEO's approval. Until payments exist nothing carries one, so it is simply refused.
  -- Free to pass: moving cash between the company's own cash and bank accounts, and the opening balances.
  IF money_out AND NOT only_cash AND NOT is_opening THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;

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
CREATE TRIGGER finance_entry_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_entries FOR EACH ROW EXECUTE FUNCTION finance_entry_guard();
--> statement-breakpoint

-- Lines follow their entry: the share lock makes a change here and a posting take turns.
CREATE FUNCTION finance_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s entry_status;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT status INTO s FROM finance_entries WHERE id = OLD.entry_id FOR SHARE;
    IF s = 'POSTED' THEN RAISE EXCEPTION 'FIN_POSTED'; END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    SELECT status INTO s FROM finance_entries WHERE id = NEW.entry_id FOR SHARE;
    IF s = 'POSTED' THEN RAISE EXCEPTION 'FIN_POSTED'; END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
CREATE TRIGGER finance_line_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_lines FOR EACH ROW EXECUTE FUNCTION finance_line_guard();
--> statement-breakpoint

CREATE FUNCTION finance_refuse() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
--> statement-breakpoint
CREATE TRIGGER finance_events_append_only BEFORE UPDATE OR DELETE ON finance_events FOR EACH ROW EXECUTE FUNCTION finance_refuse();
--> statement-breakpoint
CREATE TRIGGER finance_events_no_truncate BEFORE TRUNCATE ON finance_events FOR EACH STATEMENT EXECUTE FUNCTION finance_refuse();
--> statement-breakpoint
CREATE TRIGGER finance_entries_no_truncate BEFORE TRUNCATE ON finance_entries FOR EACH STATEMENT EXECUTE FUNCTION finance_refuse();
--> statement-breakpoint
CREATE TRIGGER finance_lines_no_truncate BEFORE TRUNCATE ON finance_lines FOR EACH STATEMENT EXECUTE FUNCTION finance_refuse();
--> statement-breakpoint

-- Nova Real Estate Marketing is the first company to keep its books here. A new database gets this from group.ts.
UPDATE companies SET modules = array_append(modules, 'finance') WHERE slug = 'nova-marketing' AND NOT ('finance' = ANY (modules));
