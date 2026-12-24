CREATE TABLE "finance_bank_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"date" date NOT NULL,
	"description" text NOT NULL,
	"amount" bigint NOT NULL,
	"match_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_bank_lines_amount" CHECK ("finance_bank_lines"."amount" <> 0)
);
--> statement-breakpoint
CREATE TABLE "finance_matched_lines" (
	"line_id" uuid PRIMARY KEY NOT NULL,
	"match_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"settled_on" date NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_statements" (
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"month" date NOT NULL,
	"closing" bigint NOT NULL,
	"done_by" uuid,
	"done_at" timestamp with time zone,
	CONSTRAINT "finance_statements_account_id_month_pk" PRIMARY KEY("account_id","month")
);
--> statement-breakpoint
ALTER TABLE "finance_accounts" ADD COLUMN "cash_box" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "finance_books" ADD COLUMN "summary_sent" date;--> statement-breakpoint
ALTER TABLE "finance_bank_lines" ADD CONSTRAINT "finance_bank_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_bank_lines" ADD CONSTRAINT "finance_bank_lines_account_id_finance_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."finance_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_bank_lines" ADD CONSTRAINT "finance_bank_lines_match_id_finance_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."finance_matches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_bank_lines" ADD CONSTRAINT "finance_bank_lines_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_matched_lines" ADD CONSTRAINT "finance_matched_lines_line_id_finance_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."finance_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_matched_lines" ADD CONSTRAINT "finance_matched_lines_match_id_finance_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."finance_matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_matches" ADD CONSTRAINT "finance_matches_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_matches" ADD CONSTRAINT "finance_matches_account_id_finance_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."finance_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_matches" ADD CONSTRAINT "finance_matches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_statements" ADD CONSTRAINT "finance_statements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_statements" ADD CONSTRAINT "finance_statements_account_id_finance_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."finance_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_statements" ADD CONSTRAINT "finance_statements_done_by_users_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_bank_lines_account_idx" ON "finance_bank_lines" USING btree ("account_id","date");--> statement-breakpoint
CREATE INDEX "finance_bank_lines_match_idx" ON "finance_bank_lines" USING btree ("match_id");--> statement-breakpoint
CREATE INDEX "finance_matched_lines_match_idx" ON "finance_matched_lines" USING btree ("match_id");--> statement-breakpoint
CREATE INDEX "finance_matches_account_idx" ON "finance_matches" USING btree ("account_id","settled_on");--> statement-breakpoint
CREATE INDEX "finance_statements_company_idx" ON "finance_statements" USING btree ("company_id","month");--> statement-breakpoint
-- The starter tree's cash box is counted by hand.
UPDATE "finance_accounts" SET "cash_box" = true WHERE "code" = '1101' AND "money_kind" = 'CASH';
