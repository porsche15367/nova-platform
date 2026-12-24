-- Tax. The rates are entered by the accountant, and until then there is no tax. VAT on a commission is an entry of its own,
-- so the day it is recorded can move without touching the commission.

UPDATE finance_accounts SET purpose = 'VAT_OUT'
 WHERE code = '2201' AND type = 'LIABILITY' AND is_leaf AND active AND money_kind IS NULL AND purpose IS NULL;
--> statement-breakpoint

ALTER TABLE commission_parts ADD CONSTRAINT commission_parts_vat CHECK (vat >= 0);
--> statement-breakpoint

-- Null when no rate has started by that day.
CREATE FUNCTION tax_rate(company uuid, what text, day date) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT percent FROM tax_rates WHERE company_id = company AND kind = what AND starts_on <= day ORDER BY starts_on DESC, created_at DESC LIMIT 1
$$;
--> statement-breakpoint

CREATE TRIGGER tax_rates_fixed BEFORE UPDATE OR DELETE ON tax_rates FOR EACH ROW EXECUTE FUNCTION finance_refuse();
--> statement-breakpoint

CREATE FUNCTION finance_entry_vat() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  part commission_parts%ROWTYPE;
  undone finance_entries%ROWTYPE;
  added bigint;
BEGIN
  IF (NEW.source::text = 'VAT') <> (NEW.vat_part_id IS NOT NULL) THEN RAISE EXCEPTION 'FIN_VAT_STATE'; END IF;
  IF NEW.vat_part_id IS NOT NULL THEN
    SELECT * INTO part FROM commission_parts WHERE id = NEW.vat_part_id FOR UPDATE;
    IF part.company_id <> NEW.company_id OR part.earned_on IS NULL OR part.opening OR part.vat <> 0 THEN RAISE EXCEPTION 'FIN_VAT_STATE'; END IF;
    SELECT sum(l.amount) INTO added FROM finance_lines l JOIN finance_accounts a ON a.id = l.account_id WHERE l.entry_id = NEW.id AND a.purpose = 'DEVELOPERS';
    IF coalesce(added, 0) <= 0 OR EXISTS (SELECT 1 FROM finance_lines l JOIN finance_accounts a ON a.id = l.account_id WHERE l.entry_id = NEW.id AND a.purpose IS DISTINCT FROM 'DEVELOPERS' AND a.purpose IS DISTINCT FROM 'VAT_OUT') THEN
      RAISE EXCEPTION 'FIN_VAT_STATE';
    END IF;
    UPDATE commission_parts SET vat = added WHERE id = part.id;
  ELSIF NEW.source = 'REVERSAL' THEN
    SELECT * INTO undone FROM finance_entries WHERE id = NEW.reverses_entry_id;
    IF undone.vat_part_id IS NOT NULL THEN
      SELECT * INTO part FROM commission_parts WHERE id = undone.vat_part_id FOR UPDATE;
      IF commission_received(part.id) > part.amount THEN RAISE EXCEPTION 'FIN_COMMISSION_PAID'; END IF;
      UPDATE commission_parts SET vat = 0 WHERE id = part.id;
    ELSIF undone.commission_part_id IS NOT NULL AND EXISTS (SELECT 1 FROM commission_parts WHERE id = undone.commission_part_id AND vat > 0) THEN
      RAISE EXCEPTION 'FIN_COMMISSION_VAT';
    END IF;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

CREATE TRIGGER finance_entry_vat AFTER UPDATE ON finance_entries FOR EACH ROW WHEN (NEW.status = 'POSTED') EXECUTE FUNCTION finance_entry_vat();
--> statement-breakpoint

-- The same as before, and what the developer owes on a part includes its VAT.
CREATE OR REPLACE FUNCTION commission_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  part commission_parts%ROWTYPE;
BEGIN
  SELECT * INTO part FROM commission_parts WHERE id = NEW.part_id FOR UPDATE;
  IF part.company_id <> (SELECT company_id FROM commission_receipts WHERE id = NEW.receipt_id) OR part.earned_on IS NULL THEN RAISE EXCEPTION 'FIN_COMMISSION_STATE'; END IF;
  IF commission_received(part.id) + NEW.amount > part.amount + part.vat THEN RAISE EXCEPTION 'FIN_COMMISSION_OVER'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION commission_cheque_back() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM commission_receipts r JOIN commission_receipt_parts rp ON rp.receipt_id = r.id JOIN commission_parts p ON p.id = rp.part_id
     WHERE r.cheque_id = NEW.id AND (p.earned_on IS NULL OR commission_received(p.id) > p.amount + p.vat)
  ) THEN
    RAISE EXCEPTION 'FIN_COMMISSION_OVER';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION team_share_released(entry uuid, person uuid) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN x.cleared >= x.total THEN x.amount ELSE floor(x.amount::numeric * x.cleared / x.total)::bigint END
    FROM (SELECT s.amount, c.amount + c.vat AS total, commission_cleared(c.id) AS cleared FROM commission_shares s JOIN commission_parts c ON c.id = s.part_id WHERE s.entry_id = entry AND s.user_id = person) x
$$;
