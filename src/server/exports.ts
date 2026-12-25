import type { Contact, OptOutReason } from '@/generated/prisma/client';
import { intoLists } from '@/lib/broadcast';
import { CATALOG_COLUMNS, catalogRows, type CatalogProduct } from '@/lib/catalog';
import { toCsv, type Cell } from '@/lib/csv';
import { dateToDay, formatMoment, today } from '@/lib/dates';
import { fold } from '@/lib/text';
import { contactLabel, toVCards } from '@/lib/vcard';
import type { Actor } from './actor';
import { audit } from './audit';
import { OPT_OUT_REASONS } from './consent';
import { contactWhere, type ContactFilter } from './contacts';
import { db } from './db';
import { UserError } from './errors';
import { toExcel, type SheetContent } from './files/spreadsheet';
import { listEligible, readRules, type SegmentPerson } from './segments';
import { getSettings } from './settings';
import { STATUS_NAMES } from './tasks';

export type Download = { name: string; type: string; body: string | Buffer };

const CSV = 'text/csv; charset=utf-8';
const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const fileName = (base: string, day: string, extension: string) => `${fold(base).replace(/ /g, '-').slice(0, 60) || 'list'}-${day}.${extension}`;
const CONSENT_WORDS = { OPTED_IN: 'Agreed', OPTED_OUT: 'Opted out', UNKNOWN: '' } as const;
const SAVED_WORDS = { YES: 'Yes', NO: 'No', UNKNOWN: 'Not known' } as const;

/** Column names match what the importer looks for, so the file can come back in. */
const CONTACT_COLUMNS: [string, (contact: Contact) => Cell][] = [
  ['Name', (contact) => contact.name],
  ['Phone', (contact) => contact.phone],
  ['Tags', (contact) => contact.tags.join(', ')],
  ['Customer type', (contact) => contact.segmentLabel],
  ['Consent status', (contact) => CONSENT_WORDS[contact.consentStatus]],
  ['Consent source', (contact) => contact.consentSource],
  ['Consent date', (contact) => contact.consentDate && dateToDay(contact.consentDate)],
  ['Last purchase', (contact) => contact.lastPurchaseOn && dateToDay(contact.lastPurchaseOn)],
  ['Saved in phone', (contact) => (contact.inPhone ? 'Yes' : 'No')],
  ['Saved our number', (contact) => SAVED_WORDS[contact.savedOurNumber]],
  ['Notes', (contact) => contact.notes],
];

export async function exportContacts(actor: Actor, filter: ContactFilter): Promise<Download> {
  const { timezone } = await getSettings();
  const contacts = await db.contact.findMany({ where: contactWhere(filter), orderBy: [{ name: 'asc' }, { id: 'asc' }] });
  if (contacts.length === 0) throw new UserError('No customers match, so there is nothing to export.');
  await audit(db, actor, { action: 'contacts.export', summary: `Exported ${contacts.length} customers`, meta: { count: contacts.length } });
  return {
    name: fileName('sinzo customers', today(timezone), 'csv'),
    type: CSV,
    body: toCsv([CONTACT_COLUMNS.map(([title]) => title), ...contacts.map((contact) => CONTACT_COLUMNS.map(([, read]) => read(contact)))]),
  };
}

export async function exportOptOuts(actor: Actor): Promise<Download> {
  const { timezone } = await getSettings();
  const entries = await db.suppression.findMany({ orderBy: { createdAt: 'desc' } });
  if (entries.length === 0) throw new UserError('Your opt-out list is empty.');
  await audit(db, actor, { action: 'optouts.export', summary: `Exported the opt-out list (${entries.length})`, meta: { count: entries.length } });
  const why = (reason: OptOutReason, keyword: string | null) => (keyword ? `Wrote "${keyword}"` : OPT_OUT_REASONS[reason]);
  return {
    name: fileName('sinzo opt outs', today(timezone), 'csv'),
    type: CSV,
    body: toCsv([['Phone', 'Date', 'Reason', 'Notes'], ...entries.map((entry) => [entry.phone, dateToDay(entry.optedOutOn), why(entry.reason, entry.keyword), entry.note])]),
  };
}

// ------------------------------------------------------- for the phone ---

