import type { Campaign, Prisma, SendMode } from '@/generated/prisma/client';
import { intoLists } from '@/lib/broadcast';
import { dayToDate, isDay, today, type Day } from '@/lib/dates';
import { renderMessage } from '@/lib/message';
import { checkMessage, type Check } from '@/lib/message-checks';
import { clean, cleanMultiline, count } from '@/lib/text';
import type { Actor } from './actor';
import { audit } from './audit';
import { lockCampaign } from './campaign-state';
import { lockOptOuts } from './consent';
import { chunk, db, LONG_TRANSACTION, type Tx } from './db';
import { UserError } from './errors';
import { toPicked, type PickedProduct } from './products';
import { countSegment, listEligible, readRules } from './segments';
import { getSettings } from './settings';
import { hasAccount } from './whatsapp/accounts';

export const MAX_PRODUCTS = 5;

export type CampaignInput = {
  name: string;
  segmentId: string;
  templateId: string | null;
  mode: SendMode;
  messageBody: string;
  messageBodyB?: string | null;
  productIds: string[];
  mediaUrls: string[];
  plannedOn: string;
  ownerId: string;
  followUpDays: number | null;
  notes: string;
};

async function readInput(input: CampaignInput) {
  const fields: Record<string, string> = {};
  const name = clean(input.name)?.slice(0, 100);
  const messageBody = cleanMultiline(input.messageBody)?.slice(0, 5000);
  const messageBodyB = cleanMultiline(input.messageBodyB)?.slice(0, 5000) || null;
  if (!name) fields.name = 'Give the campaign a name';
  if (!input.segmentId) fields.segmentId = 'Pick who gets it';
  if (!messageBody) fields.messageBody = 'Write the message';
  if (!isDay(input.plannedOn)) fields.plannedOn = 'Pick a date';
  if (input.productIds.length > MAX_PRODUCTS) fields.productIds = `Pick up to ${MAX_PRODUCTS} products`;
  const days = input.followUpDays;
  if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= 60)) fields.followUpDays = 'Between 1 and 60 days';
  const first = Object.values(fields)[0];
  if (first) throw new UserError(`${first}.`, fields);

  const [segment, owner] = await Promise.all([
    db.segment.findUnique({ where: { id: input.segmentId } }),
    db.user.findFirst({ where: { id: input.ownerId, isActive: true } }),
  ]);
  if (!segment) throw new UserError('This segment no longer exists.', { segmentId: 'Pick another segment' });
  if (!owner) throw new UserError('Pick who is in charge.', { ownerId: 'Pick who is in charge' });
  // Auto-send has nothing to send from until an account is linked.
  if (input.mode === 'AUTO' && !(await hasAccount())) {
    throw new UserError('Link a WhatsApp account before picking auto-send.', { mode: 'Link an account on the WhatsApp page first' });
  }
  return {
    name: name!, messageBody: messageBody!, messageBodyB, segmentId: segment.id, ownerId: owner.id, mode: input.mode,
    templateId: input.templateId || null, plannedOn: dayToDate(input.plannedOn),
    mediaUrls: input.mediaUrls,
    // A broadcast goes to hundreds of people, so per-person reminders would only be noise.
    followUpDays: input.mode === 'ONE_BY_ONE' ? days : null,
    notes: cleanMultiline(input.notes)?.slice(0, 2000) ?? null,
  };
}

export async function saveCampaign(actor: Actor, id: string | null, input: CampaignInput): Promise<string> {
  const data = await readInput(input);
  const productIds = [...new Set(input.productIds)];
  return db.$transaction(async (tx) => {
    if (id) {
      const current = await lockCampaign(tx, id);
      if (current.status !== 'DRAFT') throw new UserError('The send list is already made, so this campaign can no longer be edited. Duplicate it to make changes.');
      await tx.campaignProduct.deleteMany({ where: { campaignId: id } });
    }
    const campaign = id
      ? await tx.campaign.update({ where: { id }, data })
      : await tx.campaign.create({ data: { ...data, createdById: actor.id } });
    await tx.campaignProduct.createMany({ data: productIds.map((productId, position) => ({ campaignId: campaign.id, productId, position })) });
    await audit(tx, actor, { action: id ? 'campaign.update' : 'campaign.create', entityType: 'campaign', entityId: campaign.id, summary: `${id ? 'Changed' : 'Created'} the campaign ${campaign.name}` });
    return campaign.id;
  });
}

