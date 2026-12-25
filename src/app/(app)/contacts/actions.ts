'use server';

import type { ActionResult } from '@/lib/action-result';
import { count } from '@/lib/text';
import { liftOptOut, optOut, recordConsent, withdrawConsent } from '@/server/consent';
import { bulkUpdate, createContact, deleteContacts, selectContacts, updateContact, type BulkChange, type ContactInput, type ContactSelection } from '@/server/contacts';
import { deleteConversation, logConversation } from '@/server/conversations';
import { db } from '@/server/db';
import { UserError } from '@/server/errors';
import { closeFollowUps, createFollowUp, moveFollowUp, reopenFollowUp } from '@/server/follow-ups';
import { parsePrice } from '@/lib/money';
import { flag, oneOf, text } from '@/server/form';
import { normalizePhone } from '@/lib/phone';
import { getSettings } from '@/server/settings';
import { perform } from '@/server/guard';

const OUTCOMES = ['ANSWERED', 'INTERESTED', 'ORDERED', 'COMPLAINT', 'OPTED_OUT', 'NO_ACTION'] as const;

const readInput = (data: FormData): ContactInput => ({
  name: text(data, 'name'), phone: text(data, 'phone'), tags: text(data, 'tags'), segmentLabel: text(data, 'segmentLabel'),
  lastPurchaseOn: text(data, 'lastPurchaseOn'), notes: text(data, 'notes'), inPhone: flag(data, 'inPhone'),
  savedOurNumber: oneOf(text(data, 'savedOurNumber'), ['YES', 'NO', 'UNKNOWN'], 'UNKNOWN'),
});

export async function addContact(data: FormData): Promise<ActionResult> {
  return perform('contacts.edit', async (user) => {
    const { id, optedOut } = await createContact(user, readInput(data));
    return { href: `/contacts/${id}`, message: optedOut ? 'Added. This number is on your opt-out list, so it stays opted out.' : 'Customer added' };
  });
}

export async function saveContact(id: string, data: FormData): Promise<ActionResult> {
  return perform('contacts.edit', async (user) => {
    await updateContact(user, String(id), readInput(data));
    return { message: 'Saved' };
  });
}

const CHANGES = {
  'add-tags': (value: string): BulkChange => ({ kind: 'add-tags', tags: value }),
  'remove-tag': (value: string): BulkChange => ({ kind: 'remove-tag', tag: value }),
  'in-phone': (value: string): BulkChange => ({ kind: 'in-phone', value: value === 'yes' }),
  'saved-our-number': (value: string): BulkChange => ({ kind: 'saved-our-number', value: oneOf(value, ['YES', 'NO', 'UNKNOWN'], 'UNKNOWN') }),
};

export async function changeContacts(selection: ContactSelection, kind: keyof typeof CHANGES, value: string): Promise<ActionResult> {
  return perform('contacts.edit', async (user) => {
    if (!Object.hasOwn(CHANGES, kind) || typeof value !== 'string') throw new UserError('Pick what to change.');
    const people = await selectContacts(selection);
    const changed = await bulkUpdate(user, people.map((person) => person.id), CHANGES[kind](value));
    return { message: `${count(changed, 'customer')} changed` };
  });
}

export async function recordYes(selection: ContactSelection, data: FormData): Promise<ActionResult> {
  return perform('consent.record', async (user) => {
    const people = await selectContacts(selection);
    const saved = await recordConsent(
      user, people.map((person) => person.id), { source: text(data, 'source'), date: text(data, 'date'), evidence: text(data, 'evidence') }, people.length > 1 ? 'BULK' : 'MANUAL',
    );
    return { message: saved === 1 ? 'Consent recorded' : `Consent recorded for ${count(saved, 'customer')}` };
  });
}

export async function removeYes(id: string, data: FormData): Promise<ActionResult> {
  return perform('consent.record', async (user) => {
    await withdrawConsent(user, String(id), text(data, 'reason'));
    return { message: 'Consent removed. Unsent messages to them were stopped.' };
  });
}

export async function stopMessaging(selection: ContactSelection, data: FormData): Promise<ActionResult> {
  return perform('optouts.add', async (user) => {
    const people = await selectContacts(selection);
    const reason = oneOf(text(data, 'reason'), ['KEYWORD', 'ASKED', 'BLOCKED', 'OTHER'], 'ASKED');
    const result = await optOut(
      user, people.map(({ phone }) => ({ phone, reason, note: text(data, 'note'), date: text(data, 'date') || undefined })), { via: people.length > 1 ? 'BULK' : 'MANUAL' },
    );
    return { message: result.added === 1 ? 'Added to the opt-out list' : `${count(result.added, 'customer')} added to the opt-out list`, phoneStep: result.listsOnPhone };
  });
}

