ALTER TYPE "public"."lead_event_type" ADD VALUE 'AUTO_SWITCH_FAILED' BEFORE 'RECYCLED';--> statement-breakpoint
ALTER TYPE "public"."lead_event_type" ADD VALUE 'CALLBACK_MISSED' BEFORE 'DEAL_CREATED';