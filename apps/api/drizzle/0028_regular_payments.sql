CREATE TABLE "finance_regular_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"regular_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"account_is_leaf" boolean DEFAULT true NOT NULL,
	"position" integer NOT NULL,
	"amount" bigint NOT NULL,
	"memo" text,
	CONSTRAINT "finance_regular_lines_leaf" CHECK ("finance_regular_lines"."account_is_leaf"),
	CONSTRAINT "finance_regular_lines_amount" CHECK ("finance_regular_lines"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "finance_regulars" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"payee" text NOT NULL,
	"memo" text NOT NULL,
	"money_account_id" uuid NOT NULL,
	"account_is_leaf" boolean DEFAULT true NOT NULL,
	"every_months" integer NOT NULL,
	"next_due" date NOT NULL,
	"day_of_month" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_regulars_company_key" UNIQUE("id","company_id"),
	CONSTRAINT "finance_regulars_leaf" CHECK ("finance_regulars"."account_is_leaf"),
	CONSTRAINT "finance_regulars_every" CHECK ("finance_regulars"."every_months" in (1, 2, 3, 6, 12)),
	CONSTRAINT "finance_regulars_day" CHECK ("finance_regulars"."day_of_month" between 1 and 31)
);
--> statement-breakpoint
ALTER TABLE "finance_payments" ADD COLUMN "regular_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD COLUMN "regular_due" date;--> statement-breakpoint
ALTER TABLE "finance_regular_lines" ADD CONSTRAINT "finance_regular_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_regular_lines" ADD CONSTRAINT "finance_regular_lines_regular_fk" FOREIGN KEY ("regular_id","company_id") REFERENCES "public"."finance_regulars"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_regular_lines" ADD CONSTRAINT "finance_regular_lines_account_fk" FOREIGN KEY ("account_id","company_id","account_is_leaf") REFERENCES "public"."finance_accounts"("id","company_id","is_leaf") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_regulars" ADD CONSTRAINT "finance_regulars_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_regulars" ADD CONSTRAINT "finance_regulars_account_fk" FOREIGN KEY ("money_account_id","company_id","account_is_leaf") REFERENCES "public"."finance_accounts"("id","company_id","is_leaf") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_regular_lines_regular_idx" ON "finance_regular_lines" USING btree ("regular_id","position");--> statement-breakpoint
CREATE INDEX "finance_regular_lines_account_idx" ON "finance_regular_lines" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "finance_regulars_due_idx" ON "finance_regulars" USING btree ("company_id","next_due");--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_regular_id_finance_regulars_id_fk" FOREIGN KEY ("regular_id") REFERENCES "public"."finance_regulars"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "finance_payments_regular_uq" ON "finance_payments" USING btree ("regular_id","regular_due") WHERE "finance_payments"."status" <> 'CANCELLED';--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_regular" CHECK (("finance_payments"."regular_id" is null) = ("finance_payments"."regular_due" is null));