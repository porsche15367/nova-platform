CREATE TYPE "public"."payment_kind" AS ENUM('PAYMENT', 'REVERSAL');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('PENDING', 'APPROVED', 'REJECTED', 'PAID', 'CANCELLED');--> statement-breakpoint
ALTER TYPE "public"."entry_source" ADD VALUE 'PAYMENT';--> statement-breakpoint
CREATE TABLE "finance_approvals" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"decision" text NOT NULL,
	"reason" text,
	"decided_by" uuid NOT NULL,
	"standing_in_for" uuid,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_approvals_decision" CHECK ("finance_approvals"."decision" in ('APPROVED', 'REJECTED'))
);
--> statement-breakpoint
CREATE TABLE "finance_handovers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"from_user_id" uuid NOT NULL,
	"to_user_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "finance_handovers_dates" CHECK ("finance_handovers"."start_date" <= "finance_handovers"."end_date")
);
--> statement-breakpoint
CREATE TABLE "finance_payment_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"account_is_leaf" boolean DEFAULT true NOT NULL,
	"position" integer NOT NULL,
	"amount" bigint NOT NULL,
	"memo" text,
	CONSTRAINT "finance_payment_lines_leaf" CHECK ("finance_payment_lines"."account_is_leaf"),
	CONSTRAINT "finance_payment_lines_amount" CHECK ("finance_payment_lines"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "finance_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"kind" "payment_kind" DEFAULT 'PAYMENT' NOT NULL,
	"status" "payment_status" DEFAULT 'PENDING' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"payee" text NOT NULL,
	"memo" text NOT NULL,
	"money_account_id" uuid,
	"money_account_is_leaf" boolean DEFAULT true NOT NULL,
	"amount" bigint NOT NULL,
	"already_paid" boolean DEFAULT false NOT NULL,
	"due_date" date,
	"reverses_entry_id" uuid,
	"paid_on" date,
	"reference" text,
	"prepared_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_payments_company_key" UNIQUE("id","company_id"),
	CONSTRAINT "finance_payments_number_uq" UNIQUE("company_id","number"),
	CONSTRAINT "finance_payments_leaf" CHECK ("finance_payments"."money_account_is_leaf"),
	CONSTRAINT "finance_payments_amount" CHECK ("finance_payments"."amount" > 0),
	CONSTRAINT "finance_payments_kind" CHECK (("finance_payments"."kind" = 'PAYMENT') = ("finance_payments"."money_account_id" is not null) and ("finance_payments"."kind" = 'REVERSAL') = ("finance_payments"."reverses_entry_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "finance_books" ADD COLUMN "approver_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_books" ADD COLUMN "next_payment_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD COLUMN "payment_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_approvals" ADD CONSTRAINT "finance_approvals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_approvals" ADD CONSTRAINT "finance_approvals_payment_id_finance_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."finance_payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_approvals" ADD CONSTRAINT "finance_approvals_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_approvals" ADD CONSTRAINT "finance_approvals_standing_in_for_users_id_fk" FOREIGN KEY ("standing_in_for") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_handovers" ADD CONSTRAINT "finance_handovers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_handovers" ADD CONSTRAINT "finance_handovers_from_user_id_users_id_fk" FOREIGN KEY ("from_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_handovers" ADD CONSTRAINT "finance_handovers_to_user_id_users_id_fk" FOREIGN KEY ("to_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_payment_lines" ADD CONSTRAINT "finance_payment_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_payment_lines" ADD CONSTRAINT "finance_payment_lines_payment_fk" FOREIGN KEY ("payment_id","company_id") REFERENCES "public"."finance_payments"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_payment_lines" ADD CONSTRAINT "finance_payment_lines_account_fk" FOREIGN KEY ("account_id","company_id","account_is_leaf") REFERENCES "public"."finance_accounts"("id","company_id","is_leaf") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_reverses_entry_id_finance_entries_id_fk" FOREIGN KEY ("reverses_entry_id") REFERENCES "public"."finance_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_prepared_by_users_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_account_fk" FOREIGN KEY ("money_account_id","company_id","money_account_is_leaf") REFERENCES "public"."finance_accounts"("id","company_id","is_leaf") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_approvals_payment_idx" ON "finance_approvals" USING btree ("payment_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "finance_handovers_company_idx" ON "finance_handovers" USING btree ("company_id","end_date");--> statement-breakpoint
CREATE INDEX "finance_payment_lines_payment_idx" ON "finance_payment_lines" USING btree ("payment_id","position");--> statement-breakpoint
CREATE INDEX "finance_payment_lines_account_idx" ON "finance_payment_lines" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "finance_payments_page_idx" ON "finance_payments" USING btree ("company_id","number" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "finance_payments_status_idx" ON "finance_payments" USING btree ("company_id","status","number" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "finance_payments_account_idx" ON "finance_payments" USING btree ("money_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "finance_payments_reversal_uq" ON "finance_payments" USING btree ("reverses_entry_id") WHERE "finance_payments"."status" in ('PENDING', 'APPROVED');--> statement-breakpoint
ALTER TABLE "finance_books" ADD CONSTRAINT "finance_books_approver_id_users_id_fk" FOREIGN KEY ("approver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_payment_id_finance_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."finance_payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_payment_uq" UNIQUE("payment_id");