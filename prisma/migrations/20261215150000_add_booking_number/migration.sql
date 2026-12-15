-- AlterTable
ALTER TABLE "service_bookings" ADD COLUMN "booking_number" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "service_bookings_booking_number_key" ON "service_bookings"("booking_number");
