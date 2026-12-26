ALTER TYPE "public"."entry_source" ADD VALUE 'PAYROLL';--> statement-breakpoint
CREATE TABLE "advance_repayments" (
	"advance_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "advance_repayments_advance_id_run_id_pk" PRIMARY KEY("advance_id","run_id"),
	CONSTRAINT "advance_repayments_amount_ck" CHECK ("advance_repayments"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "commission_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"approved_by" uuid NOT NULL,
	"approved_on" date NOT NULL,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commission_approvals_amount_ck" CHECK ("commission_approvals"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "employee_advances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"months" integer NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'ASKED' NOT NULL,
	"asked_by" uuid NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_advances_ck" CHECK ("employee_advances"."amount" > 0 and "employee_advances"."months" between 1 and 24)
);
--> statement-breakpoint
CREATE TABLE "payroll_extras" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"reason" text NOT NULL,
	"added_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_extras_amount_ck" CHECK ("payroll_extras"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "payroll_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"month" text NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"from_day" date,
	"through_day" date,
	"prepared_by" uuid,
	"sent_at" timestamp with time zone,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"note" text,
	"entry_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_runs_month_uq" UNIQUE("company_id","month"),
	CONSTRAINT "payroll_runs_ck" CHECK ("payroll_runs"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and ("payroll_runs"."status" = 'DRAFT') = ("payroll_runs"."sent_at" is null) and ("payroll_runs"."status" = 'APPROVED') = ("payroll_runs"."entry_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "payroll_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"first_month" text NOT NULL,
	"pay_day" integer NOT NULL,
	"bank_account_id" uuid,
	"cash_account_id" uuid,
	"free_minutes" integer,
	"tax" boolean NOT NULL,
	"insurance" boolean NOT NULL,
	"law" jsonb,
	"reminded_for" text,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_slips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"lines" jsonb NOT NULL,
	"time" jsonb NOT NULL,
	"gross" bigint NOT NULL,
	"taxable" bigint NOT NULL,
	"tax" bigint NOT NULL,
	"net" bigint NOT NULL,
	"company_insurance" bigint NOT NULL,
	"method" text NOT NULL,
	"bank_name" text,
	"bank_account" text,
	"told_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_slips_uq" UNIQUE("run_id","employee_id"),
	CONSTRAINT "payroll_slips_net_ck" CHECK ("payroll_slips"."net" >= 0)
);
--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "insured_pay" bigint;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD COLUMN "payroll_run_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD COLUMN "payroll_run_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD COLUMN "pay_method" text;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD COLUMN "advance_id" uuid;--> statement-breakpoint
ALTER TABLE "advance_repayments" ADD CONSTRAINT "advance_repayments_advance_id_employee_advances_id_fk" FOREIGN KEY ("advance_id") REFERENCES "public"."employee_advances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advance_repayments" ADD CONSTRAINT "advance_repayments_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_approvals" ADD CONSTRAINT "commission_approvals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_approvals" ADD CONSTRAINT "commission_approvals_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_approvals" ADD CONSTRAINT "commission_approvals_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_approvals" ADD CONSTRAINT "commission_approvals_share_fk" FOREIGN KEY ("entry_id","user_id") REFERENCES "public"."commission_shares"("entry_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_advances" ADD CONSTRAINT "employee_advances_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_advances" ADD CONSTRAINT "employee_advances_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_advances" ADD CONSTRAINT "employee_advances_asked_by_users_id_fk" FOREIGN KEY ("asked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_advances" ADD CONSTRAINT "employee_advances_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_extras" ADD CONSTRAINT "payroll_extras_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_extras" ADD CONSTRAINT "payroll_extras_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_extras" ADD CONSTRAINT "payroll_extras_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_extras" ADD CONSTRAINT "payroll_extras_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_prepared_by_users_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_entry_id_finance_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."finance_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_bank_account_id_finance_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."finance_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_cash_account_id_finance_accounts_id_fk" FOREIGN KEY ("cash_account_id") REFERENCES "public"."finance_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD CONSTRAINT "payroll_slips_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD CONSTRAINT "payroll_slips_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD CONSTRAINT "payroll_slips_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "advance_repayments_run_idx" ON "advance_repayments" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "commission_approvals_share_idx" ON "commission_approvals" USING btree ("entry_id","user_id");--> statement-breakpoint
CREATE INDEX "commission_approvals_company_idx" ON "commission_approvals" USING btree ("company_id","run_id");--> statement-breakpoint
CREATE INDEX "employee_advances_idx" ON "employee_advances" USING btree ("company_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "employee_advances_asked_uq" ON "employee_advances" USING btree ("employee_id") WHERE "employee_advances"."status" = 'ASKED';--> statement-breakpoint
CREATE INDEX "payroll_extras_idx" ON "payroll_extras" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "payroll_slips_employee_idx" ON "payroll_slips" USING btree ("employee_id");--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_payroll_run_id_payroll_runs_id_fk" FOREIGN KEY ("payroll_run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_payroll_run_id_payroll_runs_id_fk" FOREIGN KEY ("payroll_run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_advance_id_employee_advances_id_fk" FOREIGN KEY ("advance_id") REFERENCES "public"."employee_advances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_entries_payroll_idx" ON "finance_entries" USING btree ("payroll_run_id") WHERE "finance_entries"."payroll_run_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "finance_payments_advance_uq" ON "finance_payments" USING btree ("advance_id") WHERE "finance_payments"."status" <> 'CANCELLED';--> statement-breakpoint
CREATE INDEX "finance_payments_payroll_idx" ON "finance_payments" USING btree ("payroll_run_id") WHERE "finance_payments"."payroll_run_id" is not null;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_payroll" CHECK (("finance_payments"."payroll_run_id" is null) = ("finance_payments"."pay_method" is null));