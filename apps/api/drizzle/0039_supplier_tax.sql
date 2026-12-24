ALTER TABLE "finance_payment_lines" DROP CONSTRAINT "finance_payment_lines_amount";--> statement-breakpoint
ALTER TABLE "finance_payments" ADD COLUMN "held_kind" text;--> statement-breakpoint
ALTER TABLE "finance_payment_lines" ADD CONSTRAINT "finance_payment_lines_amount" CHECK ("finance_payment_lines"."amount" <> 0);--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_held" CHECK ("finance_payments"."held_kind" is null or "finance_payments"."supplier_id" is not null);