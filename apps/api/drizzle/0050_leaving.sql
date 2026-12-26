CREATE TABLE "employee_leavings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"last_day" date NOT NULL,
	"reason" text NOT NULL,
	"asked_by" uuid NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"note" text,
	"reminded_at" timestamp with time zone,
	"settled_run_id" uuid,
	"settled_days" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employee_letters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"language" text NOT NULL,
	"addressed_to" text,
	"status" text DEFAULT 'ASKED' NOT NULL,
	"asked_by" uuid NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employee_property" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"name" text NOT NULL,
	"details" text,
	"given_on" date NOT NULL,
	"given_by" uuid NOT NULL,
	"confirmed_at" timestamp with time zone,
	"returned_on" date,
	"returned_to" uuid,
	"return_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_property_dates" CHECK ("employee_property"."returned_on" >= "employee_property"."given_on")
);
--> statement-breakpoint
ALTER TABLE "employee_leavings" ADD CONSTRAINT "employee_leavings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_leavings" ADD CONSTRAINT "employee_leavings_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_leavings" ADD CONSTRAINT "employee_leavings_asked_by_users_id_fk" FOREIGN KEY ("asked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_leavings" ADD CONSTRAINT "employee_leavings_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_leavings" ADD CONSTRAINT "employee_leavings_settled_run_id_payroll_runs_id_fk" FOREIGN KEY ("settled_run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_letters" ADD CONSTRAINT "employee_letters_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_letters" ADD CONSTRAINT "employee_letters_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_letters" ADD CONSTRAINT "employee_letters_asked_by_users_id_fk" FOREIGN KEY ("asked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_letters" ADD CONSTRAINT "employee_letters_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_property" ADD CONSTRAINT "employee_property_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_property" ADD CONSTRAINT "employee_property_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_property" ADD CONSTRAINT "employee_property_given_by_users_id_fk" FOREIGN KEY ("given_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_property" ADD CONSTRAINT "employee_property_returned_to_users_id_fk" FOREIGN KEY ("returned_to") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "employee_leavings_open_uq" ON "employee_leavings" USING btree ("employee_id") WHERE "employee_leavings"."status" in ('ASKED', 'ACCEPTED');--> statement-breakpoint
CREATE INDEX "employee_leavings_idx" ON "employee_leavings" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "employee_leavings_run_idx" ON "employee_leavings" USING btree ("settled_run_id");--> statement-breakpoint
CREATE INDEX "employee_letters_idx" ON "employee_letters" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "employee_letters_open_idx" ON "employee_letters" USING btree ("company_id") WHERE "employee_letters"."status" = 'ASKED';--> statement-breakpoint
CREATE INDEX "employee_property_idx" ON "employee_property" USING btree ("employee_id");