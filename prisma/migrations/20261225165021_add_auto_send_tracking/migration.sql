-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "autoSendDailyCap" INTEGER NOT NULL DEFAULT 150,
ADD COLUMN     "autoSendDelaySeconds" INTEGER NOT NULL DEFAULT 45;

-- AlterTable
ALTER TABLE "CampaignTask" ADD COLUMN     "accountId" TEXT,
ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "externalId" TEXT;

-- CreateIndex
CREATE INDEX "CampaignTask_accountId_sentAt_idx" ON "CampaignTask"("accountId", "sentAt");

-- CreateIndex
CREATE INDEX "CampaignTask_externalId_idx" ON "CampaignTask"("externalId");

-- AddForeignKey
ALTER TABLE "CampaignTask" ADD CONSTRAINT "CampaignTask_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "WhatsAppAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