async function campaignProducts(tx: Tx, campaignId: string, timezone: string): Promise<PickedProduct[]> {
  const rows = await tx.campaignProduct.findMany({ where: { campaignId }, orderBy: { position: 'asc' }, include: { product: true } });
  return rows.map((row) => toPicked(row.product, timezone));
}

/** The same checks the composer shows, run again on the saved draft. */
export async function checkCampaign(campaign: Pick<Campaign, 'id' | 'segmentId' | 'mode' | 'messageBody' | 'messageBodyB'>, client: Tx = db): Promise<Check[]> {
  const settings = await getSettings(client);
  const products = await campaignProducts(client, campaign.id, settings.timezone);
  const segment = campaign.segmentId ? await client.segment.findUnique({ where: { id: campaign.segmentId } }) : null;
  const counts = segment ? await countSegment(readRules(segment), today(settings.timezone), client) : null;
  return checkMessage({
    body: campaign.messageBody + (campaign.messageBodyB ? ' ' + campaign.messageBodyB : ''), mode: campaign.mode, products,
    staleAfterDays: settings.staleProductDays, optOutKeywords: settings.optOutKeywords, listSize: settings.broadcastListSize,
    audience: { eligible: counts?.eligible ?? 0, messagedRecently: counts?.messagedRecently ?? 0 },
  });
}

type WrittenProduct = { name: string; price: string | null; link: string | null };
const written = (product: PickedProduct): WrittenProduct => ({ name: product.name, price: product.price, link: product.link });

/**
 * Makes the send list: one task per person who may be messaged right now, with
 * their finished text. Nothing is sent. A person does that in WhatsApp.
 */
export async function startCampaign(actor: Actor, id: string): Promise<number> {
  return db.$transaction(async (tx) => {
    await lockOptOuts(tx);
    const campaign = await lockCampaign(tx, id);
    if (campaign.status !== 'DRAFT') throw new UserError('This campaign already has its send list.');
    const settings = await getSettings(tx);
    const now = today(settings.timezone);

    const problem = (await checkCampaign(campaign, tx)).find((check) => check.level === 'error');
    if (problem) throw new UserError(problem.text);

    if (campaign.mode === 'AUTO') {
      const account = await tx.whatsAppAccount.findFirst({ where: { status: 'LINKED', jid: { not: null } }, select: { label: true } });
      if (!account) {
        throw new UserError('No linked account is connected, so an auto-send campaign cannot start. Reconnect it on the WhatsApp page, then start this again.');
      }
      await audit(tx, actor, {
        action: 'campaign.start', entityType: 'campaign', entityId: id,
        summary: `Auto-send will use the linked account ${account.label} for ${campaign.name}`,
      });
    }

    const segment = await tx.segment.findUniqueOrThrow({ where: { id: campaign.segmentId! } });
    const people = await listEligible(readRules(segment), now, tx);
    const products = await campaignProducts(tx, id, settings.timezone);
    const textFor = (name: string | null, isB = false) => renderMessage(isB && campaign.messageBodyB ? campaign.messageBodyB : campaign.messageBody, { name, nameFallback: settings.nameFallback, products }).text;

    const lists =
      campaign.mode === 'BROADCAST'
        ? intoLists(people, settings.broadcastListSize, campaign.name)
        : [{ number: 0, name: '', people }];
    let position = 0;
    for (const list of lists) {
      const listId = campaign.mode === 'BROADCAST'
        ? (await tx.broadcastList.create({ data: { campaignId: id, number: list.number, name: list.name } })).id
        : null;
      const tasks = list.people.map((person) => ({ campaignId: id, contactId: person.id, listId, position: position++, messageText: textFor(person.name) }));
      for (const part of chunk(tasks, 1000)) await tx.campaignTask.createMany({ data: part });
    }

    for (const product of products) {
      await tx.campaignProduct.update({ where: { campaignId_productId: { campaignId: id, productId: product.id } }, data: { writtenAs: written(product) } });
    }
    await tx.campaign.update({ where: { id }, data: { status: 'ACTIVE', startedAt: new Date() } });
    await audit(tx, actor, {
      action: 'campaign.start', entityType: 'campaign', entityId: id,
      summary: `Made the send list of ${campaign.name}: ${count(people.length, 'person', 'people')}${lists.length > 1 ? ` in ${lists.length} lists` : ''}`,
      meta: { people: people.length, mode: campaign.mode },
    });
    return people.length;
  }, LONG_TRANSACTION);
}

