CREATE TYPE "public"."campaign_status" AS ENUM('ACTIVE', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."lost_reason" AS ENUM('PRICE', 'PAYMENT_PLAN', 'LOCATION', 'UNIT_TYPE', 'DELIVERY_DATE', 'BOUGHT_ELSEWHERE', 'NOT_LOOKING', 'WRONG_NUMBER', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."meeting_place" AS ENUM('OFFICE', 'SITE', 'ONLINE');--> statement-breakpoint
CREATE TYPE "public"."meeting_result" AS ENUM('HELD', 'NO_SHOW');--> statement-breakpoint
ALTER TYPE "public"."lead_event_type" ADD VALUE 'MEETING_DUE';--> statement-breakpoint
ALTER TYPE "public"."lead_event_type" ADD VALUE 'MEETING_MISSED';--> statement-breakpoint
ALTER TYPE "public"."lead_event_type" ADD VALUE 'CAMPAIGN_CHANGED';--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"channel" "lead_source" NOT NULL,
	"project_id" uuid,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"budget" bigint,
	"status" "campaign_status" DEFAULT 'ACTIVE' NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lead_actions" ADD COLUMN "meeting_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lead_actions" ADD COLUMN "meeting_place" "meeting_place";--> statement-breakpoint
ALTER TABLE "lead_actions" ADD COLUMN "meeting_result" "meeting_result";--> statement-breakpoint
ALTER TABLE "lead_actions" ADD COLUMN "lost_reason" "lost_reason";--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "campaign_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "meeting_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "meeting_place" "meeting_place";--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "lost_reason" "lost_reason";--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "not_reachable_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "campaigns_company_name_uq" ON "campaigns" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE INDEX "campaigns_page_idx" ON "campaigns" USING btree ("company_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "campaigns_project_idx" ON "campaigns" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "leads_page_meetings_idx" ON "leads" USING btree ("company_id","meeting_at","id") WHERE "leads"."status" = 'MEETING';--> statement-breakpoint
CREATE INDEX "leads_campaign_idx" ON "leads" USING btree ("campaign_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
-- Leads already Not reachable: count the current holder's attempts since they got the lead.
UPDATE "leads" l SET "not_reachable_count" = greatest(1, (
  SELECT count(*)::int FROM "lead_actions" a
  WHERE a."lead_id" = l."id" AND a."user_id" = l."holder_user_id" AND a."action" = 'NOT_REACHABLE' AND a."created_at" >= coalesce(l."assigned_at", '-infinity'::timestamptz)
)) WHERE l."status" = 'NOT_REACHABLE';
