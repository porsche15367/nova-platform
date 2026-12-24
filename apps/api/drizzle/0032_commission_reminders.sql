CREATE TABLE "commission_reminders" (
	"part_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"remind_at" timestamp with time zone,
	"remind_due" date,
	"remind_reason" text,
	"last_sent_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "commission_reminders" ADD CONSTRAINT "commission_reminders_part_id_commission_parts_id_fk" FOREIGN KEY ("part_id") REFERENCES "public"."commission_parts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_reminders" ADD CONSTRAINT "commission_reminders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;