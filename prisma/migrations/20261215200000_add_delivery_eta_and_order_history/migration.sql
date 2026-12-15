-- AlterTable
ALTER TABLE "marketplaces" ADD COLUMN "delivery_eta_minutes" INTEGER;
ALTER TABLE "products" ADD COLUMN "delivery_eta_minutes" INTEGER;
ALTER TABLE "orders" ADD COLUMN "promised_by_at" TIMESTAMP(3);
ALTER TABLE "orders" ADD COLUMN "delivered_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "order_status_history" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "payment_status" TEXT,
    "actor_id" UUID,
    "actor_role" TEXT NOT NULL,
    "actor_name" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "order_status_history_order_id_created_at_idx" ON "order_status_history"("order_id", "created_at");

-- AddForeignKey
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
