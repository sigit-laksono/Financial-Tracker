ALTER TABLE "transactions" ADD COLUMN "posting_date" varchar(10);--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "original_amount" double precision;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "currency" varchar(10);--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "exchange_rate" double precision;