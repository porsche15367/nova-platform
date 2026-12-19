-- Lead history is append-only: nobody, not even an admin through the app, can edit or delete it.
CREATE OR REPLACE FUNCTION lead_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'lead_events is append-only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER lead_events_no_update BEFORE UPDATE OR DELETE ON lead_events
  FOR EACH ROW EXECUTE FUNCTION lead_events_append_only();
--> statement-breakpoint
CREATE TRIGGER lead_events_no_truncate BEFORE TRUNCATE ON lead_events
  FOR EACH STATEMENT EXECUTE FUNCTION lead_events_append_only();
