import { dayToDate, today } from '@/lib/dates';
import { can } from '@/lib/permissions';
import { count } from '@/lib/text';
import { db } from './db';
import { listLateCampaigns } from './follow-ups';
import { productFreshness } from './products';
import { getSettings } from './settings';

type Reminder = { userId: string; key: string; title: string; body?: string; href: string };

/**
 * Writes the day's reminders into the app. Safe to run as often as you like:
 * each person gets each reminder once a day.
 */
export async function createReminders(): Promise<number> {
  const settings = await getSettings();
  const now = today(settings.timezone);
  const start = dayToDate(now);
  const [users, due, late, planned, products] = await Promise.all([
    db.user.findMany({ where: { isActive: true }, select: { id: true, role: true } }),
    db.followUp.groupBy({ by: ['assignedToId', 'dueOn'], where: { status: 'OPEN', dueOn: { lte: start } }, _count: { _all: true } }),
    listLateCampaigns(now),
    db.campaign.findMany({ where: { status: { in: ['DRAFT', 'ACTIVE'] }, plannedOn: start }, select: { id: true, name: true, ownerId: true } }),
    productFreshness(),
  ]);
  const active = new Set(users.map((user) => user.id));
  const reminders: Reminder[] = [];

  for (const user of users) {
    const leads = can(user.role, 'campaigns.manage');
    // Work that belongs to nobody, or to someone who left, goes to the leads.
    const mine = (ownerId: string | null) => ownerId === user.id || (leads && (ownerId === null || !active.has(ownerId)));

    const rows = due.filter((row) => mine(row.assignedToId));
    const overdue = rows.filter((row) => row.dueOn < start).reduce((sum, row) => sum + row._count._all, 0);
    const dueToday = rows.filter((row) => row.dueOn >= start).reduce((sum, row) => sum + row._count._all, 0);
    if (overdue + dueToday > 0) {
      const parts = [dueToday > 0 && `${dueToday} due today`, overdue > 0 && `${overdue} overdue`].filter(Boolean);
      reminders.push({ userId: user.id, key: 'follow-ups', title: `Follow-ups: ${parts.join(', ')}`, href: '/follow-ups' });
    }
    for (const campaign of planned.filter((item) => mine(item.ownerId))) {
      reminders.push({ userId: user.id, key: `today-${campaign.id}`, title: `${campaign.name} is planned for today`, href: `/campaigns/${campaign.id}` });
    }
    for (const campaign of late.filter((item) => mine(item.ownerId))) {
      reminders.push({
        userId: user.id, key: `late-${campaign.id}`, title: `${campaign.name} is past its planned day`,
        body: campaign.status === 'DRAFT' ? 'It is still a draft.' : `${count(campaign.unsent, 'message')} not sent yet.`, href: `/campaigns/${campaign.id}`,
      });
    }
    if (products.isStale && can(user.role, 'products.manage')) {
      reminders.push({ userId: user.id, key: 'products', title: `Your product list is ${count(products.days!, 'day')} old`, body: 'Upload a new export, so prices and stock are right.', href: '/products' });
    }
  }

  const { count: created } = await db.notification.createMany({
    data: reminders.map(({ key, ...reminder }) => ({ ...reminder, dedupeKey: `${now}:${reminder.userId}:${key}` })),
    skipDuplicates: true,
  });
  return created;
}

export const listReminders = (userId: string) => db.notification.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50 });
export const countUnread = (userId: string) => db.notification.count({ where: { userId, readAt: null } });
export const markAllRead = (userId: string) => db.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
