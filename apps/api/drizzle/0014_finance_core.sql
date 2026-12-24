CREATE TYPE "public"."account_type" AS ENUM('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE');--> statement-breakpoint
CREATE TYPE "public"."entry_source" AS ENUM('MANUAL', 'OPENING', 'REVERSAL');--> statement-breakpoint
CREATE TYPE "public"."entry_status" AS ENUM('DRAFT', 'POSTED');--> statement-breakpoint
CREATE TYPE "public"."money_kind" AS ENUM('CASH', 'CHEQUES_IN', 'CHEQUES_OUT');--> statement-breakpoint
CREATE TABLE "finance_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"parent_id" uuid,
	"parent_is_leaf" boolean DEFAULT false NOT NULL,
	"code" text NOT NULL,
	"name_en" text NOT NULL,
	"name_ar" text NOT NULL,
	"type" "account_type" NOT NULL,
	"is_leaf" boolean NOT NULL,
	"money_kind" "money_kind",
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_accounts_leaf_key" UNIQUE("id","company_id","is_leaf"),
	CONSTRAINT "finance_accounts_parent_key" UNIQUE("id","company_id","type","is_leaf"),
	CONSTRAINT "finance_accounts_code_uq" UNIQUE("company_id","code"),
	CONSTRAINT "finance_accounts_parent_is_group" CHECK (not "finance_accounts"."parent_is_leaf")
);
--> statement-breakpoint
CREATE TABLE "finance_books" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"start_date" date NOT NULL,
	"locked_through" date,
	"next_entry_number" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer,
	"entry_date" date NOT NULL,
	"memo" text NOT NULL,
	"status" "entry_status" DEFAULT 'DRAFT' NOT NULL,
	"source" "entry_source" DEFAULT 'MANUAL' NOT NULL,
	"reverses_entry_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"posted_by" uuid,
	"posted_at" timestamp with time zone,
	CONSTRAINT "finance_entries_company_key" UNIQUE("id","company_id"),
	CONSTRAINT "finance_entries_number_uq" UNIQUE("company_id","number"),
	CONSTRAINT "finance_entries_reverses_uq" UNIQUE("reverses_entry_id"),
	CONSTRAINT "finance_entries_posted" CHECK (("finance_entries"."status" = 'POSTED') = ("finance_entries"."number" is not null) and ("finance_entries"."status" = 'POSTED') = ("finance_entries"."posted_at" is not null) and ("finance_entries"."status" = 'POSTED') = ("finance_entries"."posted_by" is not null)),
	CONSTRAINT "finance_entries_reversal" CHECK (("finance_entries"."source" = 'REVERSAL') = ("finance_entries"."reverses_entry_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "finance_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"type" text NOT NULL,
	"actor_id" uuid NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"account_is_leaf" boolean DEFAULT true NOT NULL,
	"position" integer NOT NULL,
	"amount" bigint NOT NULL,
	"memo" text,
	CONSTRAINT "finance_lines_leaf" CHECK ("finance_lines"."account_is_leaf"),
	CONSTRAINT "finance_lines_amount" CHECK ("finance_lines"."amount" <> 0)
);
--> statement-breakpoint
CREATE TABLE "finance_month_totals" (
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"month" date NOT NULL,
	"debit" bigint NOT NULL,
	"credit" bigint NOT NULL,
	CONSTRAINT "finance_month_totals_account_id_month_pk" PRIMARY KEY("account_id","month")
);
--> statement-breakpoint
ALTER TABLE "finance_accounts" ADD CONSTRAINT "finance_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_accounts" ADD CONSTRAINT "finance_accounts_parent_fk" FOREIGN KEY ("parent_id","company_id","type","parent_is_leaf") REFERENCES "public"."finance_accounts"("id","company_id","type","is_leaf") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_books" ADD CONSTRAINT "finance_books_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_reverses_entry_id_finance_entries_id_fk" FOREIGN KEY ("reverses_entry_id") REFERENCES "public"."finance_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_events" ADD CONSTRAINT "finance_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_events" ADD CONSTRAINT "finance_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_lines" ADD CONSTRAINT "finance_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_lines" ADD CONSTRAINT "finance_lines_entry_fk" FOREIGN KEY ("entry_id","company_id") REFERENCES "public"."finance_entries"("id","company_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_lines" ADD CONSTRAINT "finance_lines_account_fk" FOREIGN KEY ("account_id","company_id","account_is_leaf") REFERENCES "public"."finance_accounts"("id","company_id","is_leaf") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_month_totals" ADD CONSTRAINT "finance_month_totals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_month_totals" ADD CONSTRAINT "finance_month_totals_account_id_finance_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."finance_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_accounts_parent_idx" ON "finance_accounts" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "finance_entries_page_idx" ON "finance_entries" USING btree ("company_id","entry_date" DESC NULLS LAST,"created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "finance_events_page_idx" ON "finance_events" USING btree ("company_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "finance_lines_entry_idx" ON "finance_lines" USING btree ("entry_id","position");--> statement-breakpoint
CREATE INDEX "finance_lines_account_idx" ON "finance_lines" USING btree ("account_id","entry_id");--> statement-breakpoint
CREATE INDEX "finance_month_totals_company_idx" ON "finance_month_totals" USING btree ("company_id","month");