import { addDays, dayToDate, startOfDay, today } from '@/lib/dates';
import { campaignProgress, listCampaigns } from './campaigns';
import { db } from './db';
import { countOpenFollowUps, listLateCampaigns } from './follow-ups';
import { productFreshness } from './products';
import { getSettings } from './settings';

export const RECENT_DAYS = 30;

/**
 * Every number comes from what people entered or imported here. WhatsApp
 * reports nothing back, so there are no delivery, read or click rates.
 */
export async function getDashboard() {
  const settings = await getSettings();
  const now = today(settings.timezone);
  const recentDay = addDays(now, -RECENT_DAYS);
  const recent = startOfDay(recentDay, settings.timezone);

  const [byConsent, inPhone, bySaved, open, followUps, late, products, replies, orders, dueToday] = await Promise.all([
    db.contact.groupBy({ by: ['consentStatus'], _count: { _all: true } }),
    db.contact.count({ where: { consentStatus: 'OPTED_IN', inPhone: true } }),
    db.contact.groupBy({ by: ['savedOurNumber'], where: { consentStatus: 'OPTED_IN' }, _count: { _all: true } }),
    listCampaigns({ status: 'open' }),
    countOpenFollowUps(),
    listLateCampaigns(now),
    productFreshness(),
    db.$queryRaw<{ people: number }[]>`
      SELECT count(DISTINCT "contactId")::int AS people FROM (
        SELECT "contactId" FROM "CampaignTask" WHERE "status" IN ('REPLIED', 'ORDERED') AND "statusAt" >= ${recent}
        UNION ALL
        SELECT "contactId" FROM "Conversation" WHERE "happenedOn" >= ${recentDay}::date
      ) replies`,
    db.campaignTask.aggregate({ where: { status: 'ORDERED', statusAt: { gte: recent } }, _count: { _all: true, orderAmount: true }, _sum: { orderAmount: true } }),
    db.campaign.findMany({ where: { status: { in: ['DRAFT', 'ACTIVE'] }, plannedOn: dayToDate(now) }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, status: true } }),
  ]);

  const consent = { OPTED_IN: 0, UNKNOWN: 0, OPTED_OUT: 0 };
  for (const row of byConsent) consent[row.consentStatus] = row._count._all;
  const saved = { YES: 0, NO: 0, UNKNOWN: 0 };
  for (const row of bySaved) saved[row.savedOurNumber] = row._count._all;

  const running = open.filter((campaign) => campaign.status === 'ACTIVE' || campaign.status === 'PAUSED');
  // People who opted out before their turn were never going to get a message.
  const planned = running.reduce((sum, { progress }) => sum + progress.total - progress.optedOut, 0);
  const completed = running.reduce((sum, { progress }) => sum + progress.sent + progress.delivered + progress.replied + progress.ordered, 0);

  return {
    now,
    contacts: { total: consent.OPTED_IN + consent.UNKNOWN + consent.OPTED_OUT, agreed: consent.OPTED_IN, unknown: consent.UNKNOWN, optedOut: consent.OPTED_OUT },
    inPhone: { yes: inPhone, no: consent.OPTED_IN - inPhone },
    saved,
    campaigns: { active: running.filter((campaign) => campaign.status === 'ACTIVE').length, paused: running.filter((campaign) => campaign.status === 'PAUSED').length, drafts: open.length - running.length },
    sends: { planned, completed },
    replies: replies[0]?.people ?? 0,
    orders: { count: orders._count._all, withAmount: orders._count.orderAmount, amount: orders._sum.orderAmount?.toFixed(2) ?? null },
    open: open.slice(0, 6),
    followUps,
    late,
    dueToday: dueToday.filter((campaign) => !late.some((item) => item.id === campaign.id)),
    products,
  };
}

/** Status counts, open follow-ups and orders of one campaign. */
export async function getCampaignReport(campaignId: string) {
  const now = dayToDate(today((await getSettings()).timezone));
  const [progress, followUps, orders, lists] = await Promise.all([
    campaignProgress([campaignId]).then((map) => map.get(campaignId)!),
    db.followUp.findMany({
      where: { campaignId, status: 'OPEN' }, orderBy: { dueOn: 'asc' }, take: 50,
      include: { contact: { select: { id: true, name: true, phone: true } } },
    }),
    db.campaignTask.aggregate({ where: { campaignId, status: 'ORDERED' }, _count: { _all: true, orderAmount: true }, _sum: { orderAmount: true } }),
    db.broadcastList.findMany({ where: { campaignId }, orderBy: { number: 'asc' }, include: { tasks: { select: { status: true, contact: { select: { inPhone: true, consentStatus: true } } } } } }),
  ]);
  const openFollowUps = await db.followUp.count({ where: { campaignId, status: 'OPEN' } });
  const overdueFollowUps = await db.followUp.count({ where: { campaignId, status: 'OPEN', dueOn: { lt: now } } });
  return {
    progress,
    followUps, openFollowUps, overdueFollowUps,
    orders: { count: orders._count._all, withAmount: orders._count.orderAmount, amount: orders._sum.orderAmount?.toFixed(2) ?? null },
    lists: lists.map(({ tasks, ...list }) => ({
      ...list,
      people: tasks.length,
      waiting: tasks.filter((task) => task.status === 'NOT_SENT' && task.contact?.consentStatus === 'OPTED_IN').length,
      notInPhone: tasks.filter((task) => task.status === 'NOT_SENT' && task.contact && !task.contact.inPhone).length,
    })),
  };
}
