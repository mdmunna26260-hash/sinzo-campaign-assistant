import { beforeEach, describe, expect, test } from 'vitest';
import { dayToDate } from '@/lib/dates';
import { db, failure, makeContact, phoneNumber, resetDatabase } from '../support/db';

/** These bypass the app on purpose: the database has to refuse by itself. */
beforeEach(resetDatabase);

const run = (sql: string) => db.$executeRawUnsafe(sql);
const suppress = (phone: string) => db.suppression.create({ data: { phone, reason: 'ASKED', via: 'MANUAL', optedOutOn: dayToDate('2026-12-01') } });

describe('phone numbers', () => {
  test.each(['01712345678', '+0171234567', '+88017', '8801712345678', '+88 01712345678'])('refuses %s', async (phone) => {
    await expect(db.contact.create({ data: { phone } })).rejects.toThrow();
    await expect(suppress(phone)).rejects.toThrow();
  });
});

describe('consent', () => {
  test('"agreed" needs a source and a date', async () => {
    const date = dayToDate('2026-06-01');
    await expect(db.contact.create({ data: { phone: phoneNumber(), consentStatus: 'OPTED_IN' } })).rejects.toThrow();
    await expect(db.contact.create({ data: { phone: phoneNumber(), consentStatus: 'OPTED_IN', consentSource: '  ', consentDate: date } })).rejects.toThrow();
    await expect(db.contact.create({ data: { phone: phoneNumber(), consentStatus: 'OPTED_IN', consentSource: 'Form' } })).rejects.toThrow();
    await expect(db.contact.create({ data: { phone: phoneNumber(), consentStatus: 'OPTED_IN', consentSource: 'Form', consentDate: date } })).resolves.toBeTruthy();
  });

  test('history cannot be edited or deleted, except with its customer', async () => {
    const contact = await makeContact();
    const event = await db.consentEvent.create({ data: { contactId: contact.id, status: 'OPTED_IN', source: 'Form', occurredOn: new Date(), via: 'MANUAL' } });
    await expect(db.consentEvent.update({ where: { id: event.id }, data: { source: 'Other' } })).rejects.toThrow();
    await expect(db.consentEvent.delete({ where: { id: event.id } })).rejects.toThrow();
    await db.contact.delete({ where: { id: contact.id } });
    expect(await db.consentEvent.count()).toBe(0);
  });

  test('deleting the person who recorded it keeps the history', async () => {
    const user = await db.user.create({ data: { name: 'Gone', email: 'gone@example.com', passwordHash: 'x' } });
    const contact = await makeContact();
    await db.consentEvent.create({ data: { contactId: contact.id, status: 'OPTED_IN', source: 'Form', occurredOn: new Date(), via: 'MANUAL', recordedById: user.id } });
    await db.user.delete({ where: { id: user.id } });
    expect(await db.consentEvent.findFirst()).toMatchObject({ recordedById: null, source: 'Form' });
  });
});

describe('the opt-out list', () => {
  test('a listed number cannot be marked as agreed', async () => {
    const contact = await makeContact();
    await suppress(contact.phone);
    const yes = { consentStatus: 'OPTED_IN', consentSource: 'Form', consentDate: dayToDate('2026-12-02') } as const;
    await expect(db.contact.update({ where: { id: contact.id }, data: yes })).rejects.toThrow();
    const other = await makeContact({ agreed: true });
    const listed = phoneNumber();
    await suppress(listed);
    await expect(db.contact.update({ where: { id: other.id }, data: { phone: listed } })).rejects.toThrow();
  });

  test('a listed number cannot get a campaign message', async () => {
    const campaign = await db.campaign.create({ data: { name: 'Eid', messageBody: 'Hi', plannedOn: new Date() } });
    const [fine, listed] = [await makeContact({ agreed: true }), await makeContact()];
    await suppress(listed.phone);
    const task = (contactId: string, position: number) => db.campaignTask.create({ data: { campaignId: campaign.id, contactId, position, messageText: 'Hi' } });
    await expect(task(fine.id, 1)).resolves.toBeTruthy();
    await expect(task(listed.id, 2)).rejects.toThrow();
  });
});

describe('the activity log', () => {
  test('cannot be edited, and is only deleted by the retention job', async () => {
    await db.auditLog.create({ data: { userLabel: 'Test', action: 'test.one', summary: 'One' } });
    await expect(db.auditLog.updateMany({ data: { summary: 'Two' } })).rejects.toThrow();
    await expect(db.auditLog.deleteMany()).rejects.toThrow();
    // The switch lasts for one transaction only.
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL app.retention = 'on'`;
      await expect(tx.auditLog.deleteMany()).resolves.toMatchObject({ count: 1 });
    });
    await db.auditLog.create({ data: { userLabel: 'Test', action: 'test.two', summary: 'Two' } });
    await expect(db.auditLog.deleteMany()).rejects.toThrow();
  });

  test('stays closed to edits even for the retention job', async () => {
    await db.auditLog.create({ data: { userLabel: 'Test', action: 'test.one', summary: 'One' } });
    const error = await failure(db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL app.retention = 'on'`;
      await tx.auditLog.updateMany({ data: { summary: 'Two' } });
    }));
    expect(error).toBeInstanceOf(Error);
    expect((await db.auditLog.findFirst())!.summary).toBe('One');
  });
});

describe('settings', () => {
  test('there is one row, and lists stay within what WhatsApp allows', async () => {
    await expect(run(`INSERT INTO "AppSettings" ("id", "updatedAt") VALUES (2, now())`)).rejects.toThrow();
    for (const size of [0, 257]) await expect(db.appSettings.update({ where: { id: 1 }, data: { broadcastListSize: size } })).rejects.toThrow();
    await expect(db.appSettings.update({ where: { id: 1 }, data: { broadcastListSize: 256 } })).resolves.toBeTruthy();
  });
});
