ALTER TYPE "public"."entry_source" ADD VALUE 'VAT';--> statement-breakpoint
CREATE TABLE "tax_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"percent" integer NOT NULL,
	"starts_on" date NOT NULL,
	"reason" text NOT NULL,
	"set_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_rates_percent" CHECK ("tax_rates"."percent" between 0 and 10000)
);
--> statement-breakpoint
ALTER TABLE "commission_parts" ADD COLUMN "vat" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD COLUMN "vat_part_id" uuid;--> statement-breakpoint
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tax_rates_idx" ON "tax_rates" USING btree ("company_id","kind","starts_on");--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_vat_part_id_commission_parts_id_fk" FOREIGN KEY ("vat_part_id") REFERENCES "public"."commission_parts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_entries_vat_idx" ON "finance_entries" USING btree ("vat_part_id") WHERE "finance_entries"."vat_part_id" is not null;