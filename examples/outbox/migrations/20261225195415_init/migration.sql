CREATE TABLE "handled_messages" (
	"id" text PRIMARY KEY,
	"handled_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "orders_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"email" text NOT NULL,
	"sku" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbox_messages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "outbox_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"message_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"payload" text,
	"options" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"tried" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"order_id" integer PRIMARY KEY,
	"text" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "outbox_messages_kind_tried_due_at_id_index" ON "outbox_messages" ("kind","tried","due_at","id");--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");