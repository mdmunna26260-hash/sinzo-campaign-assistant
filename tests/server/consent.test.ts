import { beforeEach, describe, expect, test } from 'vitest';
import { addDays, dateToDay } from '@/lib/dates';
import type { Actor } from '@/server/actor';
import { saveCampaign, startCampaign } from '@/server/campaigns';
import { liftOptOut, optOut, recordConsent, withdrawConsent } from '@/server/consent';
import { createContact, deleteContacts, updateContact } from '@/server/contacts';
import { saveSegment } from '@/server/segments';
import { db, failure, makeContact, makeUser, phoneNumber, resetDatabase, TODAY } from '../support/db';

let admin: Actor;
beforeEach(async () => {
  await resetDatabase();
  admin = await makeUser();
});

const read = (id: string) => db.contact.findUniqueOrThrow({ where: { id } });
const history = (contactId: string) => db.consentEvent.findMany({ where: { contactId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
const asked = (phone: string) => optOut(admin, [{ phone, reason: 'ASKED' }], { via: 'MANUAL' });
const form = { source: 'Website form', date: '2026-06-01' };
const details = { name: 'Rahim', phone: '', tags: '', segmentLabel: '', lastPurchaseOn: '', notes: '', inPhone: false, savedOurNumber: 'UNKNOWN' as const };

describe('recording a yes', () => {
  test('saves the status, the history and who did it', async () => {
    const contact = await makeContact();
    await recordConsent(admin, [contact.id], { ...form, evidence: 'Responses sheet, row 12' });
    expect(await read(contact.id)).toMatchObject({ consentStatus: 'OPTED_IN', consentSource: 'Website form' });
    expect(await history(contact.id)).toMatchObject([{ status: 'OPTED_IN', source: 'Website form', evidence: 'Responses sheet, row 12', recordedById: admin.id }]);
    expect(await db.auditLog.findFirst({ where: { action: 'consent.record' } })).toMatchObject({ userId: admin.id, entityId: contact.id });
  });

  test('an old order or a saved number is not a yes', async () => {
    const contact = await makeContact();
    for (const source of ['Old customer', 'past order', 'Phone book']) {
      expect((await failure(recordConsent(admin, [contact.id], { ...form, source }))).message).toMatch(/not a yes/);
    }
    expect((await read(contact.id)).consentStatus).toBe('UNKNOWN');
  });

  test('needs a source and a date that is not in the future', async () => {
    const contact = await makeContact();
    expect((await failure(recordConsent(admin, [contact.id], { ...form, source: ' ' }))).fields).toHaveProperty('source');
    expect((await failure(recordConsent(admin, [contact.id], { ...form, date: '' }))).fields).toHaveProperty('date');
    expect((await failure(recordConsent(admin, [contact.id], { ...form, date: addDays(TODAY, 1) }))).fields).toHaveProperty('date');
  });

  test('one opted-out person stops the whole group, so nobody is changed by accident', async () => {
    const [fine, gone] = [await makeContact(), await makeContact()];
    await asked(gone.phone);
    expect((await failure(recordConsent(admin, [fine.id, gone.id], form))).message).toMatch(/1 person you picked opted out/);
    expect((await read(fine.id)).consentStatus).toBe('UNKNOWN');
  });

  test('a yes recorded by mistake can be taken back, and both stay in the history', async () => {
    const contact = await makeContact();
    await recordConsent(admin, [contact.id], form);
    await withdrawConsent(admin, contact.id, 'Wrong customer');
    expect(await read(contact.id)).toMatchObject({ consentStatus: 'UNKNOWN', consentSource: null, consentDate: null });
    expect((await history(contact.id)).map((event) => event.status)).toEqual(['OPTED_IN', 'UNKNOWN']);
  });
});

describe('opting out', () => {
  test('goes on the list, in the history and in the log, without the number in full', async () => {
    const contact = await makeContact({ agreed: true });
    const result = await optOut(admin, [{ phone: contact.phone, reason: 'KEYWORD', keyword: 'STOP' }], { via: 'MANUAL' });
    expect(result).toMatchObject({ added: 1, already: 0 });
    expect(await read(contact.id)).toMatchObject({ consentStatus: 'OPTED_OUT', consentSource: null, consentDate: null });
    expect(await db.suppression.findFirst()).toMatchObject({ phone: contact.phone, keyword: 'STOP' });
    expect((await history(contact.id)).at(-1)).toMatchObject({ status: 'OPTED_OUT', source: 'Wrote "STOP"' });
    const entry = await db.auditLog.findFirstOrThrow({ where: { action: 'optout.add' } });
    expect(entry.summary).not.toContain(contact.phone);
  });

  test('works for a number that is not a customer yet, and catches them when they are added', async () => {
    const phone = phoneNumber();
    await asked(phone);
    const { id, optedOut } = await createContact(admin, { ...details, phone });
    expect(optedOut).toBe(true);
    expect((await read(id)).consentStatus).toBe('OPTED_OUT');
  });

  test('twice is fine and changes nothing', async () => {
    const contact = await makeContact({ agreed: true });
    await asked(contact.phone);
    expect(await asked(contact.phone)).toMatchObject({ added: 0, already: 1 });
    expect(await history(contact.id)).toHaveLength(1);
  });

  test('stays after the customer is deleted', async () => {
    const contact = await makeContact({ agreed: true });
    await asked(contact.phone);
    await deleteContacts(admin, [contact.id]);
    expect(await db.suppression.count({ where: { phone: contact.phone } })).toBe(1);
    const { optedOut } = await createContact(admin, { ...details, phone: contact.phone });
    expect(optedOut).toBe(true);
  });

  test('cancels open reminders for this person', async () => {
    const contact = await makeContact({ agreed: true });
    const campaign = await db.campaign.create({ data: { name: 'Eid', messageBodyB: null, messageBody: 'Hi', plannedOn: new Date() } });
    await db.followUp.create({ data: { contactId: contact.id, campaignId: campaign.id, dueOn: new Date(), isAutomatic: true } });
    await db.followUp.create({ data: { contactId: contact.id, dueOn: new Date(), note: 'Refund the jacket' } });
    await asked(contact.phone);
    const statuses = await db.followUp.findMany({ orderBy: { isAutomatic: 'desc' }, select: { status: true } });
    // A refund still has to happen, even for someone who wants no campaigns.
    expect(statuses.map((item) => item.status)).toEqual(['CANCELLED', 'OPEN']);
  });
});

describe('coming off the opt-out list', () => {
  const entry = async (phone: string) => (await db.suppression.findUniqueOrThrow({ where: { phone } })).id;

  test('the old yes does not come back', async () => {
    const contact = await makeContact();
    await recordConsent(admin, [contact.id], form);
    await asked(contact.phone);
    await liftOptOut(admin, await entry(contact.phone), { reason: 'Asked to get offers again', mistake: false });
    expect(await read(contact.id)).toMatchObject({ consentStatus: 'UNKNOWN', consentSource: null });
    // Only a yes from after the opt-out counts.
    expect((await failure(recordConsent(admin, [contact.id], form))).message).toMatch(/after that/);
    await recordConsent(admin, [contact.id], { source: 'WhatsApp message', date: TODAY });
    expect((await read(contact.id)).consentStatus).toBe('OPTED_IN');
  });

  test('a mistake puts back what was there before', async () => {
    const contact = await makeContact();
    await recordConsent(admin, [contact.id], form);
    await asked(contact.phone);
    await liftOptOut(admin, await entry(contact.phone), { reason: 'Typed the wrong number', mistake: true });
    const after = await read(contact.id);
    expect(after).toMatchObject({ consentStatus: 'OPTED_IN', consentSource: 'Website form' });
    expect(dateToDay(after.consentDate!)).toBe('2026-06-01');
    expect((await history(contact.id)).map((event) => [event.status, event.via])).toEqual([['OPTED_IN', 'MANUAL'], ['OPTED_OUT', 'MANUAL'], ['OPTED_IN', 'CORRECTION']]);
  });

  test('a mistake does not invent a yes that never existed', async () => {
    const contact = await makeContact();
    await asked(contact.phone);
    await liftOptOut(admin, await entry(contact.phone), { reason: 'Typed the wrong number', mistake: true });
    expect((await read(contact.id)).consentStatus).toBe('UNKNOWN');
  });

  test('needs a reason', async () => {
    const contact = await makeContact();
    await asked(contact.phone);
    expect((await failure(liftOptOut(admin, await entry(contact.phone), { reason: ' ', mistake: false }))).fields).toHaveProperty('reason');
  });
});

describe('changing a phone number', () => {
  test('staff cannot move a yes to another number', async () => {
    const staff = await makeUser('STAFF');
    const contact = await makeContact({ agreed: true, name: 'Rahim' });
    expect((await failure(updateContact(staff, contact.id, { ...details, phone: phoneNumber() }))).fields).toHaveProperty('phone');
    await updateContact(staff, contact.id, { ...details, phone: contact.phone, notes: 'Likes denim' });
    expect(await read(contact.id)).toMatchObject({ notes: 'Likes denim', consentStatus: 'OPTED_IN' });
  });

  test('a new number that opted out turns the yes off', async () => {
    const contact = await makeContact({ agreed: true });
    const phone = phoneNumber();
    await asked(phone);
    await updateContact(admin, contact.id, { ...details, phone });
    expect(await read(contact.id)).toMatchObject({ phone, consentStatus: 'OPTED_OUT' });
  });

  test('a new number that opted out stops their unsent messages, and finishes the campaign', async () => {
    const phone = phoneNumber();
    await asked(phone);
    const contact = await makeContact({ name: 'Rahim', agreed: true });
    const segmentId = await saveSegment(admin, null, { name: 'Everyone', description: '', rules: {} });
    const campaignId = await saveCampaign(admin, null, {
      name: 'Eid offer', segmentId, templateId: null, mode: 'ONE_BY_ONE', messageBodyB: null, messageBody: 'Hi {name}, reply STOP to stop.', productIds: [], mediaUrls: [],
      plannedOn: TODAY, ownerId: admin.id!, followUpDays: 3, notes: '',
    });
    await startCampaign(admin, campaignId);

    await updateContact(admin, contact.id, { ...details, phone });
    expect((await db.campaignTask.findFirstOrThrow({ where: { campaignId } })).status).toBe('OPTED_OUT');
    expect((await db.campaign.findUniqueOrThrow({ where: { id: campaignId } })).status).toBe('COMPLETED');
  });

  test('someone who opted out stays opted out on their new number', async () => {
    const contact = await makeContact({ agreed: true });
    await asked(contact.phone);
    const phone = phoneNumber();
    await updateContact(admin, contact.id, { ...details, phone });
    expect((await read(contact.id)).consentStatus).toBe('OPTED_OUT');
    expect(await db.suppression.findMany({ orderBy: { createdAt: 'asc' }, select: { phone: true } })).toEqual([{ phone: contact.phone }, { phone }]);
  });
});