export async function addOptOut(data: FormData): Promise<ActionResult> {
  return perform('optouts.add', async (user) => {
    const result = normalizePhone(text(data, 'phone'), await getSettings());
    if (!result.ok) throw new UserError(result.message, { phone: result.message });
    const outcome = await optOut(
      user,
      [{
        phone: result.e164, reason: oneOf(text(data, 'reason'), ['KEYWORD', 'ASKED', 'BLOCKED', 'OTHER'], 'ASKED'),
        keyword: text(data, 'keyword') || undefined, note: text(data, 'note'), date: text(data, 'date') || undefined,
      }],
      { via: 'MANUAL' },
    );
    return { message: outcome.added ? 'Added to the opt-out list' : 'That number is already on the list', phoneStep: outcome.listsOnPhone };
  });
}

export async function takeOffList(suppressionId: string, data: FormData): Promise<ActionResult> {
  return perform('optouts.lift', async (user) => {
    await liftOptOut(user, String(suppressionId), { reason: text(data, 'reason'), mistake: text(data, 'kind') === 'mistake' });
    return { message: 'Taken off the opt-out list' };
  });
}

export async function removeContacts(selection: ContactSelection, href?: string): Promise<ActionResult> {
  return perform('contacts.delete', async (user) => {
    const people = await selectContacts(selection);
    const deleted = await deleteContacts(user, people.map((person) => person.id));
    return { message: `${count(deleted, 'customer')} deleted`, href: href === '/contacts' ? href : undefined };
  });
}

// ---------------------------------------------------------- follow-ups ---

export async function addFollowUp(contactId: string, data: FormData): Promise<ActionResult> {
  return perform('followups.update', async (user) => {
    await createFollowUp(user, { contactId: String(contactId), dueOn: text(data, 'dueOn'), note: text(data, 'note') });
    return { message: 'Follow-up added' };
  });
}

export async function finishFollowUps(ids: string[]): Promise<ActionResult> {
  return perform('followups.update', async () => {
    const closed = await closeFollowUps(Array.isArray(ids) ? ids.map(String) : []);
    return { message: closed === 1 ? 'Done' : `${count(closed, 'follow-up')} done` };
  });
}

export async function postponeFollowUp(id: string, days: number): Promise<ActionResult> {
  return perform('followups.update', async () => {
    await moveFollowUp(String(id), Number(days) || 1);
    return { message: days === 1 ? 'Moved to tomorrow' : `Moved by ${count(days, 'day')}` };
  });
}

export async function undoFollowUp(id: string): Promise<ActionResult> {
  return perform('followups.update', async () => {
    await reopenFollowUp(String(id));
    return { message: 'Open again' };
  });
}

// ------------------------------------------------------------- logbook ---

export async function logAboutContact(contactId: string, data: FormData): Promise<ActionResult> {
  return perform('conversations.log', async (user) => {
    const person = await db.contact.findUnique({ where: { id: String(contactId) }, select: { id: true, phone: true, name: true } });
    if (!person) throw new UserError('This customer no longer exists.');
    const amount = text(data, 'orderAmount');
    const orderAmount = amount ? parsePrice(amount) : null;
    if (amount && !orderAmount) throw new UserError('Enter the amount as a number, such as 1400.', { orderAmount: 'Enter a number, such as 1400' });
    const result = await logConversation(user, {
      contactId: person.id, phone: person.phone, name: person.name ?? '',
      campaignId: text(data, 'campaignId') || null,
      happenedOn: text(data, 'happenedOn'),
      summary: text(data, 'summary'),
      outcome: oneOf(text(data, 'outcome'), OUTCOMES, 'ANSWERED'),
      followUpOn: text(data, 'followUpOn'),
      followUpNote: text(data, 'followUpNote'),
      orderRef: text(data, 'orderRef'),
      orderAmount: orderAmount ?? '',
    });
    return { message: result.optedOut ? 'Logged. They are on the opt-out list now.' : 'Conversation logged', phoneStep: result.listsOnPhone };
  });
}

/** Logging from the logbook: by number, creating the customer if needed. */
export async function logByNumber(data: FormData): Promise<ActionResult> {
  return perform('conversations.log', async (user) => {
    const amount = text(data, 'orderAmount');
    const orderAmount = amount ? parsePrice(amount) : null;
    if (amount && !orderAmount) throw new UserError('Enter the amount as a number, such as 1400.', { orderAmount: 'Enter a number, such as 1400' });
    const result = await logConversation(user, {
      contactId: '', phone: text(data, 'phone'), name: text(data, 'name'),
      campaignId: text(data, 'campaignId') || null,
      happenedOn: text(data, 'happenedOn'), summary: text(data, 'summary'),
      outcome: oneOf(text(data, 'outcome'), OUTCOMES, 'ANSWERED'),
      followUpOn: text(data, 'followUpOn'), followUpNote: text(data, 'followUpNote'),
      orderRef: text(data, 'orderRef'), orderAmount: orderAmount ?? '',
    });
    return { message: result.optedOut ? 'Logged. They are on the opt-out list now.' : 'Conversation logged', phoneStep: result.listsOnPhone };
  });
}

export async function removeConversation(id: string): Promise<ActionResult> {
  return perform('conversations.delete', async (user) => {
    await deleteConversation(user, String(id));
    return { message: 'Conversation deleted' };
  });
}
