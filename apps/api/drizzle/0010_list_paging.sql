CREATE INDEX "deals_page_idx" ON "deals" USING btree ("company_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "developers_page_idx" ON "developers" USING btree ("company_id","name","id");--> statement-breakpoint
CREATE INDEX "leads_page_created_idx" ON "leads" USING btree ("company_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "leads_page_my_idx" ON "leads" USING btree ("company_id","holder_user_id","clock_deadline","callback_at","assigned_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "leads_page_mine_idx" ON "leads" USING btree ("company_id","holder_user_id","clock_deadline","assigned_at","id");--> statement-breakpoint
CREATE INDEX "leads_page_overdue_idx" ON "leads" USING btree ("company_id","clock_deadline","id") WHERE "leads"."clock_expired_at" is not null;--> statement-breakpoint
CREATE INDEX "leads_page_callbacks_idx" ON "leads" USING btree ("holder_user_id","callback_at","id") WHERE "leads"."status" = 'CALL_BACK';--> statement-breakpoint
CREATE INDEX "notifications_page_idx" ON "notifications" USING btree ("user_id","company_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "projects_page_idx" ON "projects" USING btree ("developer_id","name","id");--> statement-breakpoint
CREATE INDEX "properties_page_idx" ON "properties" USING btree ("project_id","code","id");--> statement-breakpoint
CREATE INDEX "users_page_idx" ON "users" USING btree ("name","id");