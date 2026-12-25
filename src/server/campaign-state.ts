import type { Campaign } from '@/generated/prisma/client';
import type { Tx } from './db';
import { UserError } from './errors';

/** Locks the row, so two people pressing a button at once cannot both win. */
export async function lockCampaign(tx: Tx, id: string): Promise<Campaign> {
  await tx.$executeRaw`SELECT 1 FROM "Campaign" WHERE "id" = ${id} FOR UPDATE`;
  const campaign = await tx.campaign.findUnique({ where: { id } });
  if (!campaign) throw new UserError('This campaign no longer exists.');
  return campaign;
}

/**
 * Finishes running campaigns that have nobody left to message. Call it after
 * anything that takes people off a send list, such as an opt-out.
 */
export async function finishDoneCampaigns(tx: Tx): Promise<number> {
  return tx.$executeRaw`
    UPDATE "Campaign" c SET "status" = 'COMPLETED', "completedAt" = now(), "updatedAt" = now()
    WHERE c."status" = 'ACTIVE'
      AND NOT EXISTS (SELECT 1 FROM "CampaignTask" t WHERE t."campaignId" = c."id" AND t."status" = 'NOT_SENT')`;
}
