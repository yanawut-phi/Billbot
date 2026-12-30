CREATE TABLE "bot_state" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "login_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ip_hash" text NOT NULL,
	"failed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "processed_attachments" (
	"attachment_id" text PRIMARY KEY NOT NULL,
	"outcome" text NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" text NOT NULL,
	"amount_satang" bigint NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"sender_name" text,
	"sender_bank" text,
	"receiver_name" text,
	"receiver_bank" text,
	"reference" text,
	"category" text NOT NULL,
	"note" text,
	"message_url" text,
	"dedupe_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transactions_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "transactions_amount_positive" CHECK ("transactions"."amount_satang" > 0),
	CONSTRAINT "transactions_type_valid" CHECK ("transactions"."type" in ('income', 'expense', 'transfer', 'pending'))
);
--> statement-breakpoint
CREATE INDEX "login_failures_ip_idx" ON "login_failures" USING btree ("ip_hash","failed_at");--> statement-breakpoint
CREATE INDEX "transactions_occurred_at_idx" ON "transactions" USING btree ("occurred_at");