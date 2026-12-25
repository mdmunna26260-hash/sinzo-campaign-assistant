import { z } from 'zod';
import { Prisma, type Contact, type SavedState } from '@/generated/prisma/client';
import { dayToDate, isDay, type Day } from '@/lib/dates';
import { normalizePhone } from '@/lib/phone';
import { can } from '@/lib/permissions';
import { maskPhone, phoneDigits } from '@/lib/phone-format';
import { clean, cleanMultiline, count, mergeTags, parseTags, toAsciiDigits } from '@/lib/text';
import type { Actor } from './actor';
import { audit } from './audit';
import { finishDoneCampaigns } from './campaign-state';
import { recordOptOuts, stopMessages } from './consent';
import { chunk, db, LONG_TRANSACTION, type Tx } from './db';
import { UserError } from './errors';
import { oneOf, param } from './form';
import { getSettings, getToday } from './settings';

export const PAGE_SIZE = 50;

export type ContactFilter = {
  q?: string;
  consent?: 'agreed' | 'unknown' | 'opted_out';
  tag?: string;
  label?: string;
  saved?: 'yes' | 'no';
};

/** Matches names, tags, and any part of a phone number however it is typed. */
function searchWhere(q: string): Prisma.ContactWhereInput {
  const digits = toAsciiDigits(q).replace(/\D/g, '').replace(/^(00)?880?(?=1)|^0+/, '');
  const matches: Prisma.ContactWhereInput[] = [
    { name: { contains: q, mode: 'insensitive' } },
    { tags: { has: q } },
    { notes: { contains: q, mode: 'insensitive' } },
  ];
  if (digits.length >= 2 && /^[\d\s+()-]+$/.test(toAsciiDigits(q))) matches.push({ phone: { contains: digits } });
  return { OR: matches };
}

export function contactWhere(filter: ContactFilter): Prisma.ContactWhereInput {
  const and: Prisma.ContactWhereInput[] = [];
  const q = clean(filter.q);
  if (q) and.push(searchWhere(q));
  if (filter.consent) and.push({ consentStatus: { agreed: 'OPTED_IN', unknown: 'UNKNOWN', opted_out: 'OPTED_OUT' }[filter.consent] as Contact['consentStatus'] });
  if (filter.tag) and.push({ tags: { has: filter.tag } });
  if (filter.label) and.push({ segmentLabel: filter.label });
  if (filter.saved) and.push({ inPhone: filter.saved === 'yes' });
  return { AND: and };
}

/** Reads the filters from an address, so the page and the export always agree. */
export function readContactFilter(params: Record<string, string | string[] | undefined>): ContactFilter {
  return {
    q: param(params.q).slice(0, 100) || undefined,
    consent: oneOf(params.consent, ['agreed', 'unknown', 'opted_out']),
    tag: param(params.tag) || undefined,
    label: param(params.label) || undefined,
    saved: oneOf(params.saved, ['yes', 'no']),
  };
}

const selectionSchema = z.union([
  z.object({ ids: z.array(z.string().max(40)).min(1).max(1000) }),
  z.object({
    filter: z.object({ q: z.string().max(100), consent: z.enum(['agreed', 'unknown', 'opted_out']), tag: z.string().max(100), label: z.string().max(100), saved: z.enum(['yes', 'no']) }).partial(),
    /** How many people the page showed when "select all" was pressed. */
    expected: z.number().int(),
  }),
]);
export type ContactSelection = z.infer<typeof selectionSchema>;

/** The customers someone ticked, or everyone who matches the filters on the page. */
export async function selectContacts(selection: ContactSelection): Promise<{ id: string; phone: string }[]> {
  const parsed = selectionSchema.parse(selection);
  const where = 'ids' in parsed ? { id: { in: parsed.ids } } : contactWhere(parsed.filter);
  const contacts = await db.contact.findMany({ where, select: { id: true, phone: true } });
  if (contacts.length === 0) throw new UserError('Pick at least one customer first.');
  if ('expected' in parsed && parsed.expected !== contacts.length) throw new UserError('This list changed in the meantime. Check it and try again.');
  return contacts;
}

