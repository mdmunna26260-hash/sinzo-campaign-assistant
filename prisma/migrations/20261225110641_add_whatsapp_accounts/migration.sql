-- CreateEnum
CREATE TYPE "WhatsAppStatus" AS ENUM ('WAITING', 'LINKED', 'OFFLINE');

-- AlterEnum
ALTER TYPE "SendMode" ADD VALUE 'AUTO';

-- CreateTable
CREATE TABLE "WhatsAppAccount" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "phone" TEXT,
    "jid" TEXT,
    "status" "WhatsAppStatus" NOT NULL DEFAULT 'WAITING',
    "qr" TEXT,
    "qrAt" TIMESTAMP(3),
    "authDir" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppAccount_authDir_key" ON "WhatsAppAccount"("authDir");
