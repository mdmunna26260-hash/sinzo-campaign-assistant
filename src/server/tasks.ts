import type { Campaign, Prisma, TaskStatus } from '@/generated/prisma/client';
import { addDays, dayToDate, today, type Day } from '@/lib/dates';
import { parsePrice } from '@/lib/money';
import { normalizePhone, parsePhoneList } from '@/lib/phone';
import { clean, count } from '@/lib/text';
import type { Actor } from './actor';
import { audit } from './audit';
import { finishDoneCampaigns, lockCampaign } from './campaign-state';
import { recordOptOuts, type OptOutResult } from './consent';
import { chunk, db, LONG_TRANSACTION, type Tx } from './db';
import { UserError } from './errors';
import { getSettings } from './settings';

/** Statuses that mean the message left the phone. */
export const SENT_STATUSES: readonly TaskStatus[] = ['SENT', 'DELIVERED', 'REPLIED', 'ORDERED'];
const wasSent = (status: TaskStatus) => SENT_STATUSES.includes(status);

export const STATUS_NAMES: Record<TaskStatus, string> = {
  NOT_SENT: 'Not sent', SENT: 'Sent', DELIVERED: 'Delivered', REPLIED: 'Replied', ORDERED: 'Ordered', FAILED: 'Failed', OPTED_OUT: 'Opted out',
};

export type TaskChange = {
  status: TaskStatus;
  failureNote?: string | null;
  orderRef?: string | null;
  orderAmount?: string | null;
};

export type TaskChangeResult = {
  changed: number;
  /** Tasks left alone because the person opted out. */
  skippedOptedOut: number;
  optOut: OptOutResult | null;
  campaignFinished: boolean;
};

function assertAllowed(campaign: Campaign, status: TaskStatus, tasks: readonly { sentAt: Date | null }[]) {
  if (campaign.status === 'DRAFT') throw new UserError('Make the send list first.');
  // Replies and orders keep coming in after a campaign stops, so those stay open.
  const newSends = wasSent(status) && tasks.some((task) => task.sentAt === null);
  if (newSends && campaign.status === 'PAUSED') throw new UserError('This campaign is paused. Resume it to record more sends.');
  if (newSends && campaign.status === 'CANCELLED') throw new UserError('This campaign was cancelled, so no new sends can be recorded.');
}

/**
 * Records what a person did or saw in WhatsApp. This is the only place task
 * statuses change, so follow-ups, opt-outs and the log always stay in step.
 */
