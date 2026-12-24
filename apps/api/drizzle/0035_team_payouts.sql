CREATE TABLE "team_payouts" (
	"payment_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "team_payouts_payment_id_entry_id_pk" PRIMARY KEY("payment_id","entry_id"),
	CONSTRAINT "team_payouts_amount" CHECK ("team_payouts"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "commission_shares" ADD COLUMN "usual" integer;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD COLUMN "team_user_id" uuid;--> statement-breakpoint
ALTER TABLE "team_payouts" ADD CONSTRAINT "team_payouts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_payouts" ADD CONSTRAINT "team_payouts_payment_fk" FOREIGN KEY ("payment_id","company_id") REFERENCES "public"."finance_payments"("id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_payouts" ADD CONSTRAINT "team_payouts_share_fk" FOREIGN KEY ("entry_id","user_id") REFERENCES "public"."commission_shares"("entry_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_payouts_share_idx" ON "team_payouts" USING btree ("entry_id","user_id");--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_team_user_id_users_id_fk" FOREIGN KEY ("team_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_payments_team_idx" ON "finance_payments" USING btree ("company_id","team_user_id") WHERE "finance_payments"."team_user_id" is not null;--> statement-breakpoint
ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_team" CHECK ("finance_payments"."team_user_id" is null or ("finance_payments"."kind" = 'PAYMENT' and "finance_payments"."supplier_id" is null and "finance_payments"."settle_by" is null));