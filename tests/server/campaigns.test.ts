import { beforeEach, describe, expect, test } from 'vitest';
import type { Contact } from '@/generated/prisma/client';
import { addDays, dateToDay, dayToDate } from '@/lib/dates';
import type { Actor } from '@/server/actor';
import { campaignProgress, deleteDraft, duplicateCampaign, findOutdatedProducts, moveCampaign, rewriteUnsent, saveCampaign, startCampaign, type CampaignInput } from '@/server/campaigns';
import { liftOptOut, optOut, withdrawConsent } from '@/server/consent';
import { deleteContacts } from '@/server/contacts';
import { saveSegment } from '@/server/segments';
import { claimTask, markListSent, nextTasks, postponeTask, undoListSent, updateTasks, updateTasksByPhone } from '@/server/tasks';
import { db, failure, makeContact, makeProduct, makeUser, resetDatabase, TODAY } from '../support/db';

let admin: Actor & { id: string };
let segmentId: string;
beforeEach(async () => {
  await resetDatabase();
  admin = await makeUser();
  segmentId = await saveSegment(admin, null, { name: 'Everyone', description: '', rules: {} });
});

const draft = (input: Partial<CampaignInput> = {}) =>
  saveCampaign(admin, null, {
    name: 'Eid offer', segmentId, templateId: null, mode: 'ONE_BY_ONE', messageBody: 'Hi {name}, reply STOP to stop.', productIds: [], mediaUrls: [],
    plannedOn: TODAY, ownerId: admin.id, followUpDays: 3, notes: '', ...input,
  });
const start = async (input: Partial<CampaignInput> = {}) => {
  const id = await draft(input);
  await startCampaign(admin, id);
  return id;
};
const tasksOf = (campaignId: string) => db.campaignTask.findMany({ where: { campaignId }, orderBy: { position: 'asc' }, include: { contact: true } });
const statusOf = async (id: string) => (await db.campaign.findUniqueOrThrow({ where: { id } })).status;
const people = async (...names: string[]) => {
  const made: Contact[] = [];
  for (const name of names) made.push(await makeContact({ name, agreed: true }));
  return made;
};

describe('making the send list', () => {
  test('one finished message per person who may be messaged, and nobody else', async () => {
    const product = await makeProduct();
    await people('Rahim', 'Karim');
    await makeContact({ name: 'Never asked' });
    const gone = await makeContact({ name: 'Opted out', agreed: true });
    await optOut(admin, [{ phone: gone.phone, reason: 'ASKED' }], { via: 'MANUAL' });

    const id = await draft({ messageBody: 'Hi {name}! {product_name} is {price}: {product_link}', productIds: [product.id], mediaUrls: [] });
    expect(await startCampaign(admin, id)).toBe(2);
    expect((await tasksOf(id)).map((task) => [task.contact!.name, task.messageText, task.status])).toEqual([
      ['Karim', 'Hi Karim! Fade Black is ৳1,400: https://sinzooffcial.com/products/fade-black', 'NOT_SENT'],
      ['Rahim', 'Hi Rahim! Fade Black is ৳1,400: https://sinzooffcial.com/products/fade-black', 'NOT_SENT'],
    ]);
    expect(await statusOf(id)).toBe('ACTIVE');
  });

  test('someone without a name gets the fallback word', async () => {
    await makeContact({ agreed: true });
    expect((await tasksOf(await start()))[0]!.messageText).toBe('Hi there, reply STOP to stop.');
  });

  test('cannot be made twice, even by two people at once', async () => {
    await people('Rahim');
    const id = await draft();
    const results = await Promise.allSettled([startCampaign(admin, id), startCampaign(admin, id)]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await tasksOf(id)).toHaveLength(1);
  });

  test('is refused when nobody can be messaged or a variable cannot be filled', async () => {
    const id = await draft();
    expect((await failure(startCampaign(admin, id))).message).toMatch(/Nobody in this segment/);
    await people('Rahim');
    const broken = await draft({ messageBody: 'Only {price}!' });
    expect((await failure(startCampaign(admin, broken))).message).toMatch(/Pick a product/);
    expect(await statusOf(broken)).toBe('DRAFT');
    expect(await db.campaignTask.count()).toBe(0);
  });

  test('an opt-out while the list is being made never ends up on it as unsent', async () => {
    const [rahim] = await people('Rahim', 'Karim', 'Selim');
    const id = await draft();
    await Promise.all([startCampaign(admin, id), optOut(admin, [{ phone: rahim!.phone, reason: 'ASKED' }], { via: 'MANUAL' })]);
    const waiting = (await tasksOf(id)).filter((task) => task.status === 'NOT_SENT').map((task) => task.contact!.name);
    expect(waiting).toEqual(['Karim', 'Selim']);
  });

  test('a started campaign can no longer be edited', async () => {
    await people('Rahim');
    const id = await start();
    const input = { name: 'New', segmentId, templateId: null, mode: 'ONE_BY_ONE', messageBody: 'Hi', messageBodyB: null, productIds: [], mediaUrls: [], plannedOn: TODAY, ownerId: admin.id, followUpDays: null, notes: '' } as const;
    expect((await failure(saveCampaign(admin, id, { ...input, productIds: [], mediaUrls: [] }))).message).toMatch(/Duplicate it/);
    expect((await failure(deleteDraft(admin, id))).message).toMatch(/Cancel/);
  });
});

