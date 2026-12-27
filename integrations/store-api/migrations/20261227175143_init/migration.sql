CREATE TYPE "order_status" AS ENUM('PENDING', 'PAID', 'SHIPPED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "payment_status" AS ENUM('OPEN', 'SUCCEEDED', 'FAILED');--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cart_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"cartId" uuid NOT NULL,
	"variantId" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"added" integer GENERATED ALWAYS AS IDENTITY (sequence name "cart_lines_added_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	CONSTRAINT "cart_lines_variant_unique" UNIQUE("cartId","variantId"),
	CONSTRAINT "cart_lines_quantity_check" CHECK ("quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "carts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"userId" text CONSTRAINT "carts_user_unique" UNIQUE,
	"tokenHash" text CONSTRAINT "carts_token_unique" UNIQUE,
	"voucherId" uuid,
	"createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carts_owner_check" CHECK (num_nonnulls("userId", "tokenHash") = 1)
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"parentId" uuid,
	"slug" text NOT NULL CONSTRAINT "categories_slug_unique" UNIQUE,
	"name" text NOT NULL,
	"description" text,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kept_addresses" (
	"userId" text PRIMARY KEY,
	"address" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_events" (
	"orderId" uuid,
	"status" "order_status",
	"at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_events_pkey" PRIMARY KEY("orderId","status")
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"orderId" uuid NOT NULL,
	"productId" uuid,
	"variantId" uuid,
	"name" text NOT NULL,
	"options" jsonb NOT NULL,
	"unitPrice" integer NOT NULL,
	"quantity" integer NOT NULL,
	"added" integer GENERATED ALWAYS AS IDENTITY (sequence name "order_items_added_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1)
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"userId" text NOT NULL,
	"status" "order_status" DEFAULT 'PENDING'::"order_status" NOT NULL,
	"address" jsonb NOT NULL,
	"note" text,
	"voucherId" uuid,
	"discount" integer DEFAULT 0 NOT NULL,
	"total" integer NOT NULL,
	"placedAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_total_check" CHECK ("total" >= 0 and "discount" <= 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"orderId" uuid NOT NULL,
	"status" "payment_status" DEFAULT 'OPEN'::"payment_status" NOT NULL,
	"amount" integer NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"added" integer GENERATED ALWAYS AS IDENTITY (sequence name "payments_added_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1)
);
--> statement-breakpoint
CREATE TABLE "photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"productId" uuid NOT NULL,
	"url" text NOT NULL,
	"alt" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"added" integer GENERATED ALWAYS AS IDENTITY (sequence name "photos_added_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1)
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"categoryId" uuid NOT NULL,
	"slug" text NOT NULL CONSTRAINT "products_slug_unique" UNIQUE,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"badge" text,
	"published" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"productId" uuid NOT NULL,
	"authorId" text,
	"rating" integer NOT NULL,
	"title" text NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviews_one_each" UNIQUE("productId","authorId"),
	CONSTRAINT "reviews_rating_check" CHECK ("rating" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL UNIQUE,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"email" text NOT NULL UNIQUE,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"role" text DEFAULT 'CUSTOMER' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"productId" uuid NOT NULL,
	"sku" text NOT NULL CONSTRAINT "variants_sku_unique" UNIQUE,
	"price" integer NOT NULL,
	"stock" integer DEFAULT 0 NOT NULL,
	"options" jsonb DEFAULT '[]' NOT NULL,
	"added" integer GENERATED ALWAYS AS IDENTITY (sequence name "variants_added_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	CONSTRAINT "variants_price_check" CHECK ("price" >= 0),
	CONSTRAINT "variants_stock_check" CHECK ("stock" >= 0)
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vouchers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" text NOT NULL CONSTRAINT "vouchers_code_unique" UNIQUE,
	"percent" integer,
	"amount" integer,
	"usesLeft" integer,
	CONSTRAINT "vouchers_kind_check" CHECK (num_nonnulls("percent", "amount") = 1),
	CONSTRAINT "vouchers_percent_check" CHECK ("percent" between 1 and 100),
	CONSTRAINT "vouchers_amount_check" CHECK ("amount" > 0),
	CONSTRAINT "vouchers_uses_check" CHECK ("usesLeft" >= 0)
);
--> statement-breakpoint
CREATE INDEX "account_userId_idx" ON "account" ("user_id");--> statement-breakpoint
CREATE INDEX "categories_parentId_position_index" ON "categories" ("parentId","position");--> statement-breakpoint
CREATE INDEX "order_items_orderId_added_index" ON "order_items" ("orderId","added");--> statement-breakpoint
CREATE INDEX "order_items_productId_index" ON "order_items" ("productId");--> statement-breakpoint
CREATE INDEX "orders_userId_placedAt_id_index" ON "orders" ("userId","placedAt","id");--> statement-breakpoint
CREATE INDEX "orders_placedAt_id_index" ON "orders" ("placedAt","id");--> statement-breakpoint
CREATE INDEX "payments_orderId_added_index" ON "payments" ("orderId","added");--> statement-breakpoint
CREATE INDEX "photos_productId_added_index" ON "photos" ("productId","added");--> statement-breakpoint
CREATE INDEX "products_categoryId_index" ON "products" ("categoryId");--> statement-breakpoint
CREATE INDEX "products_createdAt_id_index" ON "products" ("createdAt","id");--> statement-breakpoint
CREATE INDEX "reviews_productId_createdAt_id_index" ON "reviews" ("productId","createdAt","id");--> statement-breakpoint
CREATE INDEX "session_userId_idx" ON "session" ("user_id");--> statement-breakpoint
CREATE INDEX "variants_productId_added_index" ON "variants" ("productId","added");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" ("identifier");--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "cart_lines" ADD CONSTRAINT "cart_lines_cartId_carts_id_fkey" FOREIGN KEY ("cartId") REFERENCES "carts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "cart_lines" ADD CONSTRAINT "cart_lines_variantId_variants_id_fkey" FOREIGN KEY ("variantId") REFERENCES "variants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_voucherId_vouchers_id_fkey" FOREIGN KEY ("voucherId") REFERENCES "vouchers"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_parentId_categories_id_fkey" FOREIGN KEY ("parentId") REFERENCES "categories"("id");--> statement-breakpoint
ALTER TABLE "kept_addresses" ADD CONSTRAINT "kept_addresses_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_orderId_orders_id_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_orderId_orders_id_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_productId_products_id_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_variantId_variants_id_fkey" FOREIGN KEY ("variantId") REFERENCES "variants"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_voucherId_vouchers_id_fkey" FOREIGN KEY ("voucherId") REFERENCES "vouchers"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_orderId_orders_id_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_productId_products_id_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_categoryId_categories_id_fkey" FOREIGN KEY ("categoryId") REFERENCES "categories"("id");--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_productId_products_id_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_authorId_user_id_fkey" FOREIGN KEY ("authorId") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "variants" ADD CONSTRAINT "variants_productId_products_id_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE;