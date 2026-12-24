-- Paying the sales team. A share can be paid only as the developer's money arrives, and never twice.

-- What the developer really paid of a part: a cheque counts once it clears, or once it is passed on to pay someone else.
CREATE FUNCTION commission_cleared(part uuid) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT p.paid_before + coalesce((SELECT sum(rp.amount) FROM commission_receipt_parts rp JOIN commission_receipts r ON r.id = rp.receipt_id LEFT JOIN finance_cheques c ON c.id = r.cheque_id
      WHERE rp.part_id = p.id AND commission_receipt_live(r.id) AND (c.id IS NULL OR c.status IN ('CLEARED', 'PASSED'))), 0)::bigint
    FROM commission_parts p WHERE p.id = part
$$;
--> statement-breakpoint

-- How much of a share the developer's money allows: half the money, half the share.
CREATE FUNCTION team_share_released(entry uuid, person uuid) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN x.cleared >= x.total THEN x.amount ELSE floor(x.amount::numeric * x.cleared / x.total)::bigint END
    FROM (SELECT s.amount, c.amount AS total, commission_cleared(c.id) AS cleared FROM commission_shares s JOIN commission_parts c ON c.id = s.part_id WHERE s.entry_id = entry AND s.user_id = person) x
$$;
--> statement-breakpoint

CREATE FUNCTION team_share_used(entry uuid, person uuid) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(amount), 0)::bigint FROM team_payouts WHERE entry_id = entry AND user_id = person AND finance_payment_live(payment_id)
$$;
--> statement-breakpoint

-- An approved payment keeps what was approved.
CREATE FUNCTION team_payout_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pay finance_payments%ROWTYPE;
  part uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
  SELECT * INTO pay FROM finance_payments WHERE id = (CASE TG_OP WHEN 'DELETE' THEN OLD.payment_id ELSE NEW.payment_id END) FOR UPDATE;
  IF pay.status <> 'PENDING' THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  SELECT part_id INTO part FROM commission_shares WHERE entry_id = NEW.entry_id AND user_id = NEW.user_id AND company_id = NEW.company_id;
  -- One at a time for a part, so two payments can't take the same share.
  PERFORM 1 FROM commission_parts WHERE id = part FOR UPDATE;
  IF part IS NULL OR pay.team_user_id IS DISTINCT FROM NEW.user_id OR commission_share_live(part) IS DISTINCT FROM NEW.entry_id THEN RAISE EXCEPTION 'FIN_SHARE_STATE'; END IF;
  IF NEW.amount + team_share_used(NEW.entry_id, NEW.user_id) > team_share_released(NEW.entry_id, NEW.user_id) THEN RAISE EXCEPTION 'FIN_PAYOUT_OVER'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE TRIGGER team_payout_guard BEFORE INSERT OR UPDATE OR DELETE ON team_payouts FOR EACH ROW EXECUTE FUNCTION team_payout_guard();
--> statement-breakpoint

-- As it is paid: exactly the shares that were approved, and the developer's money is still there. A share that was paid can't be undone.
CREATE FUNCTION finance_entry_team() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  person uuid;
BEGIN
  IF NEW.source = 'PAYMENT' THEN
    SELECT team_user_id INTO person FROM finance_payments WHERE id = NEW.payment_id;
    IF person IS NOT NULL THEN
      IF EXISTS (
        SELECT 1 FROM (
          SELECT account_id, amount FROM finance_lines WHERE entry_id = NEW.id AND amount > 0
          UNION ALL SELECT a.id, -x.amount FROM team_payouts x JOIN finance_accounts a ON a.company_id = NEW.company_id AND a.purpose = 'TEAM_OWED' WHERE x.payment_id = NEW.payment_id
        ) y GROUP BY account_id HAVING sum(amount) <> 0
      ) THEN
        RAISE EXCEPTION 'FIN_SHARE_STATE';
      END IF;
      PERFORM 1 FROM commission_parts c WHERE c.id IN (SELECT s.part_id FROM team_payouts x JOIN commission_shares s ON s.entry_id = x.entry_id AND s.user_id = x.user_id WHERE x.payment_id = NEW.payment_id) ORDER BY c.id FOR UPDATE;
      IF EXISTS (SELECT 1 FROM team_payouts x WHERE x.payment_id = NEW.payment_id AND team_share_used(x.entry_id, x.user_id) > team_share_released(x.entry_id, x.user_id)) THEN RAISE EXCEPTION 'FIN_PAYOUT_OVER'; END IF;
    END IF;
  ELSIF NEW.source = 'REVERSAL' AND EXISTS (SELECT 1 FROM commission_shares WHERE entry_id = NEW.reverses_entry_id) THEN
    PERFORM 1 FROM commission_parts WHERE id = (SELECT share_part_id FROM finance_entries WHERE id = NEW.reverses_entry_id) FOR UPDATE;
    IF EXISTS (SELECT 1 FROM team_payouts WHERE entry_id = NEW.reverses_entry_id AND finance_payment_live(payment_id)) THEN RAISE EXCEPTION 'FIN_SHARE_PAID'; END IF;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_entry_team AFTER UPDATE ON finance_entries FOR EACH ROW WHEN (NEW.status = 'POSTED') EXECUTE FUNCTION finance_entry_team();
--> statement-breakpoint

-- The same as before, and which of the team is paid is part of what was approved.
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
  ELSIF (NEW.payee, NEW.memo, NEW.money_account_id, NEW.amount, NEW.already_paid, NEW.due_date, NEW.prepared_by, NEW.cheque_number, NEW.cheque_bank_id, NEW.pass_cheque_id, NEW.supplier_id, NEW.settle_by, NEW.team_user_id)
        IS DISTINCT FROM (OLD.payee, OLD.memo, OLD.money_account_id, OLD.amount, OLD.already_paid, OLD.due_date, OLD.prepared_by, OLD.cheque_number, OLD.cheque_bank_id, OLD.pass_cheque_id, OLD.supplier_id, OLD.settle_by, OLD.team_user_id) THEN
    RAISE EXCEPTION 'FIN_PAYMENT_STATE';
  END IF;
  IF NEW.status = 'APPROVED' AND NOT finance_is_approved(NEW.id, NEW.version) THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
  IF NEW.status = 'PAID' AND OLD.status <> 'APPROVED' THEN RAISE EXCEPTION 'FIN_NEEDS_APPROVAL'; END IF;
  RETURN NEW;
END $$;
