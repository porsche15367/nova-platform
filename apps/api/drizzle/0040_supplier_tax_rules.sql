-- Tax held back from suppliers. A payment settles the invoices in full, and what the supplier doesn't get is owed to the Tax Authority:
-- one line below zero. The entry, the cheque and undoing either already follow the payment's lines.

UPDATE finance_accounts SET purpose = 'TAX_HELD'
 WHERE code = '2202' AND type = 'LIABILITY' AND is_leaf AND active AND money_kind IS NULL AND purpose IS NULL;
--> statement-breakpoint

UPDATE finance_accounts SET purpose = 'VAT_IN'
 WHERE code = '1203' AND type = 'ASSET' AND is_leaf AND active AND money_kind IS NULL AND purpose IS NULL;
--> statement-breakpoint

CREATE FUNCTION finance_payment_line_held() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM finance_payments p JOIN finance_accounts a ON a.id = NEW.account_id WHERE p.id = NEW.payment_id AND p.held_kind IS NOT NULL AND a.purpose = 'TAX_HELD')
     OR EXISTS (SELECT 1 FROM finance_payment_lines WHERE payment_id = NEW.payment_id AND amount < 0 AND id <> NEW.id) THEN
    RAISE EXCEPTION 'FIN_TAX_HELD';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_payment_line_held BEFORE INSERT OR UPDATE ON finance_payment_lines FOR EACH ROW WHEN (NEW.amount < 0) EXECUTE FUNCTION finance_payment_line_held();
--> statement-breakpoint

-- The same as before, and the tax held back is part of what was approved.
CREATE OR REPLACE FUNCTION finance_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' OR NEW.version <> 1 THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('PAID', 'CANCELLED') THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
  IF (NEW.company_id, NEW.number, NEW.kind, NEW.reverses_entry_id, NEW.regular_id, NEW.regular_due) IS DISTINCT FROM (OLD.company_id, OLD.number, OLD.kind, OLD.reverses_entry_id, OLD.regular_id, OLD.regular_due) THEN
    RAISE EXCEPTION 'FIN_PAYMENT_STATE';
  END IF;
  IF NEW.version <> OLD.version THEN
    IF NEW.version <> OLD.version + 1 OR NEW.status <> 'PENDING' THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
  ELSIF (NEW.payee, NEW.memo, NEW.money_account_id, NEW.amount, NEW.already_paid, NEW.due_date, NEW.prepared_by, NEW.cheque_number, NEW.cheque_bank_id, NEW.pass_cheque_id, NEW.supplier_id, NEW.settle_by, NEW.team_user_id, NEW.held_kind)
        IS DISTINCT FROM (OLD.payee, OLD.memo, OLD.money_account_id, OLD.amount, OLD.already_paid, OLD.due_date, OLD.prepared_by, OLD.cheque_number, OLD.cheque_bank_id, OLD.pass_cheque_id, OLD.supplier_id, OLD.settle_by, OLD.team_user_id, OLD.held_kind) THEN
    RAISE EXCEPTION 'FIN_PAYMENT_STATE';
  END IF;
  IF NEW.status = 'APPROVED' AND NOT finance_is_approved(NEW.id, NEW.version) THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
  IF NEW.status = 'PAID' AND OLD.status <> 'APPROVED' THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
  RETURN NEW;
END $$;
