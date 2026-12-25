import { beforeEach, describe, expect, test } from 'vitest';
import type { Actor } from '@/server/actor';
import { recordConsent } from '@/server/consent';
import { bulkUpdate, createContact, listContacts, listTagsAndLabels, readContactFilter, selectContacts, updateContact, type ContactFilter } from '@/server/contacts';
import { db, failure, makeContact, makeUser, resetDatabase } from '../support/db';

let admin: Actor;
beforeEach(async () => {
  await resetDatabase();
  admin = await makeUser();
});

const details = { name: 'Rahim', phone: '01711111111', tags: '', segmentLabel: '', lastPurchaseOn: '', notes: '', inPhone: false, savedOurNumber: 'UNKNOWN' as const };
const read = (id: string) => db.contact.findUniqueOrThrow({ where: { id } });

describe('one customer', () => {
  test('is saved with a tidy number, unique tags and no consent', async () => {
    const { id } = await createContact(admin, { ...details, name: '  Rahim   Uddin ', phone: '01711-111 111', tags: 'VIP, vip; Dhaka' });
    expect(await read(id)).toMatchObject({ name: 'Rahim Uddin', phone: '+8801711111111', tags: ['VIP', 'Dhaka'], consentStatus: 'UNKNOWN' });
  });

  test('two customers cannot share a number, however it is typed', async () => {
    await createContact(admin, details);
    expect((await failure(createContact(admin, { ...details, name: 'Karim', phone: '+880 1711 111111' }))).fields).toHaveProperty('phone');
  });

  test('a foreign number is refused, but one that is already here can still be edited', async () => {
    expect((await failure(createContact(admin, { ...details, phone: '+447911123456' }))).message).toContain('another country');
    const abroad = await makeContact({ phone: '+447911123456', name: 'Sadia' });
    await updateContact(admin, abroad.id, { ...details, name: 'Sadia', phone: '+447911123456', notes: 'Lives in London' });
    expect(await read(abroad.id)).toMatchObject({ phone: '+447911123456', notes: 'Lives in London' });
  });
});

describe('finding customers', () => {
  const find = async (filter: ContactFilter) => (await listContacts(filter, 1)).contacts.map((contact) => contact.name).sort();

  test('by name, tag, note and any way of typing a number', async () => {
    await makeContact({ name: 'Rahim Uddin', phone: '+8801711222333', tags: ['VIP'], notes: 'Asked about size 34' });
    await makeContact({ name: 'করিম', phone: '+8801899444555' });
    expect(await find({ q: 'rahim' })).toEqual(['Rahim Uddin']);
    expect(await find({ q: 'করিম' })).toEqual(['করিম']);
    expect(await find({ q: 'size 34' })).toEqual(['Rahim Uddin']);
    for (const typed of ['01711222333', '+880 1711-222333', '8801711222333', '222333', '০১৭১১২২২৩৩৩']) expect(await find({ q: typed }), typed).toEqual(['Rahim Uddin']);
  });

  test('by consent, tag, customer type and whether they are in the phone', async () => {
    await makeContact({ name: 'Agreed', agreed: true, tags: ['VIP'], segmentLabel: 'Retail', inPhone: true });
    await makeContact({ name: 'Unknown', segmentLabel: 'Wholesale' });
    expect(await find({ consent: 'agreed' })).toEqual(['Agreed']);
    expect(await find({ consent: 'unknown' })).toEqual(['Unknown']);
    expect(await find({ tag: 'VIP' })).toEqual(['Agreed']);
    expect(await find({ label: 'Wholesale' })).toEqual(['Unknown']);
    expect(await find({ saved: 'no' })).toEqual(['Unknown']);
  });

  test('tags in use are listed once, most common first', async () => {
    await makeContact({ tags: ['Dhaka', 'VIP'], segmentLabel: 'Retail' });
    await makeContact({ tags: ['dhaka'] });
    expect(await listTagsAndLabels()).toEqual({ tags: ['Dhaka', 'VIP'], labels: ['Retail'] });
  });
});

describe('several customers at once', () => {
  test('tags, phone and saved number change without touching consent', async () => {
    const [first, second] = [await makeContact({ tags: ['VIP'] }), await makeContact()];
    const ids = [first.id, second.id];
    await recordConsent(admin, [first.id], { source: 'Website form', date: '2026-06-01' });

    expect(await bulkUpdate(admin, ids, { kind: 'add-tags', tags: 'vip, Eid' })).toBe(2);
    expect([(await read(first.id)).tags, (await read(second.id)).tags]).toEqual([['VIP', 'Eid'], ['vip', 'Eid']]);
    expect(await bulkUpdate(admin, ids, { kind: 'remove-tag', tag: 'VIP' })).toBe(2);
    await bulkUpdate(admin, ids, { kind: 'in-phone', value: true });
    await bulkUpdate(admin, ids, { kind: 'saved-our-number', value: 'YES' });
    expect(await read(first.id)).toMatchObject({ tags: ['Eid'], inPhone: true, savedOurNumber: 'YES', consentStatus: 'OPTED_IN' });
    expect(await read(second.id)).toMatchObject({ tags: ['Eid'], inPhone: true, savedOurNumber: 'YES', consentStatus: 'UNKNOWN' });
  });

  test('needs someone to change', async () => {
    expect((await failure(bulkUpdate(admin, [], { kind: 'in-phone', value: true }))).message).toContain('at least one');
  });
});

describe('picking customers', () => {
  test('by ticking them, or everyone who matches the filters', async () => {
    const [first] = [await makeContact({ agreed: true }), await makeContact({ agreed: true }), await makeContact()];
    expect((await selectContacts({ ids: [first.id] })).map((contact) => contact.id)).toEqual([first.id]);
    expect(await selectContacts({ filter: { consent: 'agreed' }, expected: 2 })).toHaveLength(2);
  });

  test('stops when the list is no longer what the person saw', async () => {
    await makeContact({ agreed: true });
    expect((await failure(selectContacts({ filter: { consent: 'agreed' }, expected: 5 }))).message).toContain('changed in the meantime');
    expect((await failure(selectContacts({ ids: ['gone'] }))).message).toContain('at least one');
  });

  test('nonsense in the address is ignored', () => {
    expect(readContactFilter({ consent: 'everyone', saved: ['yes', 'no'], q: 'x'.repeat(500) })).toEqual({ q: 'x'.repeat(100), consent: undefined, tag: undefined, label: undefined, saved: 'yes' });
  });
});