export async function changeTasks(tx: Tx, actor: Actor, campaign: Campaign, taskIds: readonly string[], change: TaskChange, now: Day): Promise<TaskChangeResult> {
  const { status } = change;
  const all = await tx.campaignTask.findMany({
    where: { campaignId: campaign.id, id: { in: [...taskIds] } },
    select: { id: true, status: true, sentAt: true, contactId: true, contact: { select: { phone: true } } },
  });
  const open = all.filter((task) => task.status !== 'OPTED_OUT');
  const skippedOptedOut = all.length - open.length;
  if (open.length === 0) {
    throw new UserError(all.length === 0 ? 'These people are not on this send list.' : 'They opted out, so this can no longer be changed.');
  }
  assertAllowed(campaign, status, open);

  if (status === 'OPTED_OUT') {
    const phones = open.flatMap((task) => (task.contact ? [task.contact.phone] : []));
    const optOut = await recordOptOuts(
      tx, actor, phones.map((phone) => ({ phone, reason: 'ASKED' as const, note: `Campaign: ${campaign.name}` })),
      { via: 'CAMPAIGN', today: now, taskIds: open.map((task) => task.id) },
    );
    return { changed: open.length, skippedOptedOut, optOut, campaignFinished: await settle(tx, campaign) };
  }

  const amount = change.orderAmount ? parsePrice(change.orderAmount) : null;
  if (change.orderAmount && amount === null) throw new UserError('Check the order amount.', { orderAmount: 'Use a number, for example 1400' });

  const at = new Date();
  const ids = open.map((task) => task.id);
  const data: Prisma.CampaignTaskUpdateManyMutationInput = {
    status, statusAt: at, updatedById: actor.id, claimedById: null, claimedUntil: null,
    failureNote: status === 'FAILED' ? (clean(change.failureNote)?.slice(0, 300) ?? null) : null,
    orderRef: status === 'ORDERED' ? (clean(change.orderRef)?.slice(0, 60) ?? null) : null,
    orderAmount: status === 'ORDERED' ? amount : null,
  };
  for (const part of chunk(ids, 5000)) {
    await tx.campaignTask.updateMany({ where: { id: { in: part } }, data });
    if (wasSent(status)) await tx.campaignTask.updateMany({ where: { id: { in: part }, sentAt: null }, data: { sentAt: at } });
    // "Failed" means it never reached them, so it does not count as a completed send.
    else await tx.campaignTask.updateMany({ where: { id: { in: part } }, data: { sentAt: null } });
  }

  await syncFollowUps(tx, actor, campaign, open, status, now);
  if (status === 'ORDERED') {
    const buyers = open.flatMap((task) => (task.contactId ? [task.contactId] : []));
    const day = dayToDate(now);
    await tx.contact.updateMany({ where: { id: { in: buyers }, OR: [{ lastPurchaseOn: null }, { lastPurchaseOn: { lt: day } }] }, data: { lastPurchaseOn: day } });
  }
  await audit(tx, actor, {
    action: 'task.status', entityType: 'campaign', entityId: campaign.id,
    summary: `Marked ${count(ids.length, 'person', 'people')} as ${STATUS_NAMES[status]} in ${campaign.name}`,
    meta: { status, tasks: open.slice(0, 1000).map((task) => ({ id: task.id, from: task.status })) },
  });
  const undone = status === 'NOT_SENT' ? open.filter((task) => task.status !== 'NOT_SENT').length : 0;
  return { changed: ids.length, skippedOptedOut, optOut: null, campaignFinished: await settle(tx, campaign, undone) };
}

/** Automatic reminders appear with a send and go away with an answer. */
async function syncFollowUps(tx: Tx, actor: Actor, campaign: Campaign, tasks: readonly { id: string; contactId: string | null }[], status: TaskStatus, now: Day) {
  const ids = tasks.map((task) => task.id);
  if (status === 'SENT' || status === 'DELIVERED') {
    if (!campaign.followUpDays || campaign.mode !== 'ONE_BY_ONE') return;
    const existing = await tx.followUp.findMany({ where: { taskId: { in: ids }, isAutomatic: true, status: { not: 'CANCELLED' } }, select: { taskId: true } });
    const covered = new Set(existing.map((item) => item.taskId));
    const due = dayToDate(addDays(now, campaign.followUpDays));
    await tx.followUp.createMany({
      data: tasks.flatMap((task) => (task.contactId && !covered.has(task.id)
        ? [{ contactId: task.contactId, campaignId: campaign.id, taskId: task.id, dueOn: due, isAutomatic: true, assignedToId: campaign.ownerId, createdById: actor.id }]
        : [])),
    });
    return;
  }
  const answered = status === 'REPLIED' || status === 'ORDERED';
  await tx.followUp.updateMany({
    where: { taskId: { in: ids }, isAutomatic: true, status: 'OPEN' },
    data: { status: answered ? 'DONE' : 'CANCELLED', closedAt: new Date() },
  });
}

/**
 * Finishes a campaign when nobody is left. `undone` is how many people this
 * change put back to "Not sent": if they are the only ones left, the campaign had
 * finished by itself and opens again. One that was finished by hand stays closed.
 */
async function settle(tx: Tx, campaign: Campaign, undone = 0): Promise<boolean> {
  await finishDoneCampaigns(tx);
  const left = await tx.campaignTask.count({ where: { campaignId: campaign.id, status: 'NOT_SENT' } });
  if (campaign.status === 'COMPLETED' && undone > 0 && left === undone) {
    await tx.campaign.update({ where: { id: campaign.id }, data: { status: 'ACTIVE', completedAt: null } });
  }
  return campaign.status === 'ACTIVE' && left === 0;
}