export async function listContacts(filter: ContactFilter, page: number) {
  const where = contactWhere(filter);
  const [total, contacts] = await Promise.all([
    db.contact.count({ where }),
    db.contact.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
  ]);
  return { total, contacts, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}

/** Tags and customer types in use, most common first. */
export async function listTagsAndLabels(): Promise<{ tags: string[]; labels: string[] }> {
  const [tags, labels] = await Promise.all([
    db.$queryRaw<{ value: string }[]>`
      SELECT min(t) AS value FROM "Contact", unnest("tags") AS t GROUP BY lower(t) ORDER BY count(*) DESC, min(t) LIMIT 200`,
    db.$queryRaw<{ value: string }[]>`
      SELECT "segmentLabel" AS value FROM "Contact" WHERE "segmentLabel" IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 100`,
  ]);
  return { tags: tags.map((row) => row.value), labels: labels.map((row) => row.value) };
}

/** Everything the customer page shows. */
export async function getContact(id: string) {
  const contact = await db.contact.findUnique({
    where: { id },
    include: {
      consentEvents: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], include: { recordedBy: { select: { name: true } } } },
      tasks: {
        // Unserved messages come first, then the newest send.
        orderBy: [{ sentAt: 'desc' }, { createdAt: 'desc' }],
        take: 30,
        select: {
          id: true, status: true, sentAt: true, statusAt: true, failureNote: true, orderRef: true, orderAmount: true, messageText: true,
          campaign: { select: { id: true, name: true } },
        },
      },
      conversations: {
        orderBy: [{ happenedOn: 'desc' }, { createdAt: 'desc' }],
        take: 30,
        select: { id: true, happenedOn: true, summary: true, outcome: true, campaign: { select: { id: true, name: true } }, loggedBy: { select: { name: true } } },
      },
      followUps: {
        where: { status: 'OPEN' },
        orderBy: { dueOn: 'asc' },
        select: { id: true, dueOn: true, note: true, isAutomatic: true, campaign: { select: { id: true, name: true } }, assignedTo: { select: { name: true } } },
      },
    },
  });
  if (!contact) return null;
  const optOut = await db.suppression.findUnique({ where: { phone: contact.phone } });
  return { ...contact, optOut };
}

// -------------------------------------------------------- one customer ---

export type ContactInput = {
  name: string;
  phone: string;
  tags: string;
  segmentLabel: string;
  lastPurchaseOn: string;
  notes: string;
  inPhone: boolean;
  savedOurNumber: string;
};

/**
 * The form becomes a row. `currentPhone` lets an unchanged number pass, even a
 * foreign one: those can be edited but not added.
 */
async function readContactInput(input: ContactInput, currentPhone?: string) {
  const settings = await getSettings();
  const result = normalizePhone(input.phone, settings);
  const sameAsCurrent = currentPhone !== undefined && phoneDigits(result.ok ? result.e164 : input.phone) === phoneDigits(currentPhone);
  if (!result.ok && !sameAsCurrent) throw new UserError(result.message, { phone: result.message });
  if (result.ok && result.foreign && !settings.allowForeignNumbers && !sameAsCurrent) {
    throw new UserError('That number is from another country. Turn on foreign numbers in Settings if you need it.', { phone: 'This number is from another country' });
  }
  let lastPurchaseOn: Date | null = null;
  if (input.lastPurchaseOn) {
    if (!isDay(input.lastPurchaseOn)) throw new UserError('Pick a date for the last purchase, or leave it empty.', { lastPurchaseOn: 'Pick a date' });
    lastPurchaseOn = dayToDate(input.lastPurchaseOn);
  }
  return {
    phone: sameAsCurrent ? currentPhone! : result.ok ? result.e164 : currentPhone!,
    name: clean(input.name)?.slice(0, 120) ?? null,
    tags: parseTags(input.tags),
    segmentLabel: clean(input.segmentLabel)?.slice(0, 60) ?? null,
    lastPurchaseOn,
    notes: cleanMultiline(input.notes)?.slice(0, 2000) ?? null,
    inPhone: Boolean(input.inPhone),
    savedOurNumber: oneOf(input.savedOurNumber, ['YES', 'NO', 'UNKNOWN'], 'UNKNOWN') as SavedState,
  };
}

