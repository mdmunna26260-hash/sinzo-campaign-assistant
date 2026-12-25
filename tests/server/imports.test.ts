import { beforeEach, describe, expect, test } from 'vitest';
import type { ImportKind } from '@/generated/prisma/client';
import { dateToDay } from '@/lib/dates';
import type { Actor } from '@/server/actor';
import { optOut } from '@/server/consent';
import { toExcel } from '@/server/files/spreadsheet';
import { cancelBatch, commitContacts, commitOptOuts, getBatch, previewContacts, previewOptOuts, saveChoices, uploadList } from '@/server/imports';
import { db, failure, makeContact, makeUser, resetDatabase, TODAY } from '../support/db';

let admin: Actor;
beforeEach(async () => {
  await resetDatabase();
  admin = await makeUser();
});

const file = (text: string | Buffer, name = 'customers.csv') => new File([typeof text === 'string' ? text : new Uint8Array(text)], name);
const upload = (text: string | Buffer, kind: ImportKind = 'CONTACTS') => uploadList(admin, kind, file(text));
const batchOf = async (id: string) => (await getBatch('CONTACTS', id))!;
const byPhone = (phone: string) => db.contact.findUnique({ where: { phone }, include: { consentEvents: true } });

/** Uploads a customer list, changes the options, and imports it. */
async function importCustomers(text: string | Buffer, options: Record<string, unknown> = {}) {
  const id = await upload(text);
  const batch = await batchOf(id);
  await saveChoices('CONTACTS', id, { ...(batch.choices as object), ...options });
  return { id, totals: await commitContacts(admin, id) };
}

describe('a customer list', () => {
  test('the preview changes nothing, and the import does exactly what it showed', async () => {
    const id = await upload('Name,Phone,Tags\nRahim,01712345678,"vip, dhaka"\nRahim,+8801712345678,\nKarim,123,\nPriya,+919876543210,\n');
    const preview = await previewContacts(await batchOf(id));
    expect(preview.plan.map((row) => row.outcome)).toEqual(['create', 'duplicate', 'invalid', 'foreign']);
    expect(await db.contact.count()).toBe(0);

    expect(await commitContacts(admin, id)).toEqual(preview.totals);
    expect(await db.contact.findMany()).toMatchObject([{ name: 'Rahim', phone: '+8801712345678', tags: ['vip', 'dhaka'], consentStatus: 'UNKNOWN' }]);
  });

  test('the uploaded rows are erased afterwards, and importing twice is refused', async () => {
    const { id } = await importCustomers('Phone\n01712345678\n');
    expect(await batchOf(id)).toMatchObject({ status: 'COMMITTED', rows: null });
    expect((await failure(commitContacts(admin, id))).message).toMatch(/already finished/);
    expect(await db.auditLog.count({ where: { action: 'contacts.import' } })).toBe(1);
  });

  test('a cancelled upload is erased and cannot be imported', async () => {
    const id = await upload('Phone\n01712345678\n');
    await cancelBatch('CONTACTS', id);
    expect(await batchOf(id)).toMatchObject({ status: 'CANCELLED', rows: null });
    await expect(commitContacts(admin, id)).rejects.toThrow();
    expect(await db.contact.count()).toBe(0);
  });

  test('two people pressing Import at once import it once', async () => {
    const id = await upload('Phone\n01712345678\n01812345678\n');
    const results = await Promise.allSettled([commitContacts(admin, id), commitContacts(admin, id)]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await db.contact.count()).toBe(2);
  });

  test('Excel files work, with row numbers as shown in Excel', async () => {
    const xlsx = await toExcel([{ name: 'Sheet', rows: [['নাম', 'মোবাইল'], ['রহিম', '01712345678'], [null, null], ['করিম', 1812345678], ['ভুল', '12']] }]);
    const id = await upload(xlsx);
    const { plan } = await previewContacts(await batchOf(id));
    expect(plan.map((row) => [row.row, row.outcome, row.phone])).toEqual([
      [2, 'create', '+8801712345678'], [4, 'create', '+8801812345678'], [5, 'invalid', null],
    ]);
  });

  test('a bare list of numbers has no header, so its first row is a customer', async () => {
    const id = await upload('01712345678\n01812345678\n');
    const { plan } = await previewContacts(await batchOf(id));
    expect(plan.map((row) => [row.row, row.phone])).toEqual([[1, '+8801712345678'], [2, '+8801812345678']]);
  });

  test('customers already here keep their details and gain what was missing', async () => {
    const rahim = await makeContact({ phone: '+8801712345678', name: 'Rahim', tags: ['VIP'] });
    const { totals } = await importCustomers('Name,Phone,Tags,Notes,Last order\nRahim Uddin,01712345678,"vip, dhaka",Likes denim,2026-11-20\n');
    expect(totals).toMatchObject({ create: 0, update: 1 });
    const after = await db.contact.findUniqueOrThrow({ where: { id: rahim.id } });
    expect(after).toMatchObject({ name: 'Rahim', tags: ['VIP', 'dhaka'], notes: 'Likes denim' });
    expect(dateToDay(after.lastPurchaseOn!)).toBe('2026-11-20');
  });

  test('a file with nothing new says so and can still be fixed', async () => {
    await makeContact({ phone: '+8801712345678' });
    const id = await upload('Phone\n01712345678\n');
    expect((await failure(commitContacts(admin, id))).message).toMatch(/nothing to import/);
    expect((await batchOf(id)).status).toBe('PREVIEW');
  });
});

