ALTER TYPE "public"."lead_event_type" ADD VALUE 'DEAL_CANCELLED';--> statement-breakpoint
ALTER TYPE "public"."lead_event_type" ADD VALUE 'DEAL_RESTORED';--> statement-breakpoint
ALTER TYPE "public"."lead_event_type" ADD VALUE 'BACK_TO_OPERATIONS';--> statement-breakpoint
ALTER TABLE "finance_payments" ADD COLUMN "staff_employee_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_staff_employee_id_employees_id_fk" FOREIGN KEY ("staff_employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;