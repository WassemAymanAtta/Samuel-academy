-- Promo codes for payments (admin-created discounts).
CREATE TABLE "Discount" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "percent" INTEGER NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "startsAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "maxUses" INTEGER,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Discount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Discount_code_key" ON "Discount"("code");
CREATE INDEX "Discount_isActive_idx" ON "Discount"("isActive");

ALTER TABLE "PaymentRequest" ADD COLUMN "discountId" TEXT,
ADD COLUMN "discountCode" TEXT,
ADD COLUMN "discountCents" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_discountId_fkey"
FOREIGN KEY ("discountId") REFERENCES "Discount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
