import type { ConversationOutcome, Prisma, TaskStatus } from '@/generated/prisma/client';
import { dayToDate, isDay, today } from '@/lib/dates';
import { findOptOutKeyword } from '@/lib/opt-out-keywords';
import { normalizePhone } from '@/lib/phone';
import { maskPhone } from '@/lib/phone-format';
import { clean, cleanMultiline } from '@/lib/text';
import type { Actor } from './actor';
import { audit } from './audit';
import { lockCampaign } from './campaign-state';
import { recordOptOuts } from './consent';
import { markIfSuppressed } from './contacts';
import { db } from './db';
import { UserError } from './errors';
import { getSettings } from './settings';
import { changeTasks } from './tasks';

export { OUTCOME_NAMES } from '@/lib/labels';

export type ConversationInput = {
  contactId: string;
  /** For someone who is not in the app yet. */
  phone: string;
  name: string;
  campaignId: string | null;
  happenedOn: string;
  summary: string;
  outcome: ConversationOutcome;
  followUpOn: string;
  followUpNote: string;
  orderRef: string;
  orderAmount: string;
};

/** What a conversation means for the campaign task it answers. */
function taskStatusAfter(outcome: ConversationOutcome, current: TaskStatus): TaskStatus | null {
  if (current === 'OPTED_OUT') return null;
  if (outcome === 'ORDERED') return 'ORDERED';
  return current === 'ORDERED' ? null : 'REPLIED';
}

/**
 * Saves a conversation a person had in WhatsApp. The app never reads WhatsApp;
 * this is a logbook filled in by hand.
 */
export async function logConversation(actor: Actor, input: ConversationInput): Promise<{ optedOut: boolean; listsOnPhone: string[]; isNewContact: boolean }> {
  const settings = await getSettings();
  const now = today(settings.timezone);
  const summary = cleanMultiline(input.summary)?.slice(0, 2000);
  const fields: Record<string, string> = {};
  if (!summary) fields.summary = 'Write a short summary';
  if (!isDay(input.happenedOn)) fields.happenedOn = 'Pick a date';
  else if (input.happenedOn > now) fields.happenedOn = 'This date is in the future';
  if (input.followUpOn && (!isDay(input.followUpOn) || input.followUpOn < now)) fields.followUpOn = 'Pick today or a later date';
  let phone: string | null = null;
  if (!input.contactId) {
    const result = normalizePhone(input.phone, settings);
    if (result.ok) phone = result.e164;
    else fields.phone = result.message;
  }
  const first = Object.values(fields)[0];
  if (first) throw new UserError(first, fields);

  return db.$transaction(async (tx) => {
    let contact = input.contactId
      ? await tx.contact.findUnique({ where: { id: input.contactId } })
      : await tx.contact.findUnique({ where: { phone: phone! } });
    let isNewContact = false;
    if (!contact) {
      if (!phone) throw new UserError('This customer no longer exists.');
      // Writing to us is not a yes to campaigns, so consent stays "not recorded".
      contact = await tx.contact.create({ data: { phone, name: clean(input.name)?.slice(0, 120) ?? null } });
      await markIfSuppressed(tx, actor, contact, now);
      isNewContact = true;
      await audit(tx, actor, { action: 'contact.create', entityType: 'contact', entityId: contact.id, summary: `Added ${maskPhone(contact.phone)} from a conversation` });
    }

    let taskId: string | null = null;
    if (input.campaignId) {
      const campaign = await lockCampaign(tx, input.campaignId);
      const task = await tx.campaignTask.findUnique({ where: { campaignId_contactId: { campaignId: campaign.id, contactId: contact.id } } });
      taskId = task?.id ?? null;
      // Only an answer to a message that went out counts. Otherwise a chat would
      // turn into a send that never happened.
      const next = task?.sentAt && input.outcome !== 'OPTED_OUT' ? taskStatusAfter(input.outcome, task.status) : null;
      if (task && next && (task.status !== next || next === 'ORDERED')) {
        await changeTasks(tx, actor, campaign, [task.id], { status: next, orderRef: input.orderRef, orderAmount: input.orderAmount }, now);
      }
    }

    const conversation = await tx.conversation.create({
      data: { contactId: contact.id, campaignId: input.campaignId || null, taskId, happenedOn: dayToDate(input.happenedOn), summary: summary!, outcome: input.outcome, loggedById: actor.id },
    });

    let listsOnPhone: string[] = [];
    if (input.outcome === 'OPTED_OUT') {
      const keyword = findOptOutKeyword(summary, settings.optOutKeywords);
      const result = await recordOptOuts(
        tx, actor,
        [{ phone: contact.phone, reason: keyword ? 'KEYWORD' : 'ASKED', keyword, date: input.happenedOn, note: 'From a logged conversation' }],
        { via: 'CONVERSATION', today: now, taskIds: taskId ? [taskId] : [] },
      );
      listsOnPhone = result.listsOnPhone;
    } else if (input.followUpOn) {
      await tx.followUp.create({
        data: { contactId: contact.id, campaignId: input.campaignId || null, conversationId: conversation.id, dueOn: dayToDate(input.followUpOn), note: clean(input.followUpNote)?.slice(0, 300) ?? null, assignedToId: actor.id, createdById: actor.id },
      });
    }
    return { optedOut: input.outcome === 'OPTED_OUT', listsOnPhone, isNewContact };
  });
}

export async function deleteConversation(actor: Actor, id: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const { count } = await tx.conversation.deleteMany({ where: { id } });
    if (count) await audit(tx, actor, { action: 'conversation.delete', entityType: 'conversation', entityId: id, summary: 'Deleted a logged conversation' });
  });
}

export const CONVERSATION_PAGE_SIZE = 30;

export async function listConversations(filter: { q?: string; outcome?: ConversationOutcome; campaignId?: string }, page: number) {
  const q = clean(filter.q);
  const where: Prisma.ConversationWhereInput = {
    ...(filter.outcome ? { outcome: filter.outcome } : {}),
    ...(filter.campaignId ? { campaignId: filter.campaignId } : {}),
    ...(q ? { OR: [{ summary: { contains: q, mode: 'insensitive' } }, { contact: { name: { contains: q, mode: 'insensitive' } } }, ...(q.replace(/\D/g, '').length >= 3 ? [{ contact: { phone: { contains: q.replace(/\D/g, '').replace(/^0+/, '') } } }] : [])] } : {}),
  };
  const [total, conversations] = await Promise.all([
    db.conversation.count({ where }),
    db.conversation.findMany({
      where, orderBy: [{ happenedOn: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * CONVERSATION_PAGE_SIZE, take: CONVERSATION_PAGE_SIZE,
      include: { contact: { select: { id: true, name: true, phone: true, consentStatus: true } }, campaign: { select: { id: true, name: true } }, loggedBy: { select: { name: true } } },
    }),
  ]);
  return { total, conversations, pages: Math.max(1, Math.ceil(total / CONVERSATION_PAGE_SIZE)) };
}

/** Campaigns this customer was sent, newest first, for linking a reply. */
export async function campaignsOf(contactId: string) {
  const tasks = await db.campaignTask.findMany({
    where: { contactId, sentAt: { not: null } }, orderBy: { sentAt: 'desc' }, take: 20,
    select: { status: true, sentAt: true, campaign: { select: { id: true, name: true } } },
  });
  return tasks.map((task) => ({ id: task.campaign.id, name: task.campaign.name, status: task.status, sentAt: task.sentAt }));
}
