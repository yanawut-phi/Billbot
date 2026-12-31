CREATE TABLE "budgets" (
	"category" text PRIMARY KEY NOT NULL,
	"limit_satang" bigint NOT NULL,
	"alerted_month" text,
	"alerted_level" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "budgets_limit_positive" CHECK ("budgets"."limit_satang" > 0)
);
