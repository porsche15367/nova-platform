CREATE TYPE "public"."commission_rate_status" AS ENUM('PENDING', 'APPROVED', 'REJECTED', 'REPLACED');--> statement-breakpoint
ALTER TYPE "public"."entry_source" ADD VALUE 'SHARE';--> statement-breakpoint
CREATE TABLE "commission_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"role" "role",
	"user_id" uuid,
	"deal_id" uuid,
	"percent" integer,
	"was" integer,
	"starts_on" date,
	"reason" text NOT NULL,
	"status" "commission_rate_status" NOT NULL,
	"proposed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	CONSTRAINT "commission_rates_target" CHECK (("commission_rates"."role" is null) <> ("commission_rates"."user_id" is null) and ("commission_rates"."deal_id" is null or "commission_rates"."user_id" is not null) and ("commission_rates"."deal_id" is null) = ("commission_rates"."starts_on" is not null)),
	CONSTRAINT "commission_rates_percent" CHECK (case when "commission_rates"."percent" is null then "commission_rates"."user_id" is not null else "commission_rates"."percent" between 0 and 10000 end),
	CONSTRAINT "commission_rates_decided" CHECK (("commission_rates"."status" in ('APPROVED', 'REJECTED')) = ("commission_rates"."decided_at" is not null) and ("commission_rates"."decided_at" is null) = ("commission_rates"."decided_by" is null))
);
--> statement-breakpoint
CREATE TABLE "commission_shares" (
	"entry_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"part_id" uuid NOT NULL,
	"role" "role" NOT NULL,
	"percent" integer NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "commission_shares_entry_id_user_id_pk" PRIMARY KEY("entry_id","user_id"),
	CONSTRAINT "commission_shares_amount" CHECK ("commission_shares"."amount" > 0 and "commission_shares"."percent" between 1 and 10000)
);
--> statement-breakpoint
CREATE TABLE "deal_team" (
	"deal_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"role" "role" NOT NULL,
	CONSTRAINT "deal_team_deal_id_user_id_pk" PRIMARY KEY("deal_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "finance_entries" ADD COLUMN "share_part_id" uuid;--> statement-breakpoint
ALTER TABLE "commission_rates" ADD CONSTRAINT "commission_rates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_rates" ADD CONSTRAINT "commission_rates_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_rates" ADD CONSTRAINT "commission_rates_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_rates" ADD CONSTRAINT "commission_rates_proposed_by_users_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_rates" ADD CONSTRAINT "commission_rates_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_shares" ADD CONSTRAINT "commission_shares_entry_id_finance_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."finance_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_shares" ADD CONSTRAINT "commission_shares_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_shares" ADD CONSTRAINT "commission_shares_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_shares" ADD CONSTRAINT "commission_shares_part_id_commission_parts_id_fk" FOREIGN KEY ("part_id") REFERENCES "public"."commission_parts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_team" ADD CONSTRAINT "deal_team_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_team" ADD CONSTRAINT "deal_team_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_team" ADD CONSTRAINT "deal_team_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commission_rates_company_idx" ON "commission_rates" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "commission_shares_part_idx" ON "commission_shares" USING btree ("part_id");--> statement-breakpoint
CREATE INDEX "commission_shares_user_idx" ON "commission_shares" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "deal_team_role_uq" ON "deal_team" USING btree ("deal_id","role");--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_share_part_id_commission_parts_id_fk" FOREIGN KEY ("share_part_id") REFERENCES "public"."commission_parts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_entries_share_idx" ON "finance_entries" USING btree ("share_part_id") WHERE "finance_entries"."share_part_id" is not null;