export type PriceChange = { id: string; name: string; changes: string[] };

/** Products whose details no longer match what the unsent messages say. */
export async function findOutdatedProducts(campaignId: string, client: Tx = db): Promise<PriceChange[]> {
  const settings = await getSettings(client);
  const rows = await client.campaignProduct.findMany({ where: { campaignId }, orderBy: { position: 'asc' }, include: { product: true } });
  return rows.flatMap((row) => {
    const before = row.writtenAs as WrittenProduct | null;
    if (!before) return [];
    const now = written(toPicked(row.product, settings.timezone));
    const changes = (['name', 'price', 'link'] as const).filter((field) => before[field] !== now[field]);
    return changes.length ? [{ id: row.productId, name: now.name, changes: changes.map((field) => ({ name: 'name', price: 'price', link: 'link' })[field]) }] : [];
  });
}

/** Writes unsent messages again with today's product details. Sent ones stay as they were. */
export async function rewriteUnsent(actor: Actor, id: string): Promise<number> {
  return db.$transaction(async (tx) => {
    const campaign = await lockCampaign(tx, id);
    if (campaign.status !== 'ACTIVE' && campaign.status !== 'PAUSED') throw new UserError('This campaign has no unsent messages to update.');
    const problem = (await checkCampaign(campaign, tx)).find((check) => check.level === 'error' && check.id !== 'nobody');
    if (problem) throw new UserError(problem.text);
    const settings = await getSettings(tx);
    const products = await campaignProducts(tx, id, settings.timezone);
    const tasks = await tx.campaignTask.findMany({ where: { campaignId: id, status: 'NOT_SENT' }, select: { id: true, contact: { select: { name: true } } } });
    for (const part of chunk(tasks, 1000)) {
      const values = JSON.stringify(part.map((task, index) => ({
        id: task.id,
        text: renderMessage((index % 2 === 1 && campaign.messageBodyB) ? campaign.messageBodyB : campaign.messageBody, { name: task.contact?.name ?? null, nameFallback: settings.nameFallback, products }).text,
      })));
      await tx.$executeRaw`
        UPDATE "CampaignTask" t SET "messageText" = v."text", "updatedAt" = now()
        FROM jsonb_to_recordset(${values}::jsonb) AS v("id" text, "text" text) WHERE t."id" = v."id"`;
    }
    for (const product of products) {
      await tx.campaignProduct.update({ where: { campaignId_productId: { campaignId: id, productId: product.id } }, data: { writtenAs: written(product) } });
    }
    await audit(tx, actor, { action: 'campaign.rewrite', entityType: 'campaign', entityId: id, summary: `Updated ${count(tasks.length, 'unsent message')} in ${campaign.name}` });
    return tasks.length;
  }, LONG_TRANSACTION);
}

// -------------------------------------------------- pause, resume, cancel ---

type Move = 'pause' | 'resume' | 'cancel' | 'finish';
const MOVES: Record<Move, { from: Campaign['status'][]; to: Campaign['status']; done: string }> = {
  pause: { from: ['ACTIVE'], to: 'PAUSED', done: 'Paused' },
  resume: { from: ['PAUSED'], to: 'ACTIVE', done: 'Resumed' },
  cancel: { from: ['DRAFT', 'ACTIVE', 'PAUSED'], to: 'CANCELLED', done: 'Cancelled' },
  finish: { from: ['ACTIVE', 'PAUSED'], to: 'COMPLETED', done: 'Finished' },
};

export async function moveCampaign(actor: Actor, id: string, move: Move): Promise<void> {
  const { from, to, done } = MOVES[move];
  await db.$transaction(async (tx) => {
    const campaign = await lockCampaign(tx, id);
    if (!from.includes(campaign.status)) throw new UserError('This campaign has changed in the meantime. Reload the page.');
    const now = new Date();
    await tx.campaign.update({
      where: { id },
      data: { status: to, completedAt: to === 'COMPLETED' ? now : null, cancelledAt: to === 'CANCELLED' ? now : null },
    });
    if (to === 'CANCELLED') {
      await tx.followUp.updateMany({ where: { campaignId: id, status: 'OPEN', isAutomatic: true }, data: { status: 'CANCELLED', closedAt: now } });
    }
    await audit(tx, actor, { action: `campaign.${move}`, entityType: 'campaign', entityId: id, summary: `${done} the campaign ${campaign.name}` });
  });
}

