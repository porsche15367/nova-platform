-- The history of a deal's collection can't be edited, and a client's payment can only be marked as removed, once.
CREATE TRIGGER collection_events_append_only BEFORE UPDATE OR DELETE ON collection_events FOR EACH ROW EXECUTE FUNCTION finance_refuse();
--> statement-breakpoint
CREATE TRIGGER collection_events_no_truncate BEFORE TRUNCATE ON collection_events FOR EACH STATEMENT EXECUTE FUNCTION finance_refuse();
--> statement-breakpoint
CREATE FUNCTION client_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'client_payments is append-only'; END IF;
  IF OLD.removed_at IS NOT NULL
    OR (NEW.id, NEW.company_id, NEW.deal_id, NEW.paid_on, NEW.amount, NEW.proof_id, NEW.recorded_by, NEW.created_at)
      IS DISTINCT FROM (OLD.id, OLD.company_id, OLD.deal_id, OLD.paid_on, OLD.amount, OLD.proof_id, OLD.recorded_by, OLD.created_at)
    OR NEW.note IS DISTINCT FROM OLD.note
    OR NEW.removed_at IS NULL OR NEW.removed_by IS NULL OR NEW.removed_reason IS NULL
  THEN RAISE EXCEPTION 'A recorded client payment can only be removed, with a reason'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER client_payment_guard BEFORE UPDATE OR DELETE ON client_payments FOR EACH ROW EXECUTE FUNCTION client_payment_guard();
--> statement-breakpoint
CREATE TRIGGER client_payments_no_truncate BEFORE TRUNCATE ON client_payments FOR EACH STATEMENT EXECUTE FUNCTION finance_refuse();
