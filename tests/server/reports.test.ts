import { beforeEach, describe, expect, test } from 'vitest';
import { addDays, dayToDate } from '@/lib/dates';
import type { Actor } from '@/server/actor';
import { saveCampaign, startCampaign } from '@/server/campaigns';
import { optOut } from '@/server/consent';
import { getDashboard } from '@/server/dashboard';
import { exportCampaignLists, exportCampaignReport, exportCatalog, exportContacts, exportSegment } from '@/server/exports';
import { parseTable } from '@/server/files/parse-table';
import { uploadList } from '@/server/imports';
import { createReminders, listReminders } from '@/server/reminders';
import { cleanUp } from '@/server/retention';
import { saveSegment } from '@/server/segments';
import { updateTasks } from '@/server/tasks';
import { addStarters, saveQuickReply, saveTemplate } from '@/server/templates';
import { db, failure, makeContact, makeProduct, makeUser, resetDatabase, TODAY } from '../support/db';

let admin: Actor & { id: string };
beforeEach(async () => {
  await resetDatabase();
  admin = await makeUser();
});

const segment = (rules: object = {}) => saveSegment(admin, null, { name: `Everyone ${Math.random()}`, description: '', rules });
async function campaign(mode: 'ONE_BY_ONE' | 'BROADCAST' = 'ONE_BY_ONE', plannedOn = TODAY) {
  const id = await saveCampaign(admin, null, { name: 'Eid', segmentId: await segment(), templateId: null, mode, messageBodyB: null, messageBody: 'Hello, reply STOP to stop', productIds: [], mediaUrls: [], plannedOn, ownerId: admin.id, followUpDays: 3, notes: '' });
  await startCampaign(admin, id);
  return { id, tasks: await db.campaignTask.findMany({ where: { campaignId: id }, orderBy: { position: 'asc' } }) };
}
const text = (body: string | Buffer) => body.toString();

describe('exports for the phone', () => {
  test('hold only people who may be messaged, in every format', async () => {
    const agreed = await makeContact({ name: 'Rahim', agreed: true });
    const unknown = await makeContact({ name: 'Never asked' });
    const gone = await makeContact({ name: 'Opted out', agreed: true });
    await optOut(admin, [{ phone: gone.phone, reason: 'ASKED' }], { via: 'MANUAL' });
    const id = await segment({ consent: 'any' });
    for (const format of ['vcard', 'google', 'numbers'] as const) {
      const body = text((await exportSegment(admin, id, format)).body);
      expect(body).toContain(agreed.phone);
      expect(body).not.toContain(unknown.phone);
      expect(body).not.toContain(gone.phone);
    }
    expect(await db.auditLog.count({ where: { action: 'segment.export' } })).toBe(3);
  });

  test('can leave out people already saved, and says so when nobody is left', async () => {
    const id = await segment();
    await makeContact({ name: 'Saved', agreed: true, inPhone: true });
    expect((await failure(exportSegment(admin, id, 'vcard', true))).message).toMatch(/already saved/);
    await makeContact({ name: 'New', agreed: true });
    const body = text((await exportSegment(admin, id, 'vcard', true)).body);
    expect(body).toContain('FN:New');
    expect(body).not.toContain('FN:Saved');
  });

  test('the worksheet splits people into lists and marks who is not saved', async () => {
    await db.appSettings.update({ where: { id: 1 }, data: { broadcastListSize: 2 } });
    await makeContact({ name: 'A', agreed: true, inPhone: true });
    await makeContact({ name: 'B', agreed: true });
    await makeContact({ name: 'C', agreed: true });
    const file = await exportSegment(admin, await segment(), 'worksheet');
    expect(file.name).toMatch(/\.xlsx$/);
    const { readXlsx } = await import('../support/xlsx');
    const sheets = await readXlsx(file.body as Buffer);
    expect(sheets).toHaveLength(3);
    expect(sheets[1]!.rows.slice(1).map((row) => [row[1], row[3]])).toEqual([['A', 'Yes'], ['B', 'NOT SAVED']]);
    expect(sheets[2]!.rows).toHaveLength(2);
  });

  test('a campaign worksheet drops people who opted out since', async () => {
    const a = await makeContact({ name: 'A', agreed: true });
    await makeContact({ name: 'B', agreed: true });
    const { id } = await campaign('BROADCAST');
    await optOut(admin, [{ phone: a.phone, reason: 'ASKED' }], { via: 'MANUAL' });
    const { readXlsx } = await import('../support/xlsx');
    const sheets = await readXlsx((await exportCampaignLists(admin, id)).body as Buffer);
    expect(sheets[1]!.rows.slice(1).map((row) => row[1])).toEqual(['B']);
  });
});