export const SEGMENT_FORMATS = ['vcard', 'google', 'numbers', 'worksheet'] as const;
export type SegmentFormat = (typeof SEGMENT_FORMATS)[number];

/** Google Contacts' own column names, so its import recognises them without mapping. */
const googleCsv = (people: readonly SegmentPerson[], label: string) =>
  toCsv([
    ['First Name', 'Phone 1 - Label', 'Phone 1 - Value', 'Labels'],
    ...people.map((person) => [contactLabel(person), 'Mobile', person.phone, label]),
  ]);

export type ListForPhone = { name: string; people: readonly Pick<SegmentPerson, 'name' | 'phone' | 'inPhone' | 'savedOurNumber'>[] };

/** One sheet per broadcast list. People who cannot be picked on the phone are marked. */
export function broadcastSheets(lists: readonly ListForPhone[], message: string | null): SheetContent[] {
  const unsaved = lists.reduce((sum, list) => sum + list.people.filter((person) => !person.inPhone).length, 0);
  const steps: Cell[][] = [
    ['Step', 'What to do', 'Done'],
    [1, 'Take the main phone. Broadcast lists do not work on linked devices, Windows, Mac or WhatsApp Web.', null],
    [2, unsaved > 0 ? `Save the ${unsaved} people marked NOT SAVED to the phone's contacts first. WhatsApp cannot add them to a list otherwise.` : 'Everyone here is marked as saved in the phone.', null],
    [3, 'In WhatsApp Business, make a new broadcast list and pick the people on one sheet. Save it under the name of that sheet.', null],
    [4, 'Send the message to the list, then repeat for the next sheet.', null],
    [5, 'Come back to the app and mark each list as sent.', null],
    ['Note', "Only customers who saved Sinzo's number in their own phone receive a broadcast. The last column shows what you know about that.", null],
  ];
  if (message) steps.push(['Text', message, null]);
  return [
    { name: 'Start here', rows: steps, widths: [8, 110, 8] },
    ...lists.map((list, index) => ({
      name: lists.length > 1 ? `${index + 1} ${list.name}` : list.name,
      widths: [6, 30, 20, 24, 24, 10],
      rows: [
        ['No.', 'Name', 'Phone', "In your phone's contacts?", 'Saved your number?', 'Added'],
        ...list.people.map((person, position) => [
          position + 1, contactLabel(person), person.phone, person.inPhone ? 'Yes' : 'NOT SAVED', SAVED_WORDS[person.savedOurNumber], null,
        ]),
      ],
    })),
  ];
}

export async function exportSegment(actor: Actor, segmentId: string, format: SegmentFormat, onlyUnsaved = false): Promise<Download> {
  const segment = await db.segment.findUnique({ where: { id: segmentId } });
  if (!segment) throw new UserError('This segment no longer exists.');
  const settings = await getSettings();
  const now = today(settings.timezone);
  // listEligible is the consent check: nobody without a yes leaves this function.
  const everyone = await listEligible(readRules(segment), now);
  const people = onlyUnsaved ? everyone.filter((person) => !person.inPhone) : everyone;
  if (people.length === 0) {
    throw new UserError(everyone.length > 0 ? 'Everyone in this segment is already saved in your phone.' : 'Nobody in this segment can be messaged, so there is nothing to export.');
  }
  await audit(db, actor, {
    action: 'segment.export', entityType: 'segment', entityId: segment.id,
    summary: `Exported ${people.length} people from ${segment.name}`, meta: { format, count: people.length },
  });
  const label = `Sinzo ${segment.name}`;
  switch (format) {
    case 'vcard':
      return { name: fileName(segment.name, now, 'vcf'), type: 'text/vcard; charset=utf-8', body: toVCards(people, label) };
    case 'google':
      return { name: fileName(`${segment.name} google contacts`, now, 'csv'), type: CSV, body: googleCsv(people, label) };
    case 'numbers':
      return { name: fileName(`${segment.name} numbers`, now, 'txt'), type: 'text/plain; charset=utf-8', body: `${people.map((person) => person.phone).join('\n')}\n` };
    case 'worksheet':
      return {
        name: fileName(`${segment.name} broadcast lists`, now, 'xlsx'), type: EXCEL,
        body: await toExcel(broadcastSheets(intoLists(people, settings.broadcastListSize, segment.name), null)),
      };
  }
}