describe('consent in a customer list', () => {
  test('importing a number is not a yes', async () => {
    await importCustomers('Name,Phone,Last purchase\nRahim,01712345678,2026-11-01\n');
    expect(await byPhone('+8801712345678')).toMatchObject({ consentStatus: 'UNKNOWN', consentEvents: [] });
  });

  test('a yes with a source and a date is recorded with its history', async () => {
    const { id } = await importCustomers('Phone,Consent,Consent source,Consent date\n01712345678,yes,Website form,05/06/2026\n');
    const contact = await byPhone('+8801712345678');
    expect(contact).toMatchObject({ consentStatus: 'OPTED_IN', consentSource: 'Website form', consentEvents: [{ status: 'OPTED_IN', via: 'IMPORT', importBatchId: id, evidence: 'Import, row 2' }] });
    expect(dateToDay(contact!.consentDate!)).toBe('2026-06-05');
  });

  test('one source and date can cover the whole file', async () => {
    await importCustomers('Phone\n01712345678\n01812345678\n', { consent: { source: 'Website form', date: '2026-06-01', evidence: 'Google Form responses' } });
    expect(await db.contact.count({ where: { consentStatus: 'OPTED_IN' } })).toBe(2);
    expect(await db.consentEvent.count({ where: { evidence: 'Google Form responses' } })).toBe(2);
  });

  test('an old order is refused as proof, for the whole file and for single rows', async () => {
    const id = await upload('Phone\n01712345678\n');
    const { choices } = await batchOf(id);
    const error = await failure(saveChoices('CONTACTS', id, { ...(choices as object), consent: { source: 'Old customers', date: '2026-06-01' } }));
    expect(error.message).toMatch(/not a yes/);

    await importCustomers('Phone,Consent,Consent source,Consent date\n01812345678,yes,past order,2026-06-01\n');
    expect((await byPhone('+8801812345678'))!.consentStatus).toBe('UNKNOWN');
  });

  test('someone who opted out stays out, whatever the file says', async () => {
    const rahim = await makeContact({ phone: '+8801712345678', agreed: true });
    await optOut(admin, [{ phone: rahim.phone, reason: 'ASKED' }, { phone: '+8801812345678', reason: 'ASKED' }], { via: 'MANUAL' });
    await importCustomers('Phone,Name\n01712345678,Rahim\n01812345678,Karim\n01912345678,Selim\n', { consent: { source: 'Website form', date: TODAY, evidence: null } });
    const statuses = await db.contact.findMany({ orderBy: { phone: 'asc' }, select: { name: true, consentStatus: true } });
    expect(statuses).toEqual([
      { name: 'Rahim', consentStatus: 'OPTED_OUT' }, { name: 'Karim', consentStatus: 'OPTED_OUT' }, { name: 'Selim', consentStatus: 'OPTED_IN' },
    ]);
  });

  test('an opt-out in the file goes on the opt-out list', async () => {
    const rahim = await makeContact({ phone: '+8801712345678', agreed: true });
    await importCustomers('Phone,Consent\n01712345678,unsubscribed\n01812345678,STOP\n');
    expect(await db.suppression.count()).toBe(2);
    expect((await db.contact.findUniqueOrThrow({ where: { id: rahim.id } })).consentStatus).toBe('OPTED_OUT');
    expect((await byPhone('+8801812345678'))!.consentStatus).toBe('OPTED_OUT');
  });
});

describe('an opt-out list', () => {
  test('adds every readable number, with what they wrote and when', async () => {
    const rahim = await makeContact({ phone: '+8801712345678', agreed: true });
    const id = await upload('Number,Message,Date\n01712345678,please STOP,2026-12-01\n01812345678,no thanks,\n01712345678,stop,\n999,stop,\n', 'OPT_OUTS');
    const { plan } = await previewOptOuts((await getBatch('OPT_OUTS', id))!);
    expect(plan.map((row) => row.outcome)).toEqual(['add', 'add', 'duplicate', 'invalid']);

    expect(await commitOptOuts(admin, id)).toMatchObject({ added: 2 });
    const entry = await db.suppression.findUniqueOrThrow({ where: { phone: rahim.phone } });
    expect(entry).toMatchObject({ reason: 'KEYWORD', keyword: 'stop', via: 'IMPORT' });
    expect(dateToDay(entry.optedOutOn)).toBe('2026-12-01');
    expect((await db.contact.findUniqueOrThrow({ where: { id: rahim.id } })).consentStatus).toBe('OPTED_OUT');
  });
});

describe('files that cannot be used', () => {
  test.each([
    ['empty', Buffer.alloc(0), /Pick a file/],
    ['only a header', Buffer.from('Name,Phone\n'), /no rows/],
    ['a picture', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]), /not a CSV or Excel/],
    ['an old .xls', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2]), /old .xls/],
    ['a broken .xlsx', Buffer.from('PK\u0003\u0004 not really a zip'), /damaged|could not be read/],
    ['too large', Buffer.alloc(5 * 1024 * 1024 + 1, 65), /5 MB/],
  ])('%s', async (_, bytes, message) => {
    expect((await failure(upload(bytes))).message).toMatch(message);
    expect(await db.importBatch.count()).toBe(0);
  });
});

test('5,000 rows are imported in one go', async () => {
  const rows = Array.from({ length: 5000 }, (_, i) => `Customer ${i},017${String(10_000_000 + i)},yes,Website form,2026-06-01`);
  const { totals } = await importCustomers(`Name,Phone,Consent,Consent source,Consent date\n${rows.join('\n')}\n`);
  expect(totals).toMatchObject({ create: 5000, agreed: 5000 });
  expect(await db.consentEvent.count()).toBe(5000);
}, 60_000);
