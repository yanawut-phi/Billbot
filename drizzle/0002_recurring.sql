CREATE TABLE "recurring" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"amount_satang" bigint NOT NULL,
	"day_of_month" integer NOT NULL,
	"handled_month" text NOT NULL,
	CONSTRAINT "recurring_name_unique" UNIQUE("name"),
	CONSTRAINT "recurring_amount_positive" CHECK ("recurring"."amount_satang" > 0),
	CONSTRAINT "recurring_day_valid" CHECK ("recurring"."day_of_month" between 1 and 31)
);