/** The worksheet for a broadcast campaign, with the lists exactly as the app tracks them. */
export async function exportCampaignLists(actor: Actor, campaignId: string): Promise<Download> {
  const campaign = await db.campaign.findUnique({
    where: { id: campaignId },
    include: {
      lists: {
        orderBy: { number: 'asc' },
        include: { tasks: { where: { status: 'NOT_SENT', contact: { consentStatus: 'OPTED_IN' } }, orderBy: { position: 'asc' }, include: { contact: true } } },
      },
    },
  });
  const lists = (campaign?.lists ?? []).map((list) => ({ name: list.name, people: list.tasks.map((task) => task.contact!) })).filter((list) => list.people.length > 0);
  if (!campaign || lists.length === 0) throw new UserError('There is nobody left to send to in this campaign.');
  const message = await db.campaignTask.findFirst({ where: { campaignId, status: 'NOT_SENT' }, select: { messageText: true } });
  const { timezone } = await getSettings();
  const total = lists.reduce((sum, list) => sum + list.people.length, 0);
  await audit(db, actor, {
    action: 'campaign.export', entityType: 'campaign', entityId: campaign.id,
    summary: `Exported the broadcast lists of ${campaign.name}`, meta: { format: 'worksheet', count: total },
  });
  return { name: fileName(`${campaign.name} broadcast lists`, today(timezone), 'xlsx'), type: EXCEL, body: await toExcel(broadcastSheets(lists, message?.messageText ?? null)) };
}

// ------------------------------------------------------------- reports ---

export async function exportCampaignReport(actor: Actor, campaignId: string): Promise<Download> {
  const campaign = await db.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw new UserError('This campaign no longer exists.');
  const { timezone } = await getSettings();
  const tasks = await db.campaignTask.findMany({
    where: { campaignId }, orderBy: { position: 'asc' },
    include: { contact: true, list: { select: { name: true } }, followUps: { where: { status: 'OPEN' }, orderBy: { dueOn: 'asc' }, take: 1 } },
  });
  if (tasks.length === 0) throw new UserError('This campaign has no send list yet.');
  await audit(db, actor, {
    action: 'campaign.export', entityType: 'campaign', entityId: campaign.id,
    summary: `Exported the report of ${campaign.name}`, meta: { format: 'report', count: tasks.length },
  });
  return {
    name: fileName(`${campaign.name} report`, today(timezone), 'csv'),
    type: CSV,
    body: toCsv([
      ['Name', 'Phone', 'Status (recorded by hand)', 'Recorded as sent', 'Last change', 'Order number', 'Order amount', 'Problem', 'Follow-up due', 'Broadcast list'],
      ...tasks.map((task) => [
        task.contact ? contactLabel(task.contact) : '(deleted customer)', task.contact?.phone, STATUS_NAMES[task.status],
        formatMoment(task.sentAt, timezone), formatMoment(task.statusAt, timezone), task.orderRef, task.orderAmount?.toFixed(2),
        task.failureNote, task.followUps[0] && dateToDay(task.followUps[0].dueOn), task.list?.name,
      ]),
    ]),
  };
}

export async function catalogProducts(): Promise<CatalogProduct[]> {
  const products = await db.product.findMany({ where: { isActive: true, source: { not: 'MOCK' } }, orderBy: { name: 'asc' } });
  return products.map((product) => ({ ...product, price: product.price?.toFixed(2) ?? null, compareAtPrice: product.compareAtPrice?.toFixed(2) ?? null }));
}

export async function exportCatalog(actor: Actor): Promise<Download> {
  const products = await catalogProducts();
  if (products.length === 0) throw new UserError('Add your products first. Sample products are left out of this sheet.');
  const settings = await getSettings();
  await audit(db, actor, { action: 'products.export', summary: `Exported the catalog sheet (${products.length} products)` });
  return {
    name: fileName('sinzo whatsapp catalog', today(settings.timezone), 'csv'), type: CSV,
    body: toCsv([[...CATALOG_COLUMNS], ...catalogRows(products, settings.catalogCountryOfOrigin)]),
  };
}
