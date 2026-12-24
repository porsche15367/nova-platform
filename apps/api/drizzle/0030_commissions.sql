ALTER TYPE "public"."entry_source" ADD VALUE 'COMMISSION';--> statement-breakpoint
ALTER TYPE "public"."entry_source" ADD VALUE 'RECEIPT';--> statement-breakpoint
CREATE TABLE "commission_parts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"deal_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"client_percent" integer NOT NULL,
	"amount" bigint NOT NULL,
	"days" integer NOT NULL,
	"earned_on" date,
	"due_date" date,
	"opening" boolean DEFAULT false NOT NULL,
	"paid_before" bigint DEFAULT 0 NOT NULL,
	"dropped" boolean DEFAULT false NOT NULL,
	CONSTRAINT "commission_parts_percent" CHECK ("commission_parts"."client_percent" between 0 and 10000),
	CONSTRAINT "commission_parts_amount" CHECK ("commission_parts"."amount" > 0 and "commission_parts"."paid_before" between 0 and "commission_parts"."amount"),
	CONSTRAINT "commission_parts_days" CHECK ("commission_parts"."days" between 0 and 730),
	CONSTRAINT "commission_parts_earned" CHECK (("commission_parts"."earned_on" is null) = ("commission_parts"."due_date" is null) and (not "commission_parts"."opening" or "commission_parts"."earned_on" is not null) and ("commission_parts"."opening" or "commission_parts"."paid_before" = 0) and not ("commission_parts"."dropped" and "commission_parts"."earned_on" is not null))
);
--> statement-breakpoint
CREATE TABLE "commission_receipt_parts" (
	"receipt_id" uuid NOT NULL,
	"part_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "commission_receipt_parts_receipt_id_part_id_pk" PRIMARY KEY("receipt_id","part_id"),
	CONSTRAINT "commission_receipt_parts_amount" CHECK ("commission_receipt_parts"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "commission_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"entry_id" uuid,
	"cheque_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commission_receipts_one" CHECK (num_nonnulls("commission_receipts"."entry_id", "commission_receipts"."cheque_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "commission_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"developer_id" uuid NOT NULL,
	"project_id" uuid,
	"rate" integer NOT NULL,
	"parts" jsonb NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commission_terms_uq" UNIQUE NULLS NOT DISTINCT("developer_id","project_id"),
	CONSTRAINT "commission_terms_rate" CHECK ("commission_terms"."rate" between 1 and 10000)
);
--> statement-breakpoint
ALTER TABLE "finance_entries" ADD COLUMN "commission_part_id" uuid;--> statement-breakpoint
ALTER TABLE "commission_parts" ADD CONSTRAINT "commission_parts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_parts" ADD CONSTRAINT "commission_parts_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_receipt_parts" ADD CONSTRAINT "commission_receipt_parts_receipt_id_commission_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."commission_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_receipt_parts" ADD CONSTRAINT "commission_receipt_parts_part_id_commission_parts_id_fk" FOREIGN KEY ("part_id") REFERENCES "public"."commission_parts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_receipts" ADD CONSTRAINT "commission_receipts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_receipts" ADD CONSTRAINT "commission_receipts_entry_id_finance_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."finance_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_receipts" ADD CONSTRAINT "commission_receipts_cheque_id_finance_cheques_id_fk" FOREIGN KEY ("cheque_id") REFERENCES "public"."finance_cheques"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_terms" ADD CONSTRAINT "commission_terms_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_terms" ADD CONSTRAINT "commission_terms_developer_id_developers_id_fk" FOREIGN KEY ("developer_id") REFERENCES "public"."developers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_terms" ADD CONSTRAINT "commission_terms_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_terms" ADD CONSTRAINT "commission_terms_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commission_parts_position_uq" ON "commission_parts" USING btree ("deal_id","position") WHERE not "commission_parts"."dropped";--> statement-breakpoint
CREATE INDEX "commission_parts_company_idx" ON "commission_parts" USING btree ("company_id","due_date");--> statement-breakpoint
CREATE INDEX "commission_receipt_parts_part_idx" ON "commission_receipt_parts" USING btree ("part_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commission_receipts_entry_uq" ON "commission_receipts" USING btree ("entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commission_receipts_cheque_uq" ON "commission_receipts" USING btree ("cheque_id");--> statement-breakpoint
CREATE INDEX "commission_terms_company_idx" ON "commission_terms" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_commission_part_id_commission_parts_id_fk" FOREIGN KEY ("commission_part_id") REFERENCES "public"."commission_parts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_entries_commission_idx" ON "finance_entries" USING btree ("commission_part_id") WHERE "finance_entries"."commission_part_id" is not null;--> statement-breakpoint
UPDATE "finance_accounts" SET "purpose" = CASE "code" WHEN '1201' THEN 'DEVELOPERS' WHEN '1204' THEN 'TAX_WITHHELD' ELSE 'COMMISSION' END WHERE "code" IN ('1201', '1204', '4101') AND "is_leaf" AND "active" AND "purpose" IS NULL;
