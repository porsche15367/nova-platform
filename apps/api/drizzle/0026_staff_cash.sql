ALTER TYPE "public"."entry_source" ADD VALUE 'SETTLEMENT';--> statement-breakpoint
CREATE TABLE "finance_staff_cash" (
	"payment_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"left_over" bigint NOT NULL,
	"settle_by" date NOT NULL,
	"remind_at" timestamp with time zone,
	"remind_reason" text,
	"last_sent_at" timestamp with time zone,
	CONSTRAINT "finance_staff_cash_left" CHECK ("finance_staff_cash"."left_over" between 0 and "finance_staff_cash"."amount")
);
--> statement-breakpoint
ALTER TABLE "finance_entries" ADD COLUMN "settles_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD COLUMN "settle_by" date;--> statement-breakpoint
ALTER TABLE "finance_staff_cash" ADD CONSTRAINT "finance_staff_cash_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_staff_cash" ADD CONSTRAINT "finance_staff_cash_payment_fk" FOREIGN KEY ("payment_id","company_id") REFERENCES "public"."finance_payments"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_staff_cash_open_idx" ON "finance_staff_cash" USING btree ("company_id","settle_by") WHERE "finance_staff_cash"."left_over" > 0;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_settles_id_finance_payments_id_fk" FOREIGN KEY ("settles_id") REFERENCES "public"."finance_payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_entries_settles_idx" ON "finance_entries" USING btree ("settles_id") WHERE "finance_entries"."settles_id" is not null;--> statement-breakpoint
UPDATE "finance_accounts" SET "purpose" = 'STAFF_CASH' WHERE "code" = '1206' AND "type" = 'ASSET' AND "is_leaf" AND "active";