/** A new draft with the same content. People are picked fresh when its send list is made. */
export async function duplicateCampaign(actor: Actor, id: string): Promise<string> {
  const settings = await getSettings();
  return db.$transaction(async (tx) => {
    const source = await tx.campaign.findUnique({ where: { id }, include: { products: true } });
    if (!source) throw new UserError('This campaign no longer exists.');
    const copy = await tx.campaign.create({
      data: {
        name: `Copy of ${source.name}`.slice(0, 100), mode: source.mode, segmentId: source.segmentId, templateId: source.templateId,
        messageBody: source.messageBody, messageBodyB: source.messageBodyB, plannedOn: dayToDate(today(settings.timezone)), ownerId: source.ownerId ?? actor.id,
        followUpDays: source.followUpDays, notes: source.notes, createdById: actor.id, mediaUrls: source.mediaUrls,
        products: { create: source.products.map(({ productId, position }) => ({ productId, position })) },
      },
    });
    await audit(tx, actor, { action: 'campaign.duplicate', entityType: 'campaign', entityId: copy.id, summary: `Copied the campaign ${source.name}`, meta: { from: id } });
    return copy.id;
  });
}

export async function deleteDraft(actor: Actor, id: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const campaign = await lockCampaign(tx, id);
    if (campaign.status !== 'DRAFT') throw new UserError('Only drafts can be deleted. Cancel this campaign instead, so its history stays.');
    await tx.campaign.delete({ where: { id } });
    await audit(tx, actor, { action: 'campaign.delete', entityType: 'campaign', entityId: id, summary: `Deleted the draft ${campaign.name}` });
  });
}

// ---------------------------------------------------------------- reading ---

export type Progress = { total: number; notSent: number; sent: number; replied: number; ordered: number; failed: number; optedOut: number; delivered: number; everSent: number };

const EMPTY: Progress = { total: 0, notSent: 0, sent: 0, delivered: 0, replied: 0, ordered: 0, failed: 0, optedOut: 0, everSent: 0 };

export async function campaignProgress(ids: readonly string[]): Promise<Map<string, Progress>> {
  const result = new Map(ids.map((id) => [id, { ...EMPTY }]));
  if (ids.length === 0) return result;
  const rows = await db.campaignTask.groupBy({ by: ['campaignId', 'status'], where: { campaignId: { in: [...ids] } }, _count: { _all: true, sentAt: true } });
  const keys = { NOT_SENT: 'notSent', SENT: 'sent', DELIVERED: 'delivered', REPLIED: 'replied', ORDERED: 'ordered', FAILED: 'failed', OPTED_OUT: 'optedOut' } as const;
  for (const row of rows) {
    const progress = result.get(row.campaignId)!;
    progress[keys[row.status]] = row._count._all;
    progress.total += row._count._all;
    progress.everSent += row._count.sentAt;
  }
  return result;
}

export type CampaignFilter = { status?: 'open' | 'done' | 'all' };

export async function listCampaigns(filter: CampaignFilter) {
  const where: Prisma.CampaignWhereInput =
    filter.status === 'done' ? { status: { in: ['COMPLETED', 'CANCELLED'] } }
    : filter.status === 'all' ? {}
    : { status: { in: ['DRAFT', 'ACTIVE', 'PAUSED'] } };
  const campaigns = await db.campaign.findMany({
    where, orderBy: [{ plannedOn: 'desc' }, { createdAt: 'desc' }], take: 200,
    include: { segment: { select: { name: true } }, owner: { select: { name: true } }, _count: { select: { lists: true } } },
  });
  const progress = await campaignProgress(campaigns.map((campaign) => campaign.id));
  return campaigns.map((campaign) => ({ ...campaign, progress: progress.get(campaign.id)! }));
}

export async function getCampaign(id: string) {
  return db.campaign.findUnique({
    where: { id },
    include: {
      segment: true,
      owner: { select: { id: true, name: true } },
      products: { orderBy: { position: 'asc' }, include: { product: true } },
      lists: { orderBy: { number: 'asc' } },
    },
  });
}

export const isLate = (campaign: Pick<Campaign, 'status' | 'plannedOn'>, now: Day, notSent: number) =>
  (campaign.status === 'ACTIVE' || campaign.status === 'DRAFT') && campaign.plannedOn < dayToDate(now) && (campaign.status === 'DRAFT' || notSent > 0);