async function inCampaign<T>(campaignId: string, work: (tx: Tx, campaign: Campaign, now: Day) => Promise<T>): Promise<T> {
  return db.$transaction(async (tx) => {
    const campaign = await lockCampaign(tx, campaignId);
    return work(tx, campaign, today((await getSettings(tx)).timezone));
  }, LONG_TRANSACTION);
}

export async function updateTasks(actor: Actor, campaignId: string, taskIds: readonly string[], change: TaskChange): Promise<TaskChangeResult> {
  if (taskIds.length === 0) throw new UserError('Pick at least one person first.');
  return inCampaign(campaignId, (tx, campaign, now) => changeTasks(tx, actor, campaign, taskIds, change, now));
}

/** Updates everyone whose number is in a pasted list. */
export async function updateTasksByPhone(actor: Actor, campaignId: string, pasted: string, change: TaskChange) {
  const settings = await getSettings();
  const { valid, invalid } = parsePhoneList(pasted, settings);
  if (valid.length === 0) throw new UserError('No phone numbers found in this text.', { phones: 'Paste one number per line' });
  return inCampaign(campaignId, async (tx, campaign, now) => {
    const tasks = await tx.campaignTask.findMany({
      where: { campaignId, contact: { phone: { in: valid } } },
      select: { id: true, contact: { select: { phone: true } } },
    });
    const found = new Set(tasks.map((task) => task.contact!.phone));
    const notInCampaign = valid.filter((phone) => !found.has(phone));
    if (tasks.length === 0) throw new UserError('None of these numbers are on this send list.', { phones: 'None of these are on this send list' });
    const result = await changeTasks(tx, actor, campaign, tasks.map((task) => task.id), change, now);
    return { ...result, notInCampaign, unreadable: invalid };
  });
}

// ------------------------------------------------------------- send desk ---

/** How long a message stays reserved for the person who copied it. */
const HOLD_MINUTES = 5;

/** Unsent tasks of people who may still be messaged. */
export const readyToSend = (campaignId: string): Prisma.CampaignTaskWhereInput => ({
  campaignId, status: 'NOT_SENT', contact: { consentStatus: 'OPTED_IN' },
});

export async function nextTasks(actor: Actor, campaignId: string, take = 10) {
  const now = new Date();
  return db.campaignTask.findMany({
    where: { ...readyToSend(campaignId), OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }, { claimedById: actor.id }] },
    orderBy: [{ position: 'asc' }], take,
    select: { id: true, messageText: true, contact: { select: { id: true, name: true, phone: true, inPhone: true, savedOurNumber: true } } },
  });
}

/**
 * Called when someone copies a message. Holds the task for them, and says so if
 * a colleague got there first or the customer opted out a moment ago.
 */
export async function claimTask(actor: Actor, taskId: string): Promise<void> {
  const now = new Date();
  const { count: held } = await db.campaignTask.updateMany({
    where: {
      id: taskId, status: 'NOT_SENT', campaign: { status: 'ACTIVE' }, contact: { consentStatus: 'OPTED_IN' },
      OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }, { claimedById: actor.id }],
    },
    data: { claimedById: actor.id, claimedUntil: new Date(now.getTime() + HOLD_MINUTES * 60_000) },
  });
  if (held === 1) return;

  const task = await db.campaignTask.findUnique({ where: { id: taskId }, include: { contact: true, campaign: true } });
  if (!task || !task.contact) throw new UserError('This customer was deleted. Do not send this message.');
  if (task.contact.consentStatus !== 'OPTED_IN') throw new UserError('This customer can no longer be messaged. Do not send this message.');
  if (task.campaign.status !== 'ACTIVE') throw new UserError('This campaign is not running. Do not send this message.');
  if (task.status !== 'NOT_SENT') throw new UserError('Someone already sent this one. Do not send it again.');
  const holder = task.claimedById ? await db.user.findUnique({ where: { id: task.claimedById }, select: { name: true } }) : null;
  throw new UserError(`${holder?.name ?? 'Someone else'} is sending this one right now. Do not send it again.`);
}

