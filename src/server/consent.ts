import type { OptOutReason, Prisma, RecordVia } from '@/generated/prisma/client';
import { NOT_A_YES, soundsLikeNoConsent } from '@/lib/consent';
import { addDays, dateToDay, dayToDate, formatDay, isDay, type Day } from '@/lib/dates';
import { maskPhone } from '@/lib/phone-format';
import { clean, count } from '@/lib/text';
import type { Actor } from './actor';
import { audit } from './audit';
import { finishDoneCampaigns } from './campaign-state';
import { chunk, db, LONG_TRANSACTION, type Tx } from './db';
import { UserError } from './errors';
import { getToday } from './settings';

/**
 * Opt-outs and the making of send lists take the same lock. Without it, someone
 * who opts out while a list is being made could still end up on it.
 */
export const lockOptOuts = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(7001)`;

// ------------------------------------------------------------ agreeing ---

export type ConsentInput = { source: string; date: Day; evidence?: string | null };

function checkConsent(input: ConsentInput, now: Day): { source: string; date: Day; evidence: string | null } {
  const source = clean(input.source)?.slice(0, 120);
  if (!source) throw new UserError('Say where they agreed.', { source: 'Say where they agreed' });
  if (soundsLikeNoConsent(source)) throw new UserError(NOT_A_YES, { source: NOT_A_YES });
  if (!isDay(input.date)) throw new UserError('Pick the date they agreed.', { date: 'Pick the date they agreed' });
  if (input.date > now) throw new UserError('The date they agreed is in the future.', { date: 'This date is in the future' });
  return { source, date: input.date, evidence: clean(input.evidence)?.slice(0, 300) ?? null };
}

/** Records a yes for one or more customers. All of them, or none. */
export async function recordConsent(
  actor: Actor,
  contactIds: readonly string[],
  input: ConsentInput,
  via: RecordVia = 'MANUAL',
): Promise<number> {
  const { source, date, evidence } = checkConsent(input, await getToday());
  return db.$transaction(async (tx) => {
    await lockOptOuts(tx);
    const contacts = await tx.contact.findMany({
      where: { id: { in: [...contactIds] } },
      select: { id: true, phone: true, consentEvents: { where: { OR: [{ status: 'OPTED_OUT' }, { via: 'CORRECTION' }] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 } },
    });
    if (contacts.length === 0) throw new UserError('These customers no longer exist.');

    const blocked = await tx.suppression.count({ where: { phone: { in: contacts.map((contact) => contact.phone) } } });
    if (blocked > 0) {
      throw new UserError(
        contacts.length === 1
          ? 'This number is on the opt-out list. An admin has to take it off first.'
          : `${count(blocked, 'person', 'people')} you picked opted out. Leave them out and try again.`,
      );
    }
    // An opt-out that was corrected as a mistake does not count.
    const optedOutLater = contacts.find(({ consentEvents: [last] }) => last?.status === 'OPTED_OUT' && dateToDay(last.occurredOn) > date);
    if (optedOutLater) {
      const last = optedOutLater.consentEvents[0]!.occurredOn;
      throw new UserError(`They opted out on ${formatDay(last)}. Only a yes given after that counts.`, { date: `Must be ${formatDay(last)} or later` });
    }

    const ids = contacts.map((contact) => contact.id);
    await tx.consentEvent.createMany({
      data: ids.map((contactId) => ({ contactId, status: 'OPTED_IN' as const, source, occurredOn: dayToDate(date), evidence, via, recordedById: actor.id })),
    });
    await tx.contact.updateMany({
      where: { id: { in: ids } },
      data: { consentStatus: 'OPTED_IN', consentSource: source, consentDate: dayToDate(date) },
    });
    await audit(tx, actor, {
      action: 'consent.record',
      entityType: ids.length === 1 ? 'contact' : undefined,
      entityId: ids.length === 1 ? ids[0] : undefined,
      summary: ids.length === 1 ? `Recorded a yes from ${maskPhone(contacts[0]!.phone)}: ${source}, ${formatDay(date)}` : `Recorded a yes from ${count(ids.length, 'customer')}: ${source}, ${formatDay(date)}`,
      meta: { source, date, contacts: ids.slice(0, 1000) },
    });
    return ids.length;
  }, LONG_TRANSACTION);
}

/** For a yes that was recorded by mistake. The history keeps both entries. */
export async function withdrawConsent(actor: Actor, contactId: string, reason: string): Promise<void> {
  const note = clean(reason)?.slice(0, 300);
  if (!note) throw new UserError('Say why the consent is being removed.', { reason: 'Say why' });
  const now = await getToday();
  await db.$transaction(async (tx) => {
    const contact = await tx.contact.findUnique({ where: { id: contactId } });
    if (!contact) throw new UserError('This customer no longer exists.');
    if (contact.consentStatus !== 'OPTED_IN') throw new UserError('No consent is recorded for this customer.');
    await tx.consentEvent.create({
      data: { contactId, status: 'UNKNOWN', source: note, occurredOn: dayToDate(now), via: 'MANUAL', recordedById: actor.id },
    });
    await tx.contact.update({ where: { id: contactId }, data: { consentStatus: 'UNKNOWN', consentSource: null, consentDate: null } });
    await tx.campaignTask.updateMany({
      where: { contactId, status: 'NOT_SENT' },
      data: { status: 'FAILED', failureNote: 'No consent on record', statusAt: new Date(), updatedById: actor.id },
    });
    await finishDoneCampaigns(tx);
    await audit(tx, actor, {
      action: 'consent.withdraw', entityType: 'contact', entityId: contactId,
      summary: `Removed the recorded yes of ${maskPhone(contact.phone)}`,
    });
  });
}

// ---------------------------------------------------------- opting out ---

export type OptOutInput = {
  phone: string;
  reason: OptOutReason;
  keyword?: string | null;
  note?: string | null;
  date?: Day;
};

export type OptOutResult = {
  /** Numbers newly added to the list. */
  added: number;
  /** Numbers that were on it already. */
  already: number;
  /** Broadcast lists on the phone that still contain these people. */
  listsOnPhone: string[];
};

/**
 * Unsent messages and campaign reminders stop everywhere. A message they answered
 * keeps its status, unless the answer to it was the opt-out (options.taskIds).
 */
export async function stopMessages(tx: Tx, actor: Actor, contactIds: readonly string[], now = new Date()): Promise<void> {
  await tx.campaignTask.updateMany({
    where: { contactId: { in: [...contactIds] }, status: { in: ['NOT_SENT', 'FAILED'] } },
    data: { status: 'OPTED_OUT', statusAt: now, updatedById: actor.id },
  });
  await tx.followUp.updateMany({
    where: { contactId: { in: [...contactIds] }, status: 'OPEN', OR: [{ isAutomatic: true }, { campaignId: { not: null } }] },
    data: { status: 'CANCELLED', closedAt: now },
  });
}

/**
 * Puts numbers on the opt-out list and stops everything planned for them.
 * Nothing about this may fail halfway, so callers can pass their transaction.
 */
export async function recordOptOuts(
  tx: Tx,
  actor: Actor,
  inputs: readonly OptOutInput[],
  options: { via: RecordVia; today: Day; importBatchId?: string; taskIds?: readonly string[] },
): Promise<OptOutResult> {
  await lockOptOuts(tx);
  const wanted = new Map(inputs.map((input) => [input.phone, input]));
  const phones = [...wanted.keys()];
  const known = new Set<string>();
  const contacts: { id: string; phone: string }[] = [];
  for (const part of chunk(phones, 5000)) {
    for (const row of await tx.suppression.findMany({ where: { phone: { in: part } }, select: { phone: true } })) known.add(row.phone);
    contacts.push(...(await tx.contact.findMany({ where: { phone: { in: part } }, select: { id: true, phone: true } })));
  }
  const fresh = phones.filter((phone) => !known.has(phone));
  const dateOf = (phone: string) => dayToDate(wanted.get(phone)?.date ?? options.today);

  for (const part of chunk(fresh, 1000)) {
    await tx.suppression.createMany({
      data: part.map((phone) => {
        const { reason, keyword, note } = wanted.get(phone)!;
        return { phone, reason, keyword: keyword ?? null, note: clean(note)?.slice(0, 500) ?? null, via: options.via, optedOutOn: dateOf(phone), createdById: actor.id };
      }),
    });
  }

  const freshSet = new Set(fresh);
  const changed = contacts.filter((contact) => freshSet.has(contact.phone));
  const contactIds = contacts.map((contact) => contact.id);
  for (const part of chunk(changed, 1000)) {
    await tx.consentEvent.createMany({
      data: part.map((contact) => {
        const { reason, keyword, note } = wanted.get(contact.phone)!;
        return {
          contactId: contact.id, status: 'OPTED_OUT' as const, occurredOn: dateOf(contact.phone), via: options.via,
          source: keyword ? `Wrote "${keyword}"` : OPT_OUT_REASONS[reason], evidence: clean(note)?.slice(0, 300) ?? null,
          recordedById: actor.id, importBatchId: options.importBatchId ?? null,
        };
      }),
    });
  }

  const now = new Date();
  const listsOnPhone = new Set<string>();
  for (const part of chunk(contactIds, 5000)) {
    await tx.contact.updateMany({ where: { id: { in: part } }, data: { consentStatus: 'OPTED_OUT', consentSource: null, consentDate: null } });
    await stopMessages(tx, actor, part, now);
    const lists = await tx.broadcastList.findMany({
      where: { sentAt: { not: null }, tasks: { some: { contactId: { in: part } } } },
      select: { name: true }, orderBy: { sentAt: 'desc' }, take: 20,
    });
    lists.forEach((list) => listsOnPhone.add(list.name));
  }
  if (options.taskIds?.length) {
    await tx.campaignTask.updateMany({
      where: { id: { in: [...options.taskIds] }, contactId: { in: contactIds } },
      data: { status: 'OPTED_OUT', statusAt: now, updatedById: actor.id },
    });
  }

  await finishDoneCampaigns(tx);

  if (fresh.length > 0) {
    await audit(tx, actor, {
      action: 'optout.add',
      entityType: changed.length === 1 && fresh.length === 1 ? 'contact' : undefined,
      entityId: changed.length === 1 && fresh.length === 1 ? changed[0]!.id : undefined,
      summary: fresh.length === 1 ? `Added ${maskPhone(fresh[0]!)} to the opt-out list` : `Added ${count(fresh.length, 'number')} to the opt-out list`,
      meta: { via: options.via, count: fresh.length } satisfies Prisma.InputJsonValue,
    });
  }
  return { added: fresh.length, already: known.size, listsOnPhone: [...listsOnPhone] };
}

import { OPT_OUT_REASONS } from '@/lib/labels';
export { OPT_OUT_REASONS };
export async function optOut(
  actor: Actor,
  inputs: readonly OptOutInput[],
  options: { via: RecordVia; taskIds?: readonly string[] },
): Promise<OptOutResult> {
  if (inputs.length === 0) throw new UserError('Enter at least one phone number.', { phones: 'Enter at least one phone number' });
  const now = await getToday();
  if (inputs.some((input) => input.date && input.date > now)) {
    throw new UserError('The opt-out date is in the future.', { date: 'This date is in the future' });
  }
  return db.$transaction((tx) => recordOptOuts(tx, actor, inputs, { ...options, today: now }), LONG_TRANSACTION);
}

export type LiftInput = {
  reason: string;
  /** The number should never have been on the list, so what was there before comes back. */
  mistake: boolean;
};

/**
 * Takes a number off the list. After a real opt-out the old yes is gone for good
 * and a new one has to be recorded. After a mistake the earlier state returns.
 */
export async function liftOptOut(actor: Actor, suppressionId: string, input: LiftInput): Promise<void> {
  const note = clean(input.reason)?.slice(0, 300);
  if (!note) throw new UserError('Say why this number is coming off the list.', { reason: 'Say why' });
  const now = await getToday();
  await db.$transaction(async (tx) => {
    await lockOptOuts(tx);
    const entry = await tx.suppression.findUnique({ where: { id: suppressionId } });
    if (!entry) throw new UserError('This number is no longer on the list.');
    await tx.suppression.delete({ where: { id: entry.id } });

    const contact = await tx.contact.findUnique({
      where: { phone: entry.phone },
      include: { consentEvents: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] } },
    });
    if (contact) {
      const optOutAt = contact.consentEvents.findIndex((event) => event.status === 'OPTED_OUT');
      const before = input.mistake && optOutAt >= 0 ? contact.consentEvents[optOutAt + 1] : undefined;
      const restored = before?.status === 'OPTED_IN' && before.source ? before : null;
      await tx.consentEvent.create({
        data: {
          contactId: contact.id,
          status: restored ? 'OPTED_IN' : 'UNKNOWN',
          source: restored?.source ?? 'Taken off the opt-out list',
          occurredOn: restored?.occurredOn ?? dayToDate(now),
          evidence: input.mistake ? `The opt-out was a mistake: ${note}` : note,
          via: input.mistake ? 'CORRECTION' : 'MANUAL',
          recordedById: actor.id,
        },
      });
      await tx.contact.update({
        where: { id: contact.id },
        data: restored
          ? { consentStatus: 'OPTED_IN', consentSource: restored.source, consentDate: restored.occurredOn }
          : { consentStatus: 'UNKNOWN', consentSource: null, consentDate: null },
      });
      if (input.mistake) {
        await tx.campaignTask.updateMany({
          where: { contactId: contact.id, status: 'OPTED_OUT', sentAt: null, campaign: { status: { in: ['ACTIVE', 'PAUSED'] } } },
          data: { status: 'NOT_SENT', statusAt: null, updatedById: actor.id },
        });
      }
    }
    await audit(tx, actor, {
      action: 'optout.lift', entityType: contact ? 'contact' : undefined, entityId: contact?.id,
      summary: `Took ${maskPhone(entry.phone)} off the opt-out list${input.mistake ? ' (added by mistake)' : ''}`,
      meta: { reason: note, mistake: input.mistake },
    });
  });
}

export const OPT_OUT_PAGE_SIZE = 50;

/** The opt-out list, newest first, with the customer each number belongs to. */
export async function listOptOuts(page: number) {
  const [total, entries] = await Promise.all([
    db.suppression.count(),
    db.suppression.findMany({
      orderBy: [{ optedOutOn: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * OPT_OUT_PAGE_SIZE,
      take: OPT_OUT_PAGE_SIZE,
    }),
  ]);
  const people = await db.contact.findMany({ where: { phone: { in: entries.map((entry) => entry.phone) } }, select: { id: true, name: true, phone: true } });
  const byPhone = new Map(people.map((person) => [person.phone, person]));
  return { total, pages: Math.max(1, Math.ceil(total / OPT_OUT_PAGE_SIZE)), entries: entries.map((entry) => ({ ...entry, contact: byPhone.get(entry.phone) ?? null })) };
}

/** Consent older than this is worth confirming again. Shown as advice only. */
export const OLD_CONSENT_DAYS = 730;
export const isOldConsent = (date: Day, now: Day) => date < addDays(now, -OLD_CONSENT_DAYS);