describe('broadcast campaigns', () => {
  test('are split into lists, with the same text for everyone', async () => {
    await db.appSettings.update({ where: { id: 1 }, data: { broadcastListSize: 2 } });
    await people('A', 'B', 'C', 'D', 'E');
    const id = await start({ mode: 'BROADCAST', messageBody: 'New arrivals. Reply STOP to stop.' });
    const lists = await db.broadcastList.findMany({ where: { campaignId: id }, orderBy: { number: 'asc' }, include: { _count: { select: { tasks: true } } } });
    expect(lists.map((list) => [list.name, list._count.tasks])).toEqual([['Eid offer 1', 2], ['Eid offer 2', 2], ['Eid offer 3', 1]]);
    expect(new Set((await tasksOf(id)).map((task) => task.messageText)).size).toBe(1);
  });

  test('{name} is refused, because a broadcast cannot fill it in', async () => {
    await people('A');
    expect((await failure(startCampaign(admin, await draft({ mode: 'BROADCAST' })))).message).toMatch(/same text/);
  });

  test('marking a list as sent covers everyone on it who can still be messaged', async () => {
    const [a] = await people('A', 'B', 'C');
    const id = await start({ mode: 'BROADCAST', messageBody: 'New arrivals. Reply STOP to stop.' });
    await optOut(admin, [{ phone: a!.phone, reason: 'ASKED' }], { via: 'MANUAL' });
    const list = await db.broadcastList.findFirstOrThrow();
    expect(await markListSent(admin, list.id)).toMatchObject({ changed: 2, campaignFinished: true });
    expect((await tasksOf(id)).map((task) => task.status)).toEqual(['OPTED_OUT', 'SENT', 'SENT']);
    expect(await db.followUp.count()).toBe(0);
    await expect(markListSent(admin, list.id)).rejects.toThrow(/already/);

    await undoListSent(admin, list.id);
    expect(await statusOf(id)).toBe('ACTIVE');
    expect((await tasksOf(id)).map((task) => [task.status, task.sentAt])).toEqual([['OPTED_OUT', null], ['NOT_SENT', null], ['NOT_SENT', null]]);
  });

  test('an opt-out names the lists on the phone that still hold this person', async () => {
    const [a] = await people('A', 'B');
    await start({ mode: 'BROADCAST', messageBody: 'New arrivals. Reply STOP to stop.' });
    await markListSent(admin, (await db.broadcastList.findFirstOrThrow()).id);
    expect(await optOut(admin, [{ phone: a!.phone, reason: 'ASKED' }], { via: 'MANUAL' })).toMatchObject({ listsOnPhone: ['Eid offer'] });
  });
});

describe('statuses', () => {
  test('sent, replied and undone, with the reminder following along', async () => {
    await people('Rahim', 'Karim');
    const id = await start();
    const [karim] = await tasksOf(id);
    await updateTasks(admin, id, [karim!.id], { status: 'SENT' });
    let task = await db.campaignTask.findUniqueOrThrow({ where: { id: karim!.id }, include: { followUps: true } });
    expect(task.sentAt).toBeInstanceOf(Date);
    expect(task.followUps).toMatchObject([{ status: 'OPEN', isAutomatic: true, assignedToId: admin.id }]);
    expect(dateToDay(task.followUps[0]!.dueOn)).toBe(addDays(TODAY, 3));

    await updateTasks(admin, id, [karim!.id], { status: 'REPLIED' });
    task = await db.campaignTask.findUniqueOrThrow({ where: { id: karim!.id }, include: { followUps: true } });
    expect(task.followUps.map((item) => item.status)).toEqual(['DONE']);

    await updateTasks(admin, id, [karim!.id], { status: 'NOT_SENT' });
    task = await db.campaignTask.findUniqueOrThrow({ where: { id: karim!.id }, include: { followUps: true } });
    expect(task).toMatchObject({ status: 'NOT_SENT', sentAt: null });
  });

  test('marking someone as sent twice makes one reminder', async () => {
    await people('Rahim', 'Karim');
    const id = await start();
    const [task] = await tasksOf(id);
    await updateTasks(admin, id, [task!.id], { status: 'SENT' });
    await updateTasks(admin, id, [task!.id], { status: 'DELIVERED' });
    expect(await db.followUp.count()).toBe(1);
  });

  test('a failed message does not count as sent', async () => {
    await people('Rahim', 'Karim');
    const id = await start();
    const [first] = await tasksOf(id);
    await updateTasks(admin, id, [first!.id], { status: 'SENT' });
    await updateTasks(admin, id, [first!.id], { status: 'FAILED', failureNote: 'Not on WhatsApp' });
    expect((await campaignProgress([id])).get(id)).toMatchObject({ total: 2, failed: 1, notSent: 1, everSent: 0 });
    expect(await db.followUp.count({ where: { status: 'OPEN' } })).toBe(0);
  });

  test('an order keeps its number and amount, and updates the last purchase', async () => {
    const [rahim] = await people('Rahim');
    const id = await start();
    const [task] = await tasksOf(id);
    await updateTasks(admin, id, [task!.id], { status: 'ORDERED', orderRef: 'S-1042', orderAmount: '৳1,400' });
    const after = await db.campaignTask.findUniqueOrThrow({ where: { id: task!.id } });
    expect([after.status, after.orderRef, after.orderAmount?.toFixed(2)]).toEqual(['ORDERED', 'S-1042', '1400.00']);
    expect(dateToDay((await db.contact.findUniqueOrThrow({ where: { id: rahim!.id } })).lastPurchaseOn!)).toBe(TODAY);
    expect((await failure(updateTasks(admin, id, [task!.id], { status: 'ORDERED', orderAmount: 'lots' }))).fields).toHaveProperty('orderAmount');
  });

  test('a pasted list updates everyone on it and reports the rest', async () => {
    const [rahim, karim] = await people('Rahim', 'Karim', 'Selim');
    const id = await start();
    const result = await updateTasksByPhone(admin, id, `${rahim!.phone}\n0${karim!.phone.slice(4)}\n01999999999\nnot a number`, { status: 'SENT' });
    expect(result).toMatchObject({ changed: 2, notInCampaign: ['+8801999999999'], unreadable: ['not a number'] });
    expect((await campaignProgress([id])).get(id)).toMatchObject({ sent: 2, notSent: 1 });
  });

  test('tasks of another campaign cannot be changed through this one', async () => {
    await people('Rahim');
    const [one, two] = [await start(), await start({ name: 'Second' })];
    const [other] = await tasksOf(two);
    await expect(updateTasks(admin, one, [other!.id], { status: 'SENT' })).rejects.toThrow(/not on this send list/);
  });

  test('who changed what is in the activity log', async () => {
    await people('Rahim');
    const id = await start();
    const [task] = await tasksOf(id);
    await updateTasks(admin, id, [task!.id], { status: 'SENT' });
    expect(await db.auditLog.findFirst({ where: { action: 'task.status' } })).toMatchObject({
      userId: admin.id, entityId: id, meta: { status: 'SENT', tasks: [{ id: task!.id, from: 'NOT_SENT' }] },
    });
  });
});

describe('opting out during a campaign', () => {
  test('stops unsent messages everywhere and locks the task', async () => {
    const [rahim] = await people('Rahim', 'Karim');
    const [one, two] = [await start(), await start({ name: 'Second' })];
    const task = (await tasksOf(one)).find((item) => item.contactId === rahim!.id)!;
    await updateTasks(admin, one, [task.id], { status: 'OPTED_OUT' });

    expect(await db.suppression.count({ where: { phone: rahim!.phone } })).toBe(1);
    expect((await tasksOf(two)).map((item) => [item.contact!.name, item.status])).toEqual([['Karim', 'NOT_SENT'], ['Rahim', 'OPTED_OUT']]);
    expect((await failure(updateTasks(admin, one, [task.id], { status: 'SENT' }))).message).toMatch(/opted out/);
    expect(await nextTasks(admin, two)).toHaveLength(1);
  });

  test('keeps what was sent before on record, and finishes a campaign with nobody left', async () => {
    const [rahim, karim] = await people('Rahim', 'Karim');
    const id = await start();
    const [forKarim, forRahim] = await tasksOf(id);
    await updateTasks(admin, id, [forRahim!.id], { status: 'SENT' });
    await optOut(admin, [{ phone: rahim!.phone, reason: 'ASKED' }, { phone: karim!.phone, reason: 'ASKED' }], { via: 'MANUAL' });
    const after = await tasksOf(id);
    expect(after.map((task) => task.status)).toEqual(['OPTED_OUT', 'SENT']);
    expect(after[0]!.id).toBe(forKarim!.id);
    expect(await statusOf(id)).toBe('COMPLETED');
  });

  test('taking back a wrong opt-out puts unsent messages back', async () => {
    const [rahim] = await people('Rahim', 'Karim');
    const id = await start();
    // The yes needs a history entry, as every recorded yes has.
    await db.consentEvent.create({ data: { contactId: rahim!.id, status: 'OPTED_IN', source: 'Website form', occurredOn: dayToDate('2026-06-01'), via: 'MANUAL' } });
    await optOut(admin, [{ phone: rahim!.phone, reason: 'ASKED' }], { via: 'MANUAL' });
    expect(await nextTasks(admin, id)).toHaveLength(1);
    await liftOptOut(admin, (await db.suppression.findFirstOrThrow()).id, { reason: 'Wrong number', mistake: true });
    expect(await nextTasks(admin, id)).toHaveLength(2);
  });

  test('losing the recorded yes takes someone off the list too', async () => {
    const [rahim] = await people('Rahim');
    const id = await start();
    await withdrawConsent(admin, rahim!.id, 'Recorded for the wrong person');
    expect((await tasksOf(id))[0]).toMatchObject({ status: 'FAILED', failureNote: 'No consent on record', sentAt: null });
    expect(await statusOf(id)).toBe('COMPLETED');
  });
});

describe('pausing, cancelling and copying', () => {
  test('a paused campaign records no new sends, but replies still count', async () => {
    await people('Rahim', 'Karim');
    const id = await start();
    const [one, two] = await tasksOf(id);
    await updateTasks(admin, id, [one!.id], { status: 'SENT' });
    await moveCampaign(admin, id, 'pause');
    expect((await failure(updateTasks(admin, id, [two!.id], { status: 'SENT' }))).message).toMatch(/paused/);
    expect((await failure(claimTask(admin, two!.id))).message).toMatch(/not running/);
    await updateTasks(admin, id, [one!.id], { status: 'REPLIED' });
    await moveCampaign(admin, id, 'resume');
    await updateTasks(admin, id, [two!.id], { status: 'SENT' });
    expect(await statusOf(id)).toBe('COMPLETED');
  });

  test('cancelling clears its reminders and blocks new sends', async () => {
    await people('Rahim', 'Karim');
    const id = await start();
    const [one, two] = await tasksOf(id);
    await updateTasks(admin, id, [one!.id], { status: 'SENT' });
    await moveCampaign(admin, id, 'cancel');
    expect(await db.followUp.count({ where: { status: 'OPEN' } })).toBe(0);
    expect((await failure(updateTasks(admin, id, [two!.id], { status: 'SENT' }))).message).toMatch(/cancelled/);
    expect((await failure(moveCampaign(admin, id, 'resume'))).message).toMatch(/changed/);
  });

  test('a copy is a fresh draft that picks its people again', async () => {
    await people('Rahim');
    const id = await start();
    await people('New');
    const copy = await duplicateCampaign(admin, id);
    expect(await db.campaign.findUniqueOrThrow({ where: { id: copy } })).toMatchObject({ name: 'Copy of Eid offer', status: 'DRAFT', messageBody: 'Hi {name}, reply STOP to stop.' });
    expect(await tasksOf(copy)).toHaveLength(0);
    expect(await startCampaign(admin, copy)).toBe(2);
  });
});

describe('a campaign that was finished', () => {
  test('stays closed when it was finished by hand with people left', async () => {
    await people('Rahim', 'Karim', 'Selim');
    const id = await start();
    const [first, second] = await tasksOf(id);
    await updateTasks(admin, id, [first!.id, second!.id], { status: 'SENT' });
    await moveCampaign(admin, id, 'finish');

    await updateTasks(admin, id, [first!.id], { status: 'REPLIED' });
    expect(await statusOf(id)).toBe('COMPLETED');
    // Even an undo does not put the rest of the list back to work.
    await updateTasks(admin, id, [second!.id], { status: 'NOT_SENT' });
    expect(await statusOf(id)).toBe('COMPLETED');
  });

  test('opens again when the last send is undone', async () => {
    await people('Rahim', 'Karim');
    const id = await start();
    const [first, second] = await tasksOf(id);
    expect((await updateTasks(admin, id, [first!.id, second!.id], { status: 'SENT' })).campaignFinished).toBe(true);
    expect(await statusOf(id)).toBe('COMPLETED');
    await updateTasks(admin, id, [second!.id], { status: 'NOT_SENT' });
    expect(await statusOf(id)).toBe('ACTIVE');
  });
});

describe('sending one by one', () => {
  test('a message being sent by one person is held back from others', async () => {
    const helper = await makeUser('STAFF', 'Helper');
    await people('Rahim', 'Karim');
    const id = await start();
    const [first] = await nextTasks(admin, id);
    await claimTask(admin, first!.id);
    expect((await nextTasks(helper, id)).map((task) => task.contact!.name)).toEqual(['Rahim']);
    expect((await failure(claimTask(helper, first!.id))).message).toMatch(/Test ADMIN is sending this one/);
    await expect(claimTask(admin, first!.id)).resolves.toBeUndefined();
  });

  test('copying warns when the customer opted out or was already done', async () => {
    const [rahim] = await people('Rahim', 'Karim');
    const id = await start();
    const [karim, forRahim] = await nextTasks(admin, id);
    await optOut(admin, [{ phone: rahim!.phone, reason: 'ASKED' }], { via: 'MANUAL' });
    expect((await failure(claimTask(admin, forRahim!.id))).message).toMatch(/can no longer be messaged/);
    await updateTasks(admin, id, [karim!.id], { status: 'SENT' });
    await expect(claimTask(admin, karim!.id)).rejects.toThrow();
  });

  test('"later" moves someone to the end', async () => {
    await people('A', 'B', 'C');
    const id = await start();
    const [a] = await nextTasks(admin, id);
    await postponeTask(id, a!.id);
    expect((await nextTasks(admin, id)).map((task) => task.contact!.name)).toEqual(['B', 'C', 'A']);
  });
});

describe('changes after the messages were written', () => {
  test('a new price is noticed, and only unsent messages are rewritten', async () => {
    const product = await makeProduct();
    await people('A', 'B');
    const id = await start({ messageBody: '{name}: {price}', productIds: [product.id], mediaUrls: [] });
    const [a] = await tasksOf(id);
    await updateTasks(admin, id, [a!.id], { status: 'SENT' });
    expect(await findOutdatedProducts(id)).toEqual([]);

    await db.product.update({ where: { id: product.id }, data: { price: '1200' } });
    expect(await findOutdatedProducts(id)).toMatchObject([{ name: 'Fade Black', changes: ['price'] }]);
    expect(await rewriteUnsent(admin, id)).toBe(1);
    expect((await tasksOf(id)).map((task) => task.messageText)).toEqual(['A: ৳1,400', 'B: ৳1,200']);
    expect(await findOutdatedProducts(id)).toEqual([]);
  });

  test('deleting a customer removes their unsent message and empties the sent one', async () => {
    const [a, b] = await people('A', 'B');
    const id = await start();
    const [forA] = await tasksOf(id);
    await updateTasks(admin, id, [forA!.id], { status: 'SENT' });
    await deleteContacts(admin, [a!.id, b!.id]);
    expect(await tasksOf(id)).toMatchObject([{ id: forA!.id, contactId: null, messageText: '', status: 'SENT' }]);
    expect(await statusOf(id)).toBe('COMPLETED');
    expect((await campaignProgress([id])).get(id)).toMatchObject({ total: 1, everSent: 1 });
  });
});
