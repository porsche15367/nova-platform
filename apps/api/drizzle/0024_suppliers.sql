CREATE TYPE "public"."invoice_status" AS ENUM('NEW', 'OPEN', 'VOID');--> statement-breakpoint
ALTER TYPE "public"."entry_source" ADD VALUE 'INVOICE';--> statement-breakpoint
CREATE TABLE "finance_invoice_lines" (
	"invoice_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"account_id" uuid NOT NULL,
	"account_is_leaf" boolean DEFAULT true NOT NULL,
	"amount" bigint NOT NULL,
	"memo" text,
	CONSTRAINT "finance_invoice_lines_invoice_id_position_pk" PRIMARY KEY("invoice_id","position"),
	CONSTRAINT "finance_invoice_lines_leaf" CHECK ("finance_invoice_lines"."account_is_leaf"),
	CONSTRAINT "finance_invoice_lines_amount" CHECK ("finance_invoice_lines"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "finance_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"supplier_id" uuid NOT NULL,
	"supplier_number" text NOT NULL,
	"number_key" text NOT NULL,
	"number_like" text NOT NULL,
	"status" "invoice_status" DEFAULT 'NEW' NOT NULL,
	"date" date NOT NULL,
	"due_date" date NOT NULL,
	"memo" text NOT NULL,
	"amount" bigint NOT NULL,
	"tax_id" text,
	"opening" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_invoices_company_key" UNIQUE("id","company_id"),
	CONSTRAINT "finance_invoices_number_uq" UNIQUE("company_id","number"),
	CONSTRAINT "finance_invoices_amount" CHECK ("finance_invoices"."amount" > 0),
	CONSTRAINT "finance_invoices_key" CHECK ("finance_invoices"."number_key" <> '')
);
--> statement-breakpoint
CREATE TABLE "finance_settlements" (
	"payment_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "finance_settlements_payment_id_invoice_id_pk" PRIMARY KEY("payment_id","invoice_id"),
	CONSTRAINT "finance_settlements_amount" CHECK ("finance_settlements"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "finance_suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"tax_number" text,
	"phone" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_suppliers_company_key" UNIQUE("id","company_id"),
	CONSTRAINT "finance_suppliers_name_uq" UNIQUE("company_id","name_key"),
	CONSTRAINT "finance_suppliers_tax_uq" UNIQUE("company_id","tax_number")
);
--> statement-breakpoint
ALTER TABLE "finance_accounts" ADD COLUMN "purpose" text;--> statement-breakpoint
ALTER TABLE "finance_books" ADD COLUMN "next_invoice_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD COLUMN "invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD COLUMN "supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD COLUMN "supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_invoice_lines" ADD CONSTRAINT "finance_invoice_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_invoice_lines" ADD CONSTRAINT "finance_invoice_lines_invoice_fk" FOREIGN KEY ("invoice_id","company_id") REFERENCES "public"."finance_invoices"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_invoice_lines" ADD CONSTRAINT "finance_invoice_lines_account_fk" FOREIGN KEY ("account_id","company_id","account_is_leaf") REFERENCES "public"."finance_accounts"("id","company_id","is_leaf") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_invoices" ADD CONSTRAINT "finance_invoices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_invoices" ADD CONSTRAINT "finance_invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_invoices" ADD CONSTRAINT "finance_invoices_supplier_fk" FOREIGN KEY ("supplier_id","company_id") REFERENCES "public"."finance_suppliers"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_settlements" ADD CONSTRAINT "finance_settlements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_settlements" ADD CONSTRAINT "finance_settlements_payment_fk" FOREIGN KEY ("payment_id","company_id") REFERENCES "public"."finance_payments"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_settlements" ADD CONSTRAINT "finance_settlements_invoice_fk" FOREIGN KEY ("invoice_id","company_id") REFERENCES "public"."finance_invoices"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_suppliers" ADD CONSTRAINT "finance_suppliers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_invoice_lines_account_idx" ON "finance_invoice_lines" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "finance_invoices_supplier_uq" ON "finance_invoices" USING btree ("supplier_id","number_key") WHERE "finance_invoices"."status" <> 'VOID';--> statement-breakpoint
CREATE UNIQUE INDEX "finance_invoices_tax_uq" ON "finance_invoices" USING btree ("company_id","tax_id") WHERE "finance_invoices"."status" <> 'VOID';--> statement-breakpoint
CREATE INDEX "finance_invoices_like_idx" ON "finance_invoices" USING btree ("supplier_id","number_like");--> statement-breakpoint
CREATE INDEX "finance_invoices_due_idx" ON "finance_invoices" USING btree ("company_id","status","due_date");--> statement-breakpoint
CREATE INDEX "finance_settlements_invoice_idx" ON "finance_settlements" USING btree ("invoice_id");--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_invoice_id_finance_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."finance_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_supplier_id_finance_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."finance_suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_supplier_id_finance_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."finance_suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "finance_accounts_purpose_uq" ON "finance_accounts" USING btree ("company_id","purpose");--> statement-breakpoint
CREATE INDEX "finance_entries_supplier_idx" ON "finance_entries" USING btree ("supplier_id","entry_date","number") WHERE "finance_entries"."supplier_id" is not null;--> statement-breakpoint
CREATE INDEX "finance_payments_supplier_idx" ON "finance_payments" USING btree ("supplier_id") WHERE "finance_payments"."supplier_id" is not null;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_invoice_uq" UNIQUE("invoice_id");--> statement-breakpoint
ALTER TABLE "finance_accounts" ADD CONSTRAINT "finance_accounts_purpose" CHECK ("finance_accounts"."purpose" is null or ("finance_accounts"."is_leaf" and "finance_accounts"."active"));--> statement-breakpoint
UPDATE "finance_accounts" SET "purpose" = 'SUPPLIERS' WHERE "code" = '2101' AND "type" = 'LIABILITY' AND "is_leaf" AND "active";
