/*
  Warnings:

  - Added the required column `httpsURL` to the `Market` table without a default value. This is not possible if the table is not empty.
  - Added the required column `wssURL` to the `Market` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Market" ADD COLUMN     "httpsURL" TEXT NOT NULL,
ADD COLUMN     "wssURL" TEXT NOT NULL;