/** Moves someone to the end of the list. */
export async function postponeTask(campaignId: string, taskId: string): Promise<void> {
  await inCampaign(campaignId, async (tx) => {
    const last = await tx.campaignTask.aggregate({ where: { campaignId }, _max: { position: true } });
    await tx.campaignTask.updateMany({ where: { id: taskId, campaignId, status: 'NOT_SENT' }, data: { position: (last._max.position ?? 0) + 1, claimedById: null, claimedUntil: null } });
  });
}

// -------------------------------------------------------- broadcast lists ---

/** After a person sent the broadcast on the phone: everyone on the list becomes "Sent". */
export async function markListSent(actor: Actor, listId: string): Promise<TaskChangeResult> {
  const list = await db.broadcastList.findUnique({ where: { id: listId } });
  if (!list) throw new UserError('This list no longer exists.');
  return inCampaign(list.campaignId, async (tx, campaign, now) => {
    const fresh = await tx.broadcastList.findUniqueOrThrow({ where: { id: listId } });
    if (fresh.sentAt) throw new UserError('This list is already marked as sent.');
    const tasks = await tx.campaignTask.findMany({ where: { listId, status: 'NOT_SENT', contact: { consentStatus: 'OPTED_IN' } }, select: { id: true } });
    if (tasks.length === 0) throw new UserError('Nobody on this list is waiting for a message.');
    const result = await changeTasks(tx, actor, campaign, tasks.map((task) => task.id), { status: 'SENT' }, now);
    await tx.broadcastList.update({ where: { id: listId }, data: { sentAt: new Date(), sentById: actor.id } });
    return result;
  });
}

export async function undoListSent(actor: Actor, listId: string): Promise<TaskChangeResult> {
  const list = await db.broadcastList.findUnique({ where: { id: listId } });
  if (!list) throw new UserError('This list no longer exists.');
  return inCampaign(list.campaignId, async (tx, campaign, now) => {
    const tasks = await tx.campaignTask.findMany({ where: { listId, status: 'SENT' }, select: { id: true } });
    if (tasks.length === 0) throw new UserError('Nobody on this list is still marked as Sent.');
    const result = await changeTasks(tx, actor, campaign, tasks.map((task) => task.id), { status: 'NOT_SENT' }, now);
    await tx.broadcastList.update({ where: { id: listId }, data: { sentAt: null, sentById: null } });
    return result;
  });
}

// ---------------------------------------------------------------- reading ---

export const TASK_PAGE_SIZE = 100;
export type TaskFilter = { status?: TaskStatus; q?: string; listId?: string };

export async function listTasks(campaignId: string, filter: TaskFilter, page: number) {
  const q = clean(filter.q);
  const phone = q ? normalizePhone(q, await getSettings()) : null;
  const where: Prisma.CampaignTaskWhereInput = {
    campaignId,
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.listId ? { listId: filter.listId } : {}),
    ...(q ? { contact: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: phone?.ok ? phone.e164 : q.replace(/\D/g, '') || q } }] } } : {}),
  };
  const [total, tasks] = await Promise.all([
    db.campaignTask.count({ where }),
    db.campaignTask.findMany({
      where, orderBy: { position: 'asc' }, skip: (page - 1) * TASK_PAGE_SIZE, take: TASK_PAGE_SIZE,
      include: { contact: { select: { id: true, name: true, phone: true, inPhone: true, savedOurNumber: true, consentStatus: true } }, list: { select: { name: true } } },
    }),
  ]);
  return { total, tasks, pages: Math.max(1, Math.ceil(total / TASK_PAGE_SIZE)) };
}
