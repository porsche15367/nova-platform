CREATE TABLE "leave_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"days" integer NOT NULL,
	"reason" text NOT NULL,
	"added_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leave_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date NOT NULL,
	"starts_at" time,
	"ends_at" time,
	"days" integer NOT NULL,
	"pay" integer NOT NULL,
	"reason" text,
	"status" text NOT NULL,
	"manager_id" uuid,
	"manager_said_at" timestamp with time zone,
	"asked_by" uuid NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"note" text,
	"paper_key" text,
	"paper_name" text,
	"paper_type" text,
	"paper_size" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_requests_ck" CHECK ("leave_requests"."from_day" <= "leave_requests"."to_day" and "leave_requests"."days" >= 0 and "leave_requests"."pay" between 0 and 100 and ("leave_requests"."kind" = 'HOURS') = ("leave_requests"."starts_at" is not null and "leave_requests"."ends_at" is not null) and ("leave_requests"."kind" <> 'HOURS' or ("leave_requests"."from_day" = "leave_requests"."to_day" and "leave_requests"."starts_at" < "leave_requests"."ends_at")))
);
--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "leave_days" integer;--> statement-breakpoint
ALTER TABLE "leave_adjustments" ADD CONSTRAINT "leave_adjustments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_adjustments" ADD CONSTRAINT "leave_adjustments_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_adjustments" ADD CONSTRAINT "leave_adjustments_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_manager_id_users_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_asked_by_users_id_fk" FOREIGN KEY ("asked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "leave_adjustments_idx" ON "leave_adjustments" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "leave_requests_idx" ON "leave_requests" USING btree ("employee_id","from_day");--> statement-breakpoint
CREATE INDEX "leave_requests_days_idx" ON "leave_requests" USING btree ("company_id","to_day");--> statement-breakpoint
CREATE INDEX "leave_requests_waiting_idx" ON "leave_requests" USING btree ("company_id","created_at") WHERE "leave_requests"."status" in ('MANAGER', 'HR');