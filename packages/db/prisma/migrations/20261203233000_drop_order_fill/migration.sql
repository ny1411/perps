-- DropForeignKey
ALTER TABLE "Order" DROP CONSTRAINT "Order_userId_fkey";

-- DropForeignKey
ALTER TABLE "Fill" DROP CONSTRAINT "Fill_maker_id_fkey";

-- DropForeignKey
ALTER TABLE "Fill" DROP CONSTRAINT "Fill_taker_id_fkey";

-- DropForeignKey
ALTER TABLE "Fill" DROP CONSTRAINT "Fill_maker_order_id_fkey";

-- DropForeignKey
ALTER TABLE "Fill" DROP CONSTRAINT "Fill_taker_order_id_fkey";

-- DropTable
DROP TABLE "Order";

-- DropTable
DROP TABLE "Fill";

-- DropEnum
DROP TYPE "OrderType";

-- DropEnum
DROP TYPE "Side";

-- DropEnum
DROP TYPE "OrderStatus";
