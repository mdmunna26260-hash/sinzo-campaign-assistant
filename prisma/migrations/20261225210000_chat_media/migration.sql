CREATE TYPE "ChatDirection" AS ENUM ('INBOUND', 'OUTBOUND');

CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "direction" "ChatDirection" NOT NULL,
    "text" TEXT,
    "mediaUrl" TEXT,
    "externalId" TEXT,
    "accountId" TEXT,
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ChatMessage_contactId_createdAt_idx" ON "ChatMessage"("contactId", "createdAt");
CREATE INDEX "ChatMessage_externalId_idx" ON "ChatMessage"("externalId");

ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Campaign" ADD COLUMN "mediaUrls" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TYPE "ProductSource" ADD VALUE 'MANUAL';