test('an exported customer list can be imported again without changes', async () => {
  await makeContact({ name: 'রহিম, "Boss"', agreed: true, tags: ['vip', 'dhaka'], notes: '=not a formula', segmentLabel: 'Retail' });
  const { body } = await exportContacts(admin, {});
  expect(text(body)).toContain("'=not a formula");
  const id = await uploadList(admin, 'CONTACTS', new File([text(body)], 'again.csv'));
  const { previewContacts, getBatch } = await import('@/server/imports');
  const { plan } = await previewContacts((await getBatch('CONTACTS', id))!);
  expect(plan.map((row) => [row.outcome, row.consent, row.notes])).toEqual([['unchanged', 'agreed', []]]);
});

test('the campaign report lists every person with what was recorded', async () => {
  await makeContact({ name: 'A', agreed: true });
  await makeContact({ name: 'B', agreed: true });
  const { id, tasks } = await campaign();
  await updateTasks(admin, id, [tasks[0]!.id], { status: 'ORDERED', orderRef: 'S-1', orderAmount: '1400' });
  const table = await parseTable(Buffer.from(text((await exportCampaignReport(admin, id)).body)), { defaultCountry: 'BD' });
  expect(table.rows.map((row) => [row[0], row[2], row[5], row[6]])).toEqual([['A', 'Ordered', 'S-1', '1400.00'], ['B', 'Not sent', '', '']]);
});

test('the catalog sheet uses Meta\'s formats and leaves out sample products', async () => {
  await makeProduct({ sku: 'FB-1', compareAtPrice: '1800', description: 'Baggy', imageUrl: 'https://sinzooffcial.com/api/media/1' });
  await makeProduct({ name: 'Sample', source: 'MOCK' });
  await db.appSettings.update({ where: { id: 1 }, data: { catalogCountryOfOrigin: 'BD' } });
  const lines = text((await exportCatalog(admin)).body).replace('\ufeff', '').trim().split('\r\n');
  expect(lines).toEqual([
    'id,title,description,availability,condition,price,sale_price,link,image_link,brand,product_type,origin_country',
    'FB-1,Fade Black,Baggy,in stock,new,1800.00 BDT,1400.00 BDT,https://sinzooffcial.com/products/fade-black,https://sinzooffcial.com/api/media/1,Sinzo,,BD',
  ]);
});

describe('the dashboard', () => {
  test('starts at zero instead of guessing', async () => {
    expect(await getDashboard()).toMatchObject({
      contacts: { total: 0, agreed: 0, unknown: 0, optedOut: 0 }, sends: { planned: 0, completed: 0 }, replies: 0, orders: { count: 0, amount: null }, products: { active: 0, days: null, isStale: false },
    });
  });

  test('counts only what people recorded', async () => {
    const people = [];
    for (const name of ['A', 'B', 'C', 'D']) people.push(await makeContact({ name, agreed: true, inPhone: name === 'A' }));
    await makeContact();
    const { id, tasks } = await campaign();
    await updateTasks(admin, id, [tasks[0]!.id], { status: 'ORDERED', orderAmount: '1400' });
    await updateTasks(admin, id, [tasks[1]!.id], { status: 'REPLIED' });
    await optOut(admin, [{ phone: people[3]!.phone, reason: 'ASKED' }], { via: 'MANUAL' });
    // The same person replying twice is one person.
    await db.conversation.create({ data: { contactId: people[1]!.id, happenedOn: dayToDate(TODAY), summary: 'Hi', outcome: 'ANSWERED' } });
    expect(await getDashboard()).toMatchObject({
      contacts: { total: 5, agreed: 3, unknown: 1, optedOut: 1 }, inPhone: { yes: 1, no: 2 }, campaigns: { active: 1, drafts: 0 },
      sends: { planned: 3, completed: 2 }, replies: 2, orders: { count: 1, withAmount: 1, amount: '1400.00' },
    });
  });
});

