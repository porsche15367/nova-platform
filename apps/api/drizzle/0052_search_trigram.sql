-- Searches match any part of a name, phone or code (ILIKE '%text%'), which a plain index can't serve: each one read
-- the whole table. Trigram indexes serve them. Custom migration: drizzle-kit can't create the extension, and these
-- indexes are not in schema.ts, so later generated migrations leave them alone. pg_trgm is a trusted extension, so
-- the database owner may create it.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clients_name_trgm_idx" ON "clients" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clients_phone_trgm_idx" ON "clients" USING gin ("phone" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "properties_code_trgm_idx" ON "properties" USING gin ("code" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "properties_building_trgm_idx" ON "properties" USING gin ("building" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_name_trgm_idx" ON "users" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employees_name_trgm_idx" ON "employees" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "finance_entries_memo_trgm_idx" ON "finance_entries" USING gin ("memo" gin_trgm_ops);
