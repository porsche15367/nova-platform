-- Supplier invoices. An invoice and its entry are one thing: neither exists without the other, and undoing the entry voids the invoice.

-- A payment counts towards invoices until it is refused or cancelled, its entry is undone, or its cheque bounces. None of these can be taken back.
CREATE FUNCTION finance_payment_live(payment uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM finance_payments WHERE id = payment AND status IN ('PENDING', 'APPROVED', 'PAID'))
     AND NOT EXISTS (SELECT 1 FROM finance_entries e JOIN finance_entries r ON r.reverses_entry_id = e.id AND r.status = 'POSTED' WHERE e.payment_id = payment)
     AND NOT EXISTS (SELECT 1 FROM finance_cheques WHERE payment_id = payment AND status = 'BOUNCED')
$$;
--> statement-breakpoint

-- Runs after finance_entry_guard (triggers fire by name), which has already checked the entry itself.
CREATE FUNCTION finance_entry_supplier() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv finance_invoices%ROWTYPE;
  undone finance_entries%ROWTYPE;
BEGIN
  IF (NEW.source::text = 'INVOICE') <> (NEW.invoice_id IS NOT NULL) THEN RAISE EXCEPTION 'FIN_INVOICE_STATE'; END IF;
  NEW.supplier_id := NULL;
  IF NEW.invoice_id IS NOT NULL THEN
    SELECT * INTO inv FROM finance_invoices WHERE id = NEW.invoice_id FOR UPDATE;
    IF inv.company_id <> NEW.company_id OR inv.status <> 'NEW' OR inv.opening OR NEW.payment_id IS NOT NULL OR NEW.cheque_id IS NOT NULL THEN RAISE EXCEPTION 'FIN_INVOICE_STATE'; END IF;
    IF EXISTS (
      SELECT 1 FROM (
        SELECT account_id, amount FROM finance_lines WHERE entry_id = NEW.id
        UNION ALL SELECT account_id, -amount FROM finance_invoice_lines WHERE invoice_id = inv.id
        UNION ALL SELECT id, inv.amount FROM finance_accounts WHERE company_id = inv.company_id AND purpose = 'SUPPLIERS'
      ) x GROUP BY account_id HAVING sum(amount) <> 0
    ) THEN
      RAISE EXCEPTION 'FIN_INVOICE_STATE';
    END IF;
    UPDATE finance_invoices SET status = 'OPEN' WHERE id = inv.id;
    NEW.supplier_id := inv.supplier_id;
  ELSIF NEW.source = 'REVERSAL' THEN
    SELECT * INTO undone FROM finance_entries WHERE id = NEW.reverses_entry_id;
    IF undone.invoice_id IS NOT NULL THEN UPDATE finance_invoices SET status = 'VOID' WHERE id = undone.invoice_id; END IF;
    NEW.supplier_id := undone.supplier_id;
  ELSIF NEW.payment_id IS NOT NULL THEN
    NEW.supplier_id := (SELECT supplier_id FROM finance_payments WHERE id = NEW.payment_id);
  ELSIF NEW.cheque_step = 'BOUNCE' THEN
    NEW.supplier_id := (SELECT p.supplier_id FROM finance_cheques c JOIN finance_payments p ON p.id = c.payment_id WHERE c.id = NEW.cheque_id);
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_entry_supplier BEFORE UPDATE ON finance_entries FOR EACH ROW WHEN (NEW.status = 'POSTED') EXECUTE FUNCTION finance_entry_supplier();
--> statement-breakpoint

-- An invoice's facts never change; only its due date and Tax Authority ID may. pg_trigger_depth() > 1 means its entry's trigger is doing it.
CREATE FUNCTION finance_invoice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'FIN_INVOICE_STATE'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status::text <> (CASE WHEN NEW.opening THEN 'OPEN' ELSE 'NEW' END) THEN RAISE EXCEPTION 'FIN_INVOICE_STATE'; END IF;
    RETURN NEW;
  END IF;
  IF (NEW.company_id, NEW.number, NEW.supplier_id, NEW.supplier_number, NEW.number_key, NEW.number_like, NEW.date, NEW.memo, NEW.amount, NEW.opening)
     IS DISTINCT FROM (OLD.company_id, OLD.number, OLD.supplier_id, OLD.supplier_number, OLD.number_key, OLD.number_like, OLD.date, OLD.memo, OLD.amount, OLD.opening)
     OR (OLD.status = 'VOID') THEN
    RAISE EXCEPTION 'FIN_INVOICE_STATE';
  END IF;
  IF NEW.status <> OLD.status THEN
    IF pg_trigger_depth() = 1 AND NOT (OLD.opening AND NEW.status = 'VOID') THEN RAISE EXCEPTION 'FIN_INVOICE_STATE'; END IF;
    IF NEW.status = 'VOID' AND EXISTS (SELECT 1 FROM finance_settlements WHERE invoice_id = NEW.id AND finance_payment_live(payment_id)) THEN RAISE EXCEPTION 'FIN_INVOICE_PAID'; END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_invoice_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_invoices FOR EACH ROW EXECUTE FUNCTION finance_invoice_guard();
