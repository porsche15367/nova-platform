CREATE TABLE "attendance_closed" (
	"company_id" uuid NOT NULL,
	"day" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_closed_company_id_day_pk" PRIMARY KEY("company_id","day")
);
--> statement-breakpoint
CREATE TABLE "attendance_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"day" date NOT NULL,
	"status" text NOT NULL,
	"due_in" time,
	"due_out" time,
	"check_in" timestamp with time zone,
	"check_out" timestamp with time zone,
	"in_at" text,
	"out_at" text,
	"place_id" uuid,
	"in_lat" double precision,
	"in_lng" double precision,
	"out_lat" double precision,
	"out_lng" double precision,
	"device" text,
	"meeting_lead_id" uuid,
	"meeting_at" timestamp with time zone,
	"late" integer DEFAULT 0 NOT NULL,
	"early" integer DEFAULT 0 NOT NULL,
	"fix_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_days_ck" CHECK (("attendance_days"."status" = 'PRESENT') = ("attendance_days"."check_in" is not null) and ("attendance_days"."check_out" is null or "attendance_days"."check_out" >= "attendance_days"."check_in") and "attendance_days"."late" >= 0 and "attendance_days"."early" >= 0)
);
--> statement-breakpoint
CREATE TABLE "attendance_fixes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"day" date NOT NULL,
	"day_status" text NOT NULL,
	"check_in" time,
	"check_out" time,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"asked_by" uuid NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"note" text,
	"was" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance_rules" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"work_days" integer[] NOT NULL,
	"starts_at" time NOT NULL,
	"ends_at" time NOT NULL,
	"grace" integer NOT NULL,
	"since" date NOT NULL,
	"set_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_rules_ck" CHECK ("attendance_rules"."starts_at" < "attendance_rules"."ends_at" and "attendance_rules"."grace" between 0 and 120)
);
--> statement-breakpoint
CREATE TABLE "attendance_told" (
	"employee_id" uuid NOT NULL,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_told_employee_id_day_kind_pk" PRIMARY KEY("employee_id","day","kind")
);
--> statement-breakpoint
CREATE TABLE "holidays" (
	"company_id" uuid NOT NULL,
	"day" date NOT NULL,
	"name" text NOT NULL,
	"added_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "holidays_company_id_day_pk" PRIMARY KEY("company_id","day")
);
--> statement-breakpoint
CREATE TABLE "work_places" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"radius" integer NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_places_ck" CHECK ("work_places"."radius" > 0 and abs("work_places"."lat") <= 90 and abs("work_places"."lng") <= 180)
);
--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "starts_at" time;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "ends_at" time;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "checks_in" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "attendance_closed" ADD CONSTRAINT "attendance_closed_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_place_id_work_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."work_places"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_meeting_lead_id_leads_id_fk" FOREIGN KEY ("meeting_lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_fix_id_attendance_fixes_id_fk" FOREIGN KEY ("fix_id") REFERENCES "public"."attendance_fixes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_fixes" ADD CONSTRAINT "attendance_fixes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_fixes" ADD CONSTRAINT "attendance_fixes_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_fixes" ADD CONSTRAINT "attendance_fixes_asked_by_users_id_fk" FOREIGN KEY ("asked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_fixes" ADD CONSTRAINT "attendance_fixes_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_rules" ADD CONSTRAINT "attendance_rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_rules" ADD CONSTRAINT "attendance_rules_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_told" ADD CONSTRAINT "attendance_told_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_places" ADD CONSTRAINT "work_places_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_days_uq" ON "attendance_days" USING btree ("employee_id","day");--> statement-breakpoint
CREATE INDEX "attendance_days_board_idx" ON "attendance_days" USING btree ("company_id","day");--> statement-breakpoint
CREATE INDEX "attendance_fixes_idx" ON "attendance_fixes" USING btree ("employee_id","day");--> statement-breakpoint
CREATE INDEX "attendance_fixes_waiting_idx" ON "attendance_fixes" USING btree ("company_id","created_at") WHERE "attendance_fixes"."status" = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_fixes_one_waiting_uq" ON "attendance_fixes" USING btree ("employee_id","day") WHERE "attendance_fixes"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "attendance_rules_idx" ON "attendance_rules" USING btree ("company_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "work_places_idx" ON "work_places" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "lead_actions_meeting_idx" ON "lead_actions" USING btree ("company_id","meeting_at") WHERE "lead_actions"."meeting_at" is not null;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_hours_ck" CHECK (("employees"."starts_at" is null) = ("employees"."ends_at" is null) and "employees"."starts_at" < "employees"."ends_at");