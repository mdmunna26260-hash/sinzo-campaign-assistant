import { beforeEach, describe, expect, test } from 'vitest';
import { addDays, dayToDate } from '@/lib/dates';
import type { Actor } from '@/server/actor';
import { saveCampaign, startCampaign } from '@/server/campaigns';
import { campaignsOf, listConversations, logConversation, type ConversationInput } from '@/server/conversations';
import { closeFollowUps, createFollowUp, listFollowUps, moveFollowUp } from '@/server/follow-ups';
import { saveSegment } from '@/server/segments';
import { updateTasks } from '@/server/tasks';
import { db, failure, makeContact, makeUser, resetDatabase, TODAY } from '../support/db';

let staff: Actor & { id: string };
let admin: Actor & { id: string };
beforeEach(async () => {
  await resetDatabase();
  admin = await makeUser();
  staff = await makeUser('STAFF');
});

const talk = (input: Partial<ConversationInput>) =>
  logConversation(staff, {
    contactId: '', phone: '', name: '', campaignId: null, happenedOn: TODAY, summary: 'Asked about sizes', outcome: 'ANSWERED',
    followUpOn: '', followUpNote: '', orderRef: '', orderAmount: '', ...input,
  });

async function startedCampaign() {
  const segmentId = await saveSegment(admin, null, { name: `S${Math.random()}`, description: '', rules: {} });
  const id = await saveCampaign(admin, null, { name: 'Eid', segmentId, templateId: null, mode: 'ONE_BY_ONE', messageBodyB: null, messageBody: 'Hi {name}', productIds: [], mediaUrls: [], plannedOn: TODAY, ownerId: admin.id, followUpDays: 3, notes: '' });
  await startCampaign(admin, id);
  return { id, tasks: await db.campaignTask.findMany({ where: { campaignId: id }, orderBy: { position: 'asc' } }) };
}
const task = (id: string) => db.campaignTask.findUniqueOrThrow({ where: { id } });

describe('logging a conversation', () => {
  test('a new number becomes a customer, but writing to us is not a yes', async () => {
    const result = await talk({ phone: '01712345678', name: 'Rahim' });
    expect(result).toMatchObject({ isNewContact: true, optedOut: false });
    expect(await db.contact.findFirst()).toMatchObject({ name: 'Rahim', consentStatus: 'UNKNOWN' });
  });

  test('needs a summary, a readable number and a date that is not in the future', async () => {
    const error = await failure(talk({ phone: '123', summary: ' ', happenedOn: addDays(TODAY, 1) }));
    expect(Object.keys(error.fields!).sort()).toEqual(['happenedOn', 'phone', 'summary']);
    expect(await db.contact.count()).toBe(0);
  });

  test('a reply or an order updates the campaign it answers', async () => {
    const contact = await makeContact({ name: 'Rahim', agreed: true });
    const { id, tasks } = await startedCampaign();
    await updateTasks(admin, id, [tasks[0]!.id], { status: 'SENT' });
    expect(await campaignsOf(contact.id)).toMatchObject([{ id, status: 'SENT' }]);

    await talk({ contactId: contact.id, campaignId: id, outcome: 'INTERESTED' });
    expect((await task(tasks[0]!.id)).status).toBe('REPLIED');
    await talk({ contactId: contact.id, campaignId: id, outcome: 'ORDERED', orderRef: 'S-7', orderAmount: '1400' });
    expect(await task(tasks[0]!.id)).toMatchObject({ status: 'ORDERED', orderRef: 'S-7' });
    // A later question does not turn an order back into a reply.
    await talk({ contactId: contact.id, campaignId: id });
    expect((await task(tasks[0]!.id)).status).toBe('ORDERED');
  });

  test('a chat before the message went out does not count as a send', async () => {
    const contact = await makeContact({ agreed: true });
    const { id, tasks } = await startedCampaign();
    await talk({ contactId: contact.id, campaignId: id });
    expect(await task(tasks[0]!.id)).toMatchObject({ status: 'NOT_SENT', sentAt: null });
  });

  test('"asked to stop" goes straight on the opt-out list, also when staff log it', async () => {
    const contact = await makeContact({ agreed: true });
    const { id, tasks } = await startedCampaign();
    await updateTasks(admin, id, [tasks[0]!.id], { status: 'SENT' });
    const result = await talk({ contactId: contact.id, campaignId: id, outcome: 'OPTED_OUT', summary: 'Wrote: unsubscribe please', followUpOn: TODAY });
    expect(result.optedOut).toBe(true);
    expect(await db.suppression.findFirst()).toMatchObject({ phone: contact.phone, reason: 'KEYWORD', keyword: 'unsubscribe', via: 'CONVERSATION' });
    expect((await db.contact.findUniqueOrThrow({ where: { id: contact.id } })).consentStatus).toBe('OPTED_OUT');
    expect((await task(tasks[0]!.id)).status).toBe('OPTED_OUT');
    expect(await db.followUp.count({ where: { status: 'OPEN' } })).toBe(0);
  });

  test('search finds text, names and numbers', async () => {
    await talk({ phone: '01712345678', name: 'Rahim', summary: 'Wants size 34' });
    await talk({ phone: '01812345678', name: 'Karim', summary: 'Asked about delivery' });
    const found = async (q: string) => (await listConversations({ q }, 1)).conversations.map((item) => item.contact.name);
    expect(await found('size 34')).toEqual(['Rahim']);
    expect(await found('karim')).toEqual(['Karim']);
    expect(await found('01812-345')).toEqual(['Karim']);
  });
});

describe('follow-ups', () => {
  test('sort into overdue, today and later', async () => {
    const contact = await makeContact();
    for (const days of [-2, 0, 3]) await db.followUp.create({ data: { contactId: contact.id, dueOn: dayToDate(addDays(TODAY, days)) } });
    const list = await listFollowUps();
    expect([list.overdue.length, list.dueToday.length, list.later.length, list.totals]).toEqual([1, 1, 1, { overdue: 1, today: 1, later: 1 }]);
    expect(await closeFollowUps([list.overdue[0]!.id])).toBe(1);
    await moveFollowUp(list.dueToday[0]!.id, 2);
    expect((await listFollowUps()).totals).toEqual({ overdue: 0, today: 0, later: 2 });
  });

  test('cannot be set in the past', async () => {
    const contact = await makeContact();
    expect((await failure(createFollowUp(staff, { contactId: contact.id, dueOn: addDays(TODAY, -1), note: '' }))).fields).toHaveProperty('dueOn');
    await createFollowUp(staff, { contactId: contact.id, dueOn: TODAY, note: 'Call back' });
    expect(await db.followUp.findFirst()).toMatchObject({ assignedToId: staff.id, note: 'Call back', isAutomatic: false });
  });

  test('a campaign past its day with unsent messages shows up as late', async () => {
    await makeContact({ agreed: true });
    const { id } = await startedCampaign();
    expect((await listFollowUps()).lateCampaigns).toEqual([]);
    await db.campaign.update({ where: { id }, data: { plannedOn: dayToDate(addDays(TODAY, -1)) } });
    expect((await listFollowUps()).lateCampaigns).toMatchObject([{ id, unsent: 1 }]);
  });
});
