-- AlterEnum: add the out_for_delivery status between shipped and delivered.
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'out_for_delivery';
