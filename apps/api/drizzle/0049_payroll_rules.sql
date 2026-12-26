-- Payroll. A month's payslips are fixed when they go to the CEO, its entry books exactly what they say, and a share of
-- commission is paid once: through a payment to the team, or approved into a salary.

UPDATE finance_accounts SET purpose = CASE code WHEN '1202' THEN 'ADVANCES' WHEN '2103' THEN 'SALARIES_DUE' WHEN '2203' THEN 'SALARY_TAX' WHEN '2204' THEN 'INSURANCE' WHEN '5301' THEN 'SALARIES' ELSE 'INSURANCE_COST' END
 WHERE ((code = '1202' AND type = 'ASSET') OR (code IN ('2103', '2203', '2204') AND type = 'LIABILITY') OR (code IN ('5301', '5302') AND type = 'EXPENSE')) AND is_leaf AND active AND money_kind IS NULL AND purpose IS NULL;
--> statement-breakpoint

-- What of a share is spoken for: paid or being paid to the team, or approved for a salary.
CREATE OR REPLACE FUNCTION team_share_used(entry uuid, person uuid) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT ((SELECT coalesce(sum(amount), 0) FROM team_payouts WHERE entry_id = entry AND user_id = person AND finance_payment_live(payment_id))
        + (SELECT coalesce(sum(amount), 0) FROM commission_approvals WHERE entry_id = entry AND user_id = person))::bigint
$$;
--> statement-breakpoint

CREATE FUNCTION commission_approval_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  part uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.run_id IS NOT NULL THEN RAISE EXCEPTION 'FIN_SHARE_PAID'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    -- Only the payroll that pays it can change.
    IF (NEW.id, NEW.company_id, NEW.entry_id, NEW.user_id, NEW.amount, NEW.approved_by, NEW.approved_on) IS DISTINCT FROM (OLD.id, OLD.company_id, OLD.entry_id, OLD.user_id, OLD.amount, OLD.approved_by, OLD.approved_on)
       OR (OLD.run_id IS NOT NULL AND NEW.run_id IS NOT NULL AND NEW.run_id <> OLD.run_id) THEN
      RAISE EXCEPTION 'FIN_SHARE_STATE';
    END IF;
    RETURN NEW;
  END IF;
  SELECT part_id INTO part FROM commission_shares WHERE entry_id = NEW.entry_id AND user_id = NEW.user_id AND company_id = NEW.company_id;
  -- One at a time for a part, as when the team is paid.
  PERFORM 1 FROM commission_parts WHERE id = part FOR UPDATE;
  IF part IS NULL OR commission_share_live(part) IS DISTINCT FROM NEW.entry_id THEN RAISE EXCEPTION 'FIN_SHARE_STATE'; END IF;
  IF NEW.approved_by = NEW.user_id THEN RAISE EXCEPTION 'FIN_OWN_PAYOUT'; END IF;
  IF NEW.amount + team_share_used(NEW.entry_id, NEW.user_id) > team_share_released(NEW.entry_id, NEW.user_id) THEN RAISE EXCEPTION 'FIN_PAYOUT_OVER'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE TRIGGER commission_approval_guard BEFORE INSERT OR UPDATE OR DELETE ON commission_approvals FOR EACH ROW EXECUTE FUNCTION commission_approval_guard();
--> statement-breakpoint

-- A payslip, an extra and a repayment are written only while the payroll is a draft. After that, only the note that the person was told.
CREATE FUNCTION payroll_part_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  run uuid := CASE TG_OP WHEN 'DELETE' THEN OLD.run_id ELSE NEW.run_id END;
BEGIN
  IF TG_TABLE_NAME = 'payroll_slips' AND TG_OP = 'UPDATE' THEN
    IF to_jsonb(NEW) - 'told_at' IS DISTINCT FROM to_jsonb(OLD) - 'told_at' THEN RAISE EXCEPTION 'FIN_PAYROLL_STATE'; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' OR (SELECT status FROM payroll_runs WHERE id = run FOR SHARE) IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'FIN_PAYROLL_STATE'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE TRIGGER payroll_part_guard BEFORE INSERT OR UPDATE OR DELETE ON payroll_slips FOR EACH ROW EXECUTE FUNCTION payroll_part_guard();