--> statement-breakpoint

-- Every invoice is booked by the time its transaction ends, and those from before the books are inside the opening balance.
CREATE FUNCTION finance_invoice_booked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.opening THEN
    IF (SELECT coalesce(sum(amount), 0) FROM finance_invoices WHERE company_id = NEW.company_id AND opening AND status <> 'VOID')
       > (SELECT coalesce(-sum(l.amount), 0) FROM finance_entries e JOIN finance_lines l ON l.entry_id = e.id JOIN finance_accounts a ON a.id = l.account_id
           WHERE e.company_id = NEW.company_id AND e.source = 'OPENING' AND e.status = 'POSTED' AND a.purpose = 'SUPPLIERS'
             AND NOT EXISTS (SELECT 1 FROM finance_entries r WHERE r.reverses_entry_id = e.id AND r.status = 'POSTED')) THEN
      RAISE EXCEPTION 'FIN_INVOICE_OPENING';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM finance_invoices WHERE id = NEW.id AND status = 'NEW') THEN
    RAISE EXCEPTION 'FIN_INVOICE_STATE';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER finance_invoice_booked AFTER INSERT ON finance_invoices DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_invoice_booked();
--> statement-breakpoint

CREATE FUNCTION finance_invoice_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' OR NOT EXISTS (SELECT 1 FROM finance_invoices WHERE id = NEW.invoice_id AND status = 'NEW') THEN RAISE EXCEPTION 'FIN_INVOICE_STATE'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_invoice_line_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_invoice_lines FOR EACH ROW EXECUTE FUNCTION finance_invoice_line_guard();
--> statement-breakpoint

-- What goes to an invoice is never more than the invoice, nor more than the payment gives the supplier. An approved payment keeps what was approved.
CREATE FUNCTION finance_settlement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv finance_invoices%ROWTYPE;
  pay finance_payments%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
  SELECT * INTO pay FROM finance_payments WHERE id = (CASE TG_OP WHEN 'DELETE' THEN OLD.payment_id ELSE NEW.payment_id END) FOR UPDATE;
  IF pay.status NOT IN ('PENDING', 'PAID') THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  SELECT * INTO inv FROM finance_invoices WHERE id = NEW.invoice_id FOR UPDATE;
  IF inv.status <> 'OPEN' OR inv.supplier_id IS DISTINCT FROM pay.supplier_id THEN RAISE EXCEPTION 'FIN_INVOICE_STATE'; END IF;
  IF NOT finance_payment_live(pay.id) THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
  IF NEW.amount + (SELECT coalesce(sum(amount), 0) FROM finance_settlements WHERE invoice_id = inv.id AND finance_payment_live(payment_id)) > inv.amount
     OR NEW.amount + (SELECT coalesce(sum(amount), 0) FROM finance_settlements WHERE payment_id = pay.id)
        > (SELECT coalesce(sum(l.amount), 0) FROM finance_payment_lines l JOIN finance_accounts a ON a.id = l.account_id WHERE l.payment_id = pay.id AND a.purpose = 'SUPPLIERS') THEN
    RAISE EXCEPTION 'FIN_INVOICE_OVERPAID';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_settlement_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_settlements FOR EACH ROW EXECUTE FUNCTION finance_settlement_guard();
--> statement-breakpoint

CREATE TRIGGER finance_invoices_no_truncate BEFORE TRUNCATE ON finance_invoices FOR EACH STATEMENT EXECUTE FUNCTION finance_refuse();
--> statement-breakpoint

-- The same as before, and who is paid is part of what was approved.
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
  ELSIF (NEW.payee, NEW.memo, NEW.money_account_id, NEW.amount, NEW.already_paid, NEW.due_date, NEW.prepared_by, NEW.cheque_number, NEW.cheque_bank_id, NEW.pass_cheque_id, NEW.supplier_id)
        IS DISTINCT FROM (OLD.payee, OLD.memo, OLD.money_account_id, OLD.amount, OLD.already_paid, OLD.due_date, OLD.prepared_by, OLD.cheque_number, OLD.cheque_bank_id, OLD.pass_cheque_id, OLD.supplier_id) THEN
    RAISE EXCEPTION 'FIN_PAYMENT_STATE';
  END IF;
  IF NEW.status = 'APPROVED' AND NOT finance_is_approved(NEW.id, NEW.version) THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
  IF NEW.status = 'PAID' AND OLD.status <> 'APPROVED' THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
  RETURN NEW;
END $$;