/** One number, one customer, however the number was typed. */
async function rejectTakenPhone(phone: string, exceptId?: string) {
  const taken = await db.contact.findFirst({ where: { phone, ...(exceptId ? { NOT: { id: exceptId } } : {}) }, select: { id: true } });
  if (taken) throw new UserError('Another customer already has this number.', { phone: 'Another customer already has this number' });
}

/**
 * A number on the opt-out list means no messages, whatever the record says.
 * Returns whether the number is on the list.
 */
export async function markIfSuppressed(tx: Tx, actor: Actor, contact: { id: string; phone: string }, now: Day): Promise<boolean> {
  const entry = await tx.suppression.findUnique({ where: { phone: contact.phone }, select: { optedOutOn: true } });
  if (!entry) return false;
  await tx.contact.update({ where: { id: contact.id }, data: { consentStatus: 'OPTED_OUT', consentSource: null, consentDate: null } });
  await stopMessages(tx, actor, [contact.id], dayToDate(now));
  await finishDoneCampaigns(tx);
  return true;
}

export async function createContact(actor: Actor, input: ContactInput): Promise<{ id: string; optedOut: boolean }> {
  const data = await readContactInput(input);
  await rejectTakenPhone(data.phone);
  const now = await getToday();
  return db.$transaction(async (tx) => {
    const contact = await tx.contact.create({ data });
    const optedOut = await markIfSuppressed(tx, actor, contact, now);
    await audit(tx, actor, { action: 'contact.create', entityType: 'contact', entityId: contact.id, summary: `Added ${maskPhone(contact.phone)}` });
    return { id: contact.id, optedOut };
  });
}

const FIELD_NAMES: Record<string, string> = {
  phone: 'phone number', name: 'name', tags: 'tags', segmentLabel: 'customer type', lastPurchaseOn: 'purchase date',
  notes: 'notes', inPhone: 'saved in phone', savedOurNumber: 'saved our number',
};

export async function updateContact(actor: Actor, id: string, input: ContactInput): Promise<void> {
  const current = await db.contact.findUnique({ where: { id }, select: { phone: true } });
  if (!current) throw new UserError('This customer no longer exists.');
  const data = await readContactInput(input, current.phone);
  await rejectTakenPhone(data.phone, id);
  const now = await getToday();
  await db.$transaction(async (tx) => {
    const before = await tx.contact.findUnique({ where: { id } });
    if (!before) throw new UserError('This customer no longer exists.');
    const changed = Object.keys(data).filter((key) => {
      const field = key as keyof typeof data;
      return JSON.stringify(before[field]) !== JSON.stringify(data[field]);
    });
    if (changed.length === 0) return;
    const newPhone = changed.includes('phone');
    if (newPhone) {
      // Consent belongs to a number, so moving it to another one is a consent change.
      if (!can(actor.role, 'consent.record')) {
        const message = 'Only a manager or an admin can change a phone number, because consent goes with it.';
        throw new UserError(message, { phone: message });
      }
      // The new number may be on the opt-out list, which a yes cannot override.
      const blocked = await tx.suppression.count({ where: { phone: data.phone } });
      if (blocked) await tx.contact.update({ where: { id }, data: { consentStatus: 'UNKNOWN', consentSource: null, consentDate: null } });
    }
    const after = await tx.contact.update({ where: { id }, data });
    if (newPhone) {
      const blocked = await markIfSuppressed(tx, actor, after, now);
      // Someone who asked to stop means it for their next number too.
      if (!blocked && before.consentStatus === 'OPTED_OUT') {
        await recordOptOuts(tx, actor, [{ phone: after.phone, reason: 'OTHER', note: 'Same person as an earlier opt-out, with a new number' }], { via: 'MANUAL', today: now });
      }
    }
    await audit(tx, actor, {
      action: 'contact.update', entityType: 'contact', entityId: id,
      summary: `Changed ${changed.map((field) => FIELD_NAMES[field] ?? field).join(', ')} of ${maskPhone(after.phone)}`,
      meta: { fields: changed },
    });
  });
}