--> statement-breakpoint
CREATE TRIGGER payroll_part_guard BEFORE INSERT OR UPDATE OR DELETE ON payroll_extras FOR EACH ROW EXECUTE FUNCTION payroll_part_guard();
--> statement-breakpoint
CREATE TRIGGER payroll_part_guard BEFORE INSERT OR UPDATE OR DELETE ON advance_repayments FOR EACH ROW EXECUTE FUNCTION payroll_part_guard();
--> statement-breakpoint

-- The entry of a payroll owes people exactly what their payslips say, and takes the commission and the advances off their accounts.
CREATE FUNCTION finance_entry_payroll() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  run payroll_runs%ROWTYPE;
  undone finance_entries%ROWTYPE;
BEGIN
  IF (NEW.source::text = 'PAYROLL') <> (NEW.payroll_run_id IS NOT NULL) THEN RAISE EXCEPTION 'FIN_PAYROLL_STATE'; END IF;
  IF NEW.payroll_run_id IS NOT NULL THEN
    SELECT * INTO run FROM payroll_runs WHERE id = NEW.payroll_run_id FOR UPDATE;
    IF run.company_id <> NEW.company_id OR run.status <> 'PENDING' THEN RAISE EXCEPTION 'FIN_PAYROLL_STATE'; END IF;
    IF EXISTS (
      SELECT 1 FROM (
        SELECT a.purpose, l.amount FROM finance_lines l JOIN finance_accounts a ON a.id = l.account_id WHERE l.entry_id = NEW.id AND a.purpose IN ('SALARIES_DUE', 'TEAM_OWED', 'ADVANCES')
        UNION ALL SELECT 'SALARIES_DUE', net FROM payroll_slips WHERE run_id = run.id
        UNION ALL SELECT 'TEAM_OWED', -amount FROM commission_approvals WHERE run_id = run.id
        UNION ALL SELECT 'ADVANCES', amount FROM advance_repayments WHERE run_id = run.id
      ) x GROUP BY purpose HAVING sum(amount) <> 0
    ) THEN
      RAISE EXCEPTION 'FIN_PAYROLL_STATE';
    END IF;
  ELSIF NEW.source = 'REVERSAL' THEN
    SELECT * INTO undone FROM finance_entries WHERE id = NEW.reverses_entry_id;
    IF undone.payroll_run_id IS NOT NULL AND EXISTS (SELECT 1 FROM finance_payments p WHERE p.payroll_run_id = undone.payroll_run_id AND finance_payment_live(p.id)) THEN RAISE EXCEPTION 'FIN_PAYROLL_PAID'; END IF;
    -- A payroll is taken back from its own page, which also frees its payslips.
    IF undone.payroll_run_id IS NOT NULL AND EXISTS (SELECT 1 FROM payroll_runs WHERE id = undone.payroll_run_id AND entry_id = undone.id) THEN RAISE EXCEPTION 'FIN_PAYROLL_STATE'; END IF;
    IF EXISTS (SELECT 1 FROM commission_approvals WHERE entry_id = NEW.reverses_entry_id) THEN RAISE EXCEPTION 'FIN_SHARE_PAID'; END IF;
    IF undone.payment_id IS NOT NULL AND EXISTS (SELECT 1 FROM finance_payments p JOIN advance_repayments r ON r.advance_id = p.advance_id WHERE p.id = undone.payment_id) THEN RAISE EXCEPTION 'FIN_ADVANCE_REPAID'; END IF;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_entry_payroll AFTER UPDATE ON finance_entries FOR EACH ROW WHEN (NEW.status = 'POSTED') EXECUTE FUNCTION finance_entry_payroll();
--> statement-breakpoint

-- What a payment is for stays with it, and the payment of a payroll is changed only by taking the payroll back.
CREATE FUNCTION finance_payment_payroll() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.payroll_run_id, NEW.pay_method, NEW.advance_id) IS DISTINCT FROM (OLD.payroll_run_id, OLD.pay_method, OLD.advance_id) OR (OLD.payroll_run_id IS NOT NULL AND NEW.version <> OLD.version) THEN
    RAISE EXCEPTION 'FIN_PAYROLL_STATE';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_payment_payroll BEFORE UPDATE ON finance_payments FOR EACH ROW EXECUTE FUNCTION finance_payment_payroll();
