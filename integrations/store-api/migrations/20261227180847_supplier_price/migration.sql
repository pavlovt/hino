ALTER TABLE "variants" ADD COLUMN "supplierPrice" integer;--> statement-breakpoint
ALTER TABLE "variants" ADD CONSTRAINT "variants_supplier_price_check" CHECK ("supplierPrice" >= 0);