import { beforeEach, describe, expect, test } from 'vitest';
import type { Contact } from '@/generated/prisma/client';
import { addDays, dayToDate } from '@/lib/dates';
import type { Actor } from '@/server/actor';
import { saveCampaign, startCampaign, type CampaignInput } from '@/server/campaigns';
import { optOut } from '@/server/consent';
import { saveSegment } from '@/server/segments';
import { getSettings, saveSettings } from '@/server/settings';
import { applyAck, autoSendStatus, autoSendTick, type Deliver } from '@/server/whatsapp/send';
import { db, makeContact, makeProduct, makeUser, resetDatabase, TODAY } from '../support/db';

let admin: Actor & { id: string };
let segmentId: string;

beforeEach(async () => {
  await resetDatabase();
  admin = await makeUser();
  segmentId = await saveSegment(admin, null, { name: 'Everyone', description: '', rules: {} });
});

/** An account WhatsApp already confirmed, ready to send. */
const linked = (label = 'Main shop') =>
  db.whatsAppAccount.create({
    data: {
      label, status: 'LINKED', phone: '8801712345678', jid: '8801712345678@s.whatsapp.net',
      authDir: `acct_${label.replace(/\W+/g, '')}`,
    },
  });

/** Sets the pace. Zero delay keeps the tests quick; the cap is what it says. */
const pace = async (delay: number, cap: number) => {
  const current = await getSettings();
  await saveSettings(admin, 'sending', {
    followUpDays: current.followUpDays,
    broadcastListSize: current.broadcastListSize,
    monthlyBroadcastLimit: current.monthlyBroadcastLimit,
    openChatLinks: current.openChatLinks,
    autoSendDelaySeconds: delay,
    autoSendDailyCap: cap,
  });
};

const people = async (...names: string[]): Promise<Contact[]> => {
  const made: Contact[] = [];
  for (const name of names) made.push(await makeContact({ name, agreed: true }));
  return made;
};

const input = (rest: Partial<CampaignInput> = {}): CampaignInput => ({
  name: 'Eid offer', segmentId, templateId: null, mode: 'AUTO', messageBodyB: null, messageBody: 'Hi {name}, reply STOP to stop.',
  productIds: [], mediaUrls: [], plannedOn: TODAY, ownerId: admin.id, followUpDays: null, notes: '', ...rest,
});

const autoCampaign = async (rest: Partial<CampaignInput> = {}) => {
  const id = await saveCampaign(admin, null, input(rest));
  await startCampaign(admin, id);
  return id;
};

type Sent = { accountId: string; jid: string; text?: string; imageUrl?: string | null };

/** Records every message the sender tried to send, instead of talking to WhatsApp. */
function fakeDeliver(outcome: () => string | null | Error = () => 'WA-1') {
  const calls: Sent[] = [];
  const deliver: Deliver = async (accountId, message) => {
    calls.push({ accountId, ...message });
    const answer = outcome();
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { deliver, calls };
}

const tasks = (campaignId: string) =>
  db.campaignTask.findMany({ where: { campaignId }, orderBy: { position: 'asc' }, include: { contact: true } });

describe('auto-send', () => {
  test('the next waiting message goes out from the linked account and is recorded', async () => {
    await linked();
    const [karim] = await people('Karim', 'Rahim');
    await pace(10, 100);
    const id = await autoCampaign();
    const { deliver, calls } = fakeDeliver();

    const result = await autoSendTick(deliver);

    expect(result.sent).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.jid).toBe(`${karim!.phone.replace('+', '')}@s.whatsapp.net`);
    expect(calls[0]!.text).toBe('Hi Karim, reply STOP to stop.');

    const sent = await db.campaignTask.findFirst({ where: { campaignId: id, status: 'SENT' }, include: { contact: true } });
    expect(sent!.contact!.name).toBe('Karim');
    expect(sent!.externalId).toBe('WA-1');
    expect(sent!.sentAt).not.toBeNull();
    expect(sent!.accountId).not.toBeNull();
    expect(sent!.claimedById).toBeNull();
  });

  test('people without a recorded yes are never on the list, and the opt-out list is checked again', async () => {
    await linked();
    await people('Karim');
    await makeContact({ name: 'Never asked' });
    const gone = await makeContact({ name: 'Opted out', agreed: true });
    await optOut(admin, [{ phone: gone.phone, reason: 'ASKED' }], { via: 'MANUAL' });
    const id = await autoCampaign();
    expect(await db.campaignTask.count({ where: { campaignId: id } })).toBe(1);

    const { deliver, calls } = fakeDeliver();
    await autoSendTick(deliver);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.text).toContain('Karim');
  });

  test('an opt-out that arrives after the list was made is never sent', async () => {
    await linked();
    const [karim] = await people('Karim');
    await pace(10, 100);
    const id = await autoCampaign();
    // The number reaches the opt-out list without the contact row changing, which
    // is what happens when the list is imported from the phone.
    await db.suppression.create({ data: { phone: karim!.phone, reason: 'KEYWORD', via: 'MANUAL', optedOutOn: dayToDate(TODAY) } });

    const { deliver, calls } = fakeDeliver();
    const result = await autoSendTick(deliver);

    expect(result.sent).toBe(0);
    expect(calls).toHaveLength(0);
    expect((await tasks(id))[0]!.status).toBe('OPTED_OUT');
  });

  test('the daily cap stops the account for the rest of the day', async () => {
    await linked();
    await people('Rahim', 'Karim', 'Jamal');
    await pace(10, 2);
    await autoCampaign();
    const { deliver, calls } = fakeDeliver();

    const now = new Date();
    expect((await autoSendTick(deliver, { now })).sent).toBe(1);
    expect((await autoSendTick(deliver, { now: new Date(now.getTime() + 11_000) })).sent).toBe(1);
    expect(calls).toHaveLength(2);

    // The third message is refused for the rest of the day.
    const later = await autoSendTick(deliver, { now: new Date(now.getTime() + 3_600_000) });
    expect(later.sent).toBe(0);
    expect(later.paused).toBe('paced');
    expect(calls).toHaveLength(2);
  });

  test('two messages never go out closer together than the gap', async () => {
    await linked();
    await people('Rahim', 'Karim');
    await pace(60, 100);
    await autoCampaign();
    const { deliver, calls } = fakeDeliver();

    const start = new Date();
    await autoSendTick(deliver, { now: start });
    expect(calls).toHaveLength(1);

    // Ten seconds later: too soon, so nothing moves.
    await autoSendTick(deliver, { now: new Date(start.getTime() + 10_000) });
    expect(calls).toHaveLength(1);

    // Past the minute, the next one goes.
    const later = await autoSendTick(deliver, { now: new Date(start.getTime() + 61_000) });
    expect(later.sent).toBe(1);
    expect(calls).toHaveLength(2);
  });

  test('a message WhatsApp refuses is marked failed with a note, never sent', async () => {
    await linked();
    await people('Rahim');
    await pace(10, 100);
    const id = await autoCampaign();
    const { deliver } = fakeDeliver(() => new Error('socket gone'));

    const result = await autoSendTick(deliver);

    expect(result.failed).toBe(1);
    const task = (await tasks(id))[0]!;
    expect(task.status).toBe('FAILED');
    expect(task.sentAt).toBeNull();
    expect(task.failureNote).toContain('could not send');
  });

  test('nothing goes out while the account is offline', async () => {
    const account = await linked();
    await people('Rahim');
    await pace(10, 100);
    await autoCampaign();
    await db.whatsAppAccount.update({ where: { id: account.id }, data: { status: 'OFFLINE' } });

    const { deliver, calls } = fakeDeliver();
    const result = await autoSendTick(deliver);

    expect(result.sent).toBe(0);
    expect(result.paused).toBe('no-account');
    expect(calls).toHaveLength(0);
  });

  test('a campaign planned for another day waits for its day', async () => {
    await linked();
    await people('Rahim');
    await pace(10, 100);
    const id = await autoCampaign({ plannedOn: addDays(TODAY, 1) });

    const { deliver, calls } = fakeDeliver();
    const result = await autoSendTick(deliver, { now: new Date(`${TODAY}T06:00:00Z`) });

    expect(result.sent).toBe(0);
    expect(calls).toHaveLength(0);
    expect(await db.campaignTask.count({ where: { campaignId: id, status: 'NOT_SENT' } })).toBe(1);
  });

  test('a paused campaign waits until it is resumed', async () => {
    await linked();
    await people('Rahim');
    await pace(10, 100);
    const id = await autoCampaign();
    await db.campaign.update({ where: { id }, data: { status: 'PAUSED' } });

    const { deliver, calls } = fakeDeliver();
    const result = await autoSendTick(deliver);

    expect(result.sent).toBe(0);
    expect(calls).toHaveLength(0);
  });

  test('the campaign finishes by itself when the last message is sent', async () => {
    await linked();
    await people('Rahim');
    await pace(10, 100);
    const id = await autoCampaign();

    await autoSendTick(fakeDeliver().deliver);

    const campaign = await db.campaign.findUniqueOrThrow({ where: { id } });
    expect(campaign.status).toBe('COMPLETED');
    expect(campaign.completedAt).not.toBeNull();
  });

  test('the product picture goes with the message', async () => {
    await linked();
    await people('Rahim');
    await pace(10, 100);
    const product = await makeProduct({ imageUrl: 'https://sinzooffcial.com/img/fade-black.jpg' });
    await autoCampaign({ productIds: [product.id] });

    const { deliver, calls } = fakeDeliver();
    await autoSendTick(deliver);

    expect(calls[0]!.imageUrl).toBe('https://sinzooffcial.com/img/fade-black.jpg');
  });

  test('an account that is not connected right now keeps the message for the next pass', async () => {
    await linked();
    await people('Rahim');
    await pace(10, 100);
    const id = await autoCampaign();
    const { deliver, calls } = fakeDeliver(() => null);

    const result = await autoSendTick(deliver);

    expect(result.paused).toBe('no-account');
    expect(calls).toHaveLength(1);
    const task = (await tasks(id))[0]!;
    expect(task.status).toBe('NOT_SENT');
    expect(task.claimedById).toBeNull();
    expect(task.failureNote).toBeNull();
  });
});

describe('delivery reports from WhatsApp', () => {
  const sentTask = async (externalId: string) => {
    const account = await linked();
    const [karim] = await people('Karim');
    await pace(10, 100);
    const id = await autoCampaign();
    await db.campaignTask.updateMany({
      where: { campaignId: id, contactId: karim!.id },
      data: { status: 'SENT', sentAt: new Date(), externalId, accountId: account.id },
    });
    return id;
  };

  test('a delivery report moves the task to Delivered', async () => {
    await sentTask('WA-9');
    expect(await applyAck('WA-9', 'DELIVERED')).toBe(true);
    const task = await db.campaignTask.findFirstOrThrow({ where: { externalId: 'WA-9' } });
    expect(task.status).toBe('DELIVERED');
    expect(task.deliveredAt).not.toBeNull();
  });

  test('a read report counts as delivered, and the same report twice changes nothing', async () => {
    await sentTask('WA-10');
    expect(await applyAck('WA-10', 'READ')).toBe(true);
    expect(await applyAck('WA-10', 'READ')).toBe(false);
  });

  test('an error report makes it failed and takes it out of the sent count', async () => {
    await sentTask('WA-11');
    expect(await applyAck('WA-11', 'FAILED')).toBe(true);
    const task = await db.campaignTask.findFirstOrThrow({ where: { externalId: 'WA-11' } });
    expect(task.status).toBe('FAILED');
    expect(task.sentAt).toBeNull();
  });

  test('a late report never overwrites what a person recorded', async () => {
    const id = await sentTask('WA-12');
    await db.campaignTask.updateMany({ where: { campaignId: id }, data: { status: 'ORDERED', orderRef: 'S-1' } });
    expect(await applyAck('WA-12', 'DELIVERED')).toBe(false);
    const task = await db.campaignTask.findFirstOrThrow({ where: { externalId: 'WA-12' } });
    expect(task.status).toBe('ORDERED');
    expect(task.orderRef).toBe('S-1');
  });

  test('reports about messages this app never sent are ignored', async () => {
    expect(await applyAck('nobody', 'DELIVERED')).toBe(false);
    expect(await applyAck('', 'DELIVERED')).toBe(false);
  });
});

describe('the guards around auto-send', () => {
  test('an auto-send campaign cannot be saved before any account exists', async () => {
    expect((await db.whatsAppAccount.count())).toBe(0);
    await expect(saveCampaign(admin, null, input())).rejects.toThrow(/Link a WhatsApp account/);
  });

  test('an auto-send campaign cannot start while the account is not connected', async () => {
    const account = await linked();
    const id = await saveCampaign(admin, null, input());
    await people('Rahim');
    await db.whatsAppAccount.update({ where: { id: account.id }, data: { status: 'OFFLINE' } });

    await expect(startCampaign(admin, id)).rejects.toThrow(/cannot start/);
    expect((await db.campaign.findUniqueOrThrow({ where: { id } })).status).toBe('DRAFT');
  });

  test('an account that is only waiting for its scan is not enough either', async () => {
    await db.whatsAppAccount.create({ data: { label: 'New phone', status: 'WAITING', authDir: 'waiting-account' } });
    const id = await saveCampaign(admin, null, input());
    await people('Rahim');

    await expect(startCampaign(admin, id)).rejects.toThrow(/cannot start/);
  });

  test('the page numbers say what is waiting and how much room is left today', async () => {
    await linked();
    await people('Rahim', 'Karim');
    await pace(10, 100);
    const id = await autoCampaign();
    await autoSendTick(fakeDeliver().deliver);

    const status = await autoSendStatus(id);
    expect(status.waiting).toBe(1);
    expect(status.sentToday).toBe(1);
    expect(status.dailyCap).toBe(100);
    expect(status.account?.label).toBe('Main shop');
    expect(status.account?.status).toBe('LINKED');
  });
});
