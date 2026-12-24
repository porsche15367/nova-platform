CREATE TYPE "public"."plan_status" AS ENUM('MISSING', 'READY', 'CHECKED', 'RETURNED');--> statement-breakpoint
CREATE TABLE "deal_installments" (
	"plan_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"percent" integer NOT NULL,
	"amount" bigint NOT NULL,
	"due_date" date NOT NULL,
	CONSTRAINT "deal_installments_plan_id_position_pk" PRIMARY KEY("plan_id","position")
);
--> statement-breakpoint
CREATE TABLE "deal_payment_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"deal_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"source_plan_id" uuid,
	"name" text NOT NULL,
	"contract_date" date NOT NULL,
	"steps" jsonb NOT NULL,
	"reason" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_by" uuid,
	"checked_at" timestamp with time zone,
	CONSTRAINT "deal_payment_plans_version_uq" UNIQUE("deal_id","version")
);
--> statement-breakpoint
CREATE TABLE "project_payment_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"steps" jsonb NOT NULL,
	"updated_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "plan_status" "plan_status" DEFAULT 'MISSING' NOT NULL;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "plan_note" text;--> statement-breakpoint
ALTER TABLE "deal_installments" ADD CONSTRAINT "deal_installments_plan_id_deal_payment_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."deal_payment_plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_payment_plans" ADD CONSTRAINT "deal_payment_plans_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_payment_plans" ADD CONSTRAINT "deal_payment_plans_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_payment_plans" ADD CONSTRAINT "deal_payment_plans_source_plan_id_project_payment_plans_id_fk" FOREIGN KEY ("source_plan_id") REFERENCES "public"."project_payment_plans"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_payment_plans" ADD CONSTRAINT "deal_payment_plans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_payment_plans" ADD CONSTRAINT "deal_payment_plans_checked_by_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_payment_plans" ADD CONSTRAINT "project_payment_plans_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_payment_plans" ADD CONSTRAINT "project_payment_plans_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_payment_plans" ADD CONSTRAINT "project_payment_plans_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deal_installments_due_idx" ON "deal_installments" USING btree ("due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "project_payment_plans_name_uq" ON "project_payment_plans" USING btree ("project_id",lower("name"));--> statement-breakpoint
CREATE INDEX "deals_plan_idx" ON "deals" USING btree ("company_id","plan_status","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);