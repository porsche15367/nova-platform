ALTER TABLE "notifications" ADD COLUMN "urgent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "notifications_urgent_unread_idx" ON "notifications" USING btree ("user_id","created_at") WHERE "notifications"."urgent" and "notifications"."read_at" is null;--> statement-breakpoint
UPDATE "notifications" SET "urgent" = true, "data" = "data" - 'urgent' WHERE "data" ? 'urgent';
