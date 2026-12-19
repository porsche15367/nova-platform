DROP INDEX "developers_company_name_uq";--> statement-breakpoint
DROP INDEX "projects_developer_name_uq";--> statement-breakpoint
DROP INDEX "properties_project_code_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "developers_company_name_uq" ON "developers" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "projects_developer_name_uq" ON "projects" USING btree ("developer_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "properties_project_code_uq" ON "properties" USING btree ("project_id",lower("code"));