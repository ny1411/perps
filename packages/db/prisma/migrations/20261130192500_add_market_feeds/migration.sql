-- AlterTable
ALTER TABLE "Market" DROP COLUMN "httpsURL",
DROP COLUMN "wssURL";

-- CreateTable
CREATE TABLE "MarketFeed" (
    "id" TEXT NOT NULL,
    "marketId" TEXT NOT NULL,
    "exchange" TEXT NOT NULL,
    "wssURL" TEXT NOT NULL,
    "httpsURL" TEXT NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketFeed_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MarketFeed_marketId_exchange_key" ON "MarketFeed"("marketId", "exchange");

-- AddForeignKey
ALTER TABLE "MarketFeed" ADD CONSTRAINT "MarketFeed_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "Market"("id") ON DELETE CASCADE ON UPDATE CASCADE;