describe('daily reminders', () => {
  test('reach the right person once a day', async () => {
    const staff = await makeUser('STAFF');
    const contact = await makeContact({ agreed: true });
    await db.followUp.create({ data: { contactId: contact.id, dueOn: dayToDate(addDays(TODAY, -1)), assignedToId: staff.id } });
    await db.followUp.create({ data: { contactId: contact.id, dueOn: dayToDate(TODAY), assignedToId: admin.id } });
    const { id } = await campaign();
    await db.campaign.update({ where: { id }, data: { plannedOn: dayToDate(addDays(TODAY, -2)) } });
    await createReminders();
    expect(await createReminders()).toBe(0);
    expect((await listReminders(staff.id)).map((item) => item.title)).toEqual(['Follow-ups: 1 overdue']);
    expect((await listReminders(admin.id)).map((item) => item.title).sort()).toEqual(['Eid is past its planned day', 'Follow-ups: 1 due today']);
  });

  test('old product data reaches people who can update it', async () => {
    await makeProduct({ lastSyncedAt: new Date(Date.now() - 10 * 86_400_000) });
    const staff = await makeUser('STAFF');
    await createReminders();
    expect((await listReminders(admin.id)).map((item) => item.title)).toEqual(['Your product list is 10 days old']);
    expect(await listReminders(staff.id)).toEqual([]);
  });
});

describe('cleaning up', () => {
  test('unfinished uploads are erased after a day', async () => {
    const id = await uploadList(admin, 'CONTACTS', new File(['Phone\n01712345678\n'], 'x.csv'));
    await cleanUp();
    expect((await db.importBatch.findUniqueOrThrow({ where: { id } })).rows).not.toBeNull();
    expect(await cleanUp(new Date(Date.now() + 25 * 3_600_000))).toMatchObject({ previews: 1 });
    expect(await db.importBatch.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'EXPIRED', rows: null });
  });

  test('customer history stays until a limit is set, then goes', async () => {
    const contact = await makeContact({ agreed: true });
    await db.conversation.create({ data: { contactId: contact.id, happenedOn: dayToDate('2025-01-01'), summary: 'Old', outcome: 'ANSWERED' } });
    const { id, tasks } = await campaign();
    await updateTasks(admin, id, [tasks[0]!.id], { status: 'SENT' });
    await db.campaign.update({ where: { id }, data: { completedAt: new Date('2025-01-01') } });
    await db.auditLog.create({ data: { at: new Date('2025-01-01'), userLabel: 'x', action: 'x.y', summary: 'Old' } });
    expect(await cleanUp()).toMatchObject({ conversations: 0, messages: 0, auditEntries: 0 });

    await db.appSettings.update({ where: { id: 1 }, data: { keepConversationsMonths: 12, keepMessagesMonths: 12, keepAuditMonths: 12 } });
    expect(await cleanUp()).toMatchObject({ conversations: 1, messages: 1, auditEntries: 1 });
    expect(await db.campaignTask.findFirst()).toMatchObject({ messageText: '', status: 'SENT' });
    expect(await db.contact.count()).toBe(1);
    expect(await db.auditLog.count({ where: { action: 'retention.run' } })).toBe(1);
  });
});

describe('templates and quick replies', () => {
  test('starters are added once, and all of them are valid', async () => {
    await addStarters(db);
    await addStarters(db);
    const [templates, replies] = [await db.messageTemplate.findMany(), await db.quickReply.findMany()];
    expect(templates).toHaveLength(5);
    for (const template of templates) await saveTemplate(admin, template.id, template);
    for (const reply of replies) await saveQuickReply(admin, reply.id, reply);
  });

  test('unknown variables are refused, and stock is for quick replies only', async () => {
    const input = { name: 'X', category: 'OFFER' as const, body: 'Hi {first_name}' };
    expect((await failure(saveTemplate(admin, null, input))).fields).toHaveProperty('body');
    expect((await failure(saveTemplate(admin, null, { ...input, body: 'We have {stock}' }))).fields).toHaveProperty('body');
    await saveQuickReply(admin, null, { shortcut: 'Stock', topic: 'STOCK', body: 'It is {stock}' });
    expect((await db.quickReply.findFirst())!.shortcut).toBe('/stock');
    expect((await failure(saveQuickReply(admin, null, { shortcut: '/has space', topic: 'STOCK', body: 'x' }))).fields).toHaveProperty('shortcut');
  });
});
