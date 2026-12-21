-- Guarded with IF NOT EXISTS on purpose: staging already had these columns and indexes from the PR 12
-- branch's earlier 0007_sweeper (same SQL), and its row may still be in __drizzle_migrations. Keep the guards.
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "auto_switch_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "callback_remind_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "callback_miss_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_clock_running_idx" ON "leads" USING btree ("clock_deadline") WHERE "leads"."clock_expired_at" is null and "leads"."clock_deadline" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_auto_switch_due_idx" ON "leads" USING btree ("auto_switch_due_at") WHERE "leads"."auto_switch_due_at" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_callback_remind_idx" ON "leads" USING btree ("callback_remind_at") WHERE "leads"."callback_remind_at" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_callback_miss_idx" ON "leads" USING btree ("callback_miss_at") WHERE "leads"."callback_miss_at" is not null;--> statement-breakpoint
-- Callbacks still ahead get their reminder due time, so the sweeper covers them too.
UPDATE "leads" SET "callback_remind_at" = "callback_at" WHERE "status" = 'CALL_BACK' AND "callback_at" > now();
