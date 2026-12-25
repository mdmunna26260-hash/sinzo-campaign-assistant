import { Prisma } from '@/generated/prisma/client';
import { SYSTEM } from './actor';
import { audit } from './audit';
import { db, LONG_TRANSACTION } from './db';
import { PREVIEW_HOURS } from './imports';
import { getSettings } from './settings';

const HOUR = 3_600_000;
const monthsAgo = (months: number, now: Date) => {
  const date = new Date(now);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date;
};

export type CleanupTotals = { previews: number; conversations: number; messages: number; auditEntries: number };

/**
 * Deletes what is no longer needed. Working files always go; customer history
 * goes only after the periods set under Settings, which start out as "forever".
 */
export async function cleanUp(now = new Date()): Promise<CleanupTotals> {
  const settings = await getSettings();
  const before = (hours: number) => new Date(now.getTime() - hours * HOUR);

  const previews = await db.importBatch.updateMany({
    where: { status: 'PREVIEW', createdAt: { lt: before(PREVIEW_HOURS) } }, data: { status: 'EXPIRED', rows: Prisma.DbNull },
  });
  await db.session.deleteMany({ where: { expiresAt: { lt: now } } });
  await db.loginAttempt.deleteMany({ where: { at: { lt: before(24) } } });
  await db.notification.deleteMany({ where: { createdAt: { lt: before(24 * 60) } } });
  await db.syncRun.deleteMany({ where: { startedAt: { lt: monthsAgo(12, now) } } });
  // A sync that never reported back was cut off, for example by a restart.
  await db.syncRun.updateMany({ where: { status: 'RUNNING', startedAt: { lt: before(1) } }, data: { status: 'FAILED', message: 'Stopped before it finished.', finishedAt: now } });

  return db.$transaction(async (tx) => {
    const totals: CleanupTotals = { previews: previews.count, conversations: 0, messages: 0, auditEntries: 0 };
    if (settings.keepConversationsMonths) {
      totals.conversations = (await tx.conversation.deleteMany({ where: { happenedOn: { lt: monthsAgo(settings.keepConversationsMonths, now) } } })).count;
    }
    if (settings.keepMessagesMonths) {
      const limit = monthsAgo(settings.keepMessagesMonths, now);
      const ended = { OR: [{ completedAt: { lt: limit } }, { cancelledAt: { lt: limit } }] };
      totals.messages = (await tx.campaignTask.updateMany({ where: { messageText: { not: '' }, campaign: { status: { in: ['COMPLETED', 'CANCELLED'] }, ...ended } }, data: { messageText: '' } })).count;
    }
    if (settings.keepAuditMonths) {
      await tx.$executeRaw`SET LOCAL app.retention = 'on'`;
      totals.auditEntries = (await tx.auditLog.deleteMany({ where: { at: { lt: monthsAgo(settings.keepAuditMonths, now) } } })).count;
    }
    if (totals.conversations + totals.messages + totals.auditEntries > 0) {
      await audit(tx, SYSTEM, { action: 'retention.run', summary: 'Deleted old records, as set under Privacy', meta: totals });
    }
    return totals;
  }, LONG_TRANSACTION);
}
