CREATE TYPE "public"."cheque_direction" AS ENUM('IN', 'OUT');--> statement-breakpoint
CREATE TYPE "public"."cheque_status" AS ENUM('NEW', 'WAITING', 'CLEARED', 'BOUNCED', 'PASSED', 'CANCELLED');--> statement-breakpoint
ALTER TYPE "public"."entry_source" ADD VALUE 'CHEQUE';--> statement-breakpoint
CREATE TABLE "finance_cheques" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"direction" "cheque_direction" NOT NULL,
	"status" "cheque_status" DEFAULT 'NEW' NOT NULL,
	"number" text NOT NULL,
	"bank" text NOT NULL,
	"party" text NOT NULL,
	"amount" bigint NOT NULL,
	"due_date" date NOT NULL,
	"hold_account_id" uuid NOT NULL,
	"from_account_id" uuid,
	"bank_account_id" uuid,
	"opening" boolean DEFAULT false NOT NULL,
	"payment_id" uuid,
	"last_entry_id" uuid,
	"since" date NOT NULL,
	"remind_at" timestamp with time zone,
	"remind_reason" text,
	"last_sent_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_cheques_amount" CHECK ("finance_cheques"."amount" > 0),
	CONSTRAINT "finance_cheques_sides" CHECK (("finance_cheques"."direction" = 'IN' and "finance_cheques"."from_account_id" is not null) or ("finance_cheques"."direction" = 'OUT' and "finance_cheques"."bank_account_id" is not null and ("finance_cheques"."from_account_id" is not null) = "finance_cheques"."opening"))
);
--> statement-breakpoint
ALTER TABLE "finance_entries" ADD COLUMN "cheque_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD COLUMN "cheque_step" text;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD COLUMN "cheque_number" text;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD COLUMN "cheque_bank_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD COLUMN "pass_cheque_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_cheques" ADD CONSTRAINT "finance_cheques_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_cheques" ADD CONSTRAINT "finance_cheques_hold_account_id_finance_accounts_id_fk" FOREIGN KEY ("hold_account_id") REFERENCES "public"."finance_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_cheques" ADD CONSTRAINT "finance_cheques_from_account_id_finance_accounts_id_fk" FOREIGN KEY ("from_account_id") REFERENCES "public"."finance_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_cheques" ADD CONSTRAINT "finance_cheques_bank_account_id_finance_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."finance_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_cheques" ADD CONSTRAINT "finance_cheques_payment_id_finance_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."finance_payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_cheques" ADD CONSTRAINT "finance_cheques_last_entry_id_finance_entries_id_fk" FOREIGN KEY ("last_entry_id") REFERENCES "public"."finance_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_cheques" ADD CONSTRAINT "finance_cheques_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_cheques_page_idx" ON "finance_cheques" USING btree ("company_id","status","due_date","id");--> statement-breakpoint
CREATE UNIQUE INDEX "finance_cheques_out_uq" ON "finance_cheques" USING btree ("bank_account_id","number") WHERE "finance_cheques"."direction" = 'OUT' and "finance_cheques"."status" <> 'CANCELLED';--> statement-breakpoint
CREATE UNIQUE INDEX "finance_cheques_in_uq" ON "finance_cheques" USING btree ("company_id","number",lower("bank"),lower("party")) WHERE "finance_cheques"."direction" = 'IN' and "finance_cheques"."status" <> 'CANCELLED';--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_cheque_id_finance_cheques_id_fk" FOREIGN KEY ("cheque_id") REFERENCES "public"."finance_cheques"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_cheque_bank_id_finance_accounts_id_fk" FOREIGN KEY ("cheque_bank_id") REFERENCES "public"."finance_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_pass_cheque_id_finance_cheques_id_fk" FOREIGN KEY ("pass_cheque_id") REFERENCES "public"."finance_cheques"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_entries_cheque_idx" ON "finance_entries" USING btree ("cheque_id") WHERE "finance_entries"."cheque_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "finance_payments_pass_uq" ON "finance_payments" USING btree ("pass_cheque_id") WHERE "finance_payments"."status" in ('PENDING', 'APPROVED');--> statement-breakpoint
CREATE UNIQUE INDEX "finance_payments_cheque_uq" ON "finance_payments" USING btree ("cheque_bank_id","cheque_number") WHERE "finance_payments"."status" in ('PENDING', 'APPROVED');--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_cheque" CHECK (("finance_payments"."cheque_number" is null) = ("finance_payments"."cheque_bank_id" is null) and ("finance_payments"."cheque_number" is null or "finance_payments"."pass_cheque_id" is null));