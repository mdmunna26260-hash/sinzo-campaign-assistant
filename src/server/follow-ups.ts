import type { Prisma } from '@/generated/prisma/client';
import { addDays, dayToDate, isDay, type Day } from '@/lib/dates';
import { clean, count } from '@/lib/text';
import type { Actor } from './actor';
import { audit } from './audit';
import { db } from './db';
import { UserError } from './errors';
import { getToday } from './settings';

const WITH_PEOPLE = {
  contact: { select: { id: true, name: true, phone: true, consentStatus: true } },
  campaign: { select: { id: true, name: true, status: true } },
  assignedTo: { select: { id: true, name: true } },
} satisfies Prisma.FollowUpInclude;

export type FollowUpRow = Prisma.FollowUpGetPayload<{ include: typeof WITH_PEOPLE }>;

export async function createFollowUp(actor: Actor, input: { contactId: string; dueOn: string; note: string; campaignId?: string | null }): Promise<void> {
  const now = await getToday();
  if (!isDay(input.dueOn)) throw new UserError('Pick a date.', { dueOn: 'Pick a date' });
  if (input.dueOn < now) throw new UserError('Pick today or a later date.', { dueOn: 'Pick today or later' });
  const contact = await db.contact.findUnique({ where: { id: input.contactId }, select: { id: true } });
  if (!contact) throw new UserError('This customer no longer exists.');
  await db.followUp.create({
    data: {
      contactId: contact.id, campaignId: input.campaignId || null, dueOn: dayToDate(input.dueOn),
      note: clean(input.note)?.slice(0, 300) ?? null, assignedToId: actor.id, createdById: actor.id,
    },
  });
}

export async function closeFollowUps(ids: readonly string[]): Promise<number> {
  if (ids.length === 0) throw new UserError('Pick at least one follow-up first.');
  const { count: closed } = await db.followUp.updateMany({ where: { id: { in: [...ids] }, status: 'OPEN' }, data: { status: 'DONE', closedAt: new Date() } });
  return closed;
}

export async function reopenFollowUp(id: string): Promise<void> {
  await db.followUp.updateMany({ where: { id, status: 'DONE' }, data: { status: 'OPEN', closedAt: null } });
}

export async function moveFollowUp(id: string, days: number): Promise<Day> {
  const due = addDays(await getToday(), Math.min(60, Math.max(1, Math.trunc(days))));
  await db.followUp.updateMany({ where: { id, status: 'OPEN' }, data: { dueOn: dayToDate(due) } });
  return due;
}

/** Clears the reminders of people who never answered a campaign. */
export async function closeCampaignFollowUps(actor: Actor, campaignId: string): Promise<number> {
  return db.$transaction(async (tx) => {
    const campaign = await tx.campaign.findUnique({ where: { id: campaignId }, select: { name: true } });
    const { count: closed } = await tx.followUp.updateMany({
      where: { campaignId, status: 'OPEN', isAutomatic: true }, data: { status: 'DONE', closedAt: new Date() },
    });
    if (closed > 0) {
      await audit(tx, actor, { action: 'followups.close', entityType: 'campaign', entityId: campaignId, summary: `Closed ${count(closed, 'follow-up')} of ${campaign?.name ?? 'a campaign'}` });
    }
    return closed;
  });
}

const LIMIT = 200;

export async function listFollowUps() {
  const now = await getToday();
  const start = dayToDate(now);
  const open = { status: 'OPEN' as const };
  const find = (where: Prisma.FollowUpWhereInput, orderBy: Prisma.FollowUpOrderByWithRelationInput[]) =>
    db.followUp.findMany({ where, orderBy, take: LIMIT, include: WITH_PEOPLE });
  const [overdue, dueToday, later, done, counts, lateCampaigns] = await Promise.all([
    find({ ...open, dueOn: { lt: start } }, [{ dueOn: 'asc' }, { createdAt: 'asc' }]),
    find({ ...open, dueOn: start }, [{ createdAt: 'asc' }]),
    find({ ...open, dueOn: { gt: start } }, [{ dueOn: 'asc' }, { createdAt: 'asc' }]),
    find({ status: 'DONE' }, [{ closedAt: 'desc' }]).then((rows) => rows.slice(0, 20)),
    db.followUp.groupBy({ by: ['dueOn'], where: open, _count: { _all: true } }),
    listLateCampaigns(now),
  ]);
  const totals = { overdue: 0, today: 0, later: 0 };
  for (const row of counts) totals[row.dueOn < start ? 'overdue' : row.dueOn > start ? 'later' : 'today'] += row._count._all;
  return { now, overdue, dueToday, later, done, totals, lateCampaigns, limit: LIMIT };
}

/** Campaigns past their planned day that still have unsent messages, or were never started. */
export async function listLateCampaigns(now: Day) {
  const campaigns = await db.campaign.findMany({
    where: {
      plannedOn: { lt: dayToDate(now) },
      OR: [{ status: 'DRAFT' }, { status: 'ACTIVE', tasks: { some: { status: 'NOT_SENT' } } }],
    },
    orderBy: { plannedOn: 'asc' }, take: 50,
    include: { owner: { select: { id: true, name: true } }, _count: { select: { tasks: { where: { status: 'NOT_SENT' } } } } },
  });
  return campaigns.map(({ _count, ...campaign }) => ({ ...campaign, unsent: _count.tasks }));
}

export async function countOpenFollowUps() {
  const start = dayToDate(await getToday());
  const [overdue, dueToday] = await Promise.all([
    db.followUp.count({ where: { status: 'OPEN', dueOn: { lt: start } } }),
    db.followUp.count({ where: { status: 'OPEN', dueOn: start } }),
  ]);
  return { overdue, dueToday };
}
