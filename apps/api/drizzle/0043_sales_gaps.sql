ALTER TYPE "public"."lead_event_type" ADD VALUE 'RESERVATION_EXTENDED';--> statement-breakpoint
ALTER TYPE "public"."lead_event_type" ADD VALUE 'RESERVATION_ENDED';--> statement-breakpoint
ALTER TYPE "public"."lead_event_type" ADD VALUE 'REFERRAL_CHANGED';--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "list_price" bigint;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "expires_on" date;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "expiry_warned_on" date;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "expiry_told_on" date;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "referred_by_client_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "referred_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "referred_by_name" text;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_referred_by_client_id_clients_id_fk" FOREIGN KEY ("referred_by_client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_referred_by_user_id_users_id_fk" FOREIGN KEY ("referred_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deals_lead_idx" ON "deals" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "deals_expiry_idx" ON "deals" USING btree ("expires_on") WHERE "deals"."kind" = 'RESERVATION' and "deals"."expires_on" is not null;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_one_referrer_ck" CHECK (num_nonnulls("leads"."referred_by_client_id", "leads"."referred_by_user_id", "leads"."referred_by_name") <= 1);--> statement-breakpoint
-- Reservations made before they had a last day get a full default period from today, so nobody is told at once that all of them are over.
UPDATE "deals" SET "expires_on" = (now() AT TIME ZONE 'Africa/Cairo')::date + 14 WHERE "kind" = 'RESERVATION' AND "finance_status" IN ('SENT_TO_FINANCE', 'IN_REVIEW');