// --------------------------------------------------- several customers ---

export type BulkChange =
  | { kind: 'add-tags'; tags: string }
  | { kind: 'remove-tag'; tag: string }
  | { kind: 'in-phone'; value: boolean }
  | { kind: 'saved-our-number'; value: SavedState };

const BULK_NAMES: Record<BulkChange['kind'], string> = {
  'add-tags': 'tags', 'remove-tag': 'tags', 'in-phone': 'saved in phone', 'saved-our-number': 'saved our number',
};

export async function bulkUpdate(actor: Actor, ids: readonly string[], change: BulkChange): Promise<number> {
  if (ids.length === 0) throw new UserError('Pick at least one customer first.', { ids: 'Pick at least one customer' });
  let changed = 0;
  await db.$transaction(async (tx) => {
    if (change.kind === 'in-phone' || change.kind === 'saved-our-number') {
      const where: Prisma.ContactWhereInput =
        change.kind === 'in-phone' ? { id: { in: [...ids] }, inPhone: { not: change.value } } : { id: { in: [...ids] }, savedOurNumber: { not: change.value } };
      const value = change.kind === 'in-phone' ? { inPhone: change.value } : { savedOurNumber: change.value };
      changed = (await tx.contact.updateMany({ where, data: value })).count;
    } else {
      const people = await tx.contact.findMany({ where: { id: { in: [...ids] } }, select: { id: true, tags: true } });
      for (const person of people) {
        const tags = change.kind === 'add-tags'
          ? mergeTags(person.tags, parseTags(change.tags))
          : person.tags.filter((tag) => tag.toLowerCase() !== change.tag.toLowerCase());
        if (tags.length === person.tags.length && tags.every((tag, index) => tag === person.tags[index])) continue;
        await tx.contact.update({ where: { id: person.id }, data: { tags } });
        changed += 1;
      }
    }
    if (changed > 0) {
      await audit(tx, actor, { action: 'contact.update', entityType: 'contact', summary: `Changed ${BULK_NAMES[change.kind]} of ${count(changed, 'customer')}` });
    }
  }, LONG_TRANSACTION);
  return changed;
}

/**
 * Removes customers for good. Unsent messages go with them, so no campaign waits
 * for someone who cannot receive it. Sent ones keep their status for the
 * counts, but their text held the name, so it is emptied.
 */
export async function deleteContacts(actor: Actor, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) throw new UserError('Pick at least one customer first.', { ids: 'Pick at least one customer' });
  let deleted = 0;
  await db.$transaction(async (tx) => {
    for (const part of chunk([...ids], 400)) {
      await tx.campaignTask.deleteMany({ where: { contactId: { in: part }, status: 'NOT_SENT' } });
      await tx.campaignTask.updateMany({ where: { contactId: { in: part } }, data: { messageText: '' } });
      const { count: gone } = await tx.contact.deleteMany({ where: { id: { in: part } } });
      deleted += gone;
    }
    if (deleted > 0) {
      await audit(tx, actor, { action: 'contact.delete', entityType: 'contact', summary: `Deleted ${count(deleted, 'customer')}`, meta: { count: deleted } });
      await finishDoneCampaigns(tx);
    }
  }, LONG_TRANSACTION);
  return deleted;
}
