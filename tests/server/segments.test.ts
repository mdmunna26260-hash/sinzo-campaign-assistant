import { beforeEach, describe, expect, test } from 'vitest';
import { addDays, dayToDate } from '@/lib/dates';
import { segmentRulesSchema, type SegmentRules } from '@/lib/segment-rules';
import type { Actor } from '@/server/actor';
import { optOut } from '@/server/consent';
import { countSegment, deleteSegment, listEligible, saveSegment } from '@/server/segments';
import { db, failure, makeContact, makeUser, resetDatabase, TODAY } from '../support/db';

let admin: Actor;
beforeEach(async () => {
  await resetDatabase();
  admin = await makeUser();
});

const rules = (input: object = {}) => segmentRulesSchema.parse(input);
const names = async (input: object | SegmentRules = {}) => (await listEligible(rules(input), TODAY)).map((person) => person.name);
const daysAgo = (days: number) => dayToDate(addDays(TODAY, -days));

describe('who can be messaged', () => {
  test('only people with a recorded yes who have not opted out', async () => {
    await makeContact({ name: 'Agreed', agreed: true });
    await makeContact({ name: 'Never asked' });
    const gone = await makeContact({ name: 'Opted out', agreed: true });
    await optOut(admin, [{ phone: gone.phone, reason: 'ASKED' }], { via: 'MANUAL' });
    expect(await names()).toEqual(['Agreed']);
    expect(await countSegment(rules())).toMatchObject({ matched: 3, eligible: 1, noConsent: 1, optedOut: 1 });
  });

  test('listing people who never agreed does not make them reachable', async () => {
    await makeContact({ name: 'Agreed', agreed: true });
    await makeContact({ name: 'Never asked' });
    for (const consent of ['unknown', 'opted_out'] as const) expect(await names({ consent })).toEqual([]);
    expect(await names({ consent: 'any' })).toEqual(['Agreed']);
    expect(await countSegment(rules({ consent: 'unknown' }))).toMatchObject({ matched: 1, eligible: 0, noConsent: 1 });
  });

  test('the opt-out list wins even if a customer record says otherwise', async () => {
    const contact = await makeContact({ name: 'Agreed', agreed: true });
    // Written straight to the list, so the record still says "agreed".
    await db.suppression.create({ data: { phone: contact.phone, reason: 'ASKED', via: 'MANUAL', optedOutOn: dayToDate(TODAY) } });
    expect(await names()).toEqual([]);
    expect(await countSegment(rules())).toMatchObject({ eligible: 0, optedOut: 1 });
  });
});

describe('filters', () => {
  test('tags: any of, all of, none of, in any letter case', async () => {
    await makeContact({ name: 'A', agreed: true, tags: ['VIP', 'dhaka'] });
    await makeContact({ name: 'B', agreed: true, tags: ['vip'] });
    await makeContact({ name: 'C', agreed: true, tags: ['Dhaka', 'wholesale'] });
    await makeContact({ name: 'D', agreed: true });
    expect(await names({ tagsAny: ['vip'] })).toEqual(['A', 'B']);
    expect(await names({ tagsAny: ['vip', 'dhaka'] })).toEqual(['A', 'B', 'C']);
    expect(await names({ tagsAll: ['VIP', 'Dhaka'] })).toEqual(['A']);
    expect(await names({ tagsNone: ['WHOLESALE'] })).toEqual(['A', 'B', 'D']);
    expect(await names({ tagsAny: ['dhaka'], tagsNone: ['wholesale'] })).toEqual(['A']);
  });

  test('last purchase, counting the edge days', async () => {
    await makeContact({ name: 'Edge', agreed: true, lastPurchaseOn: daysAgo(30) });
    await makeContact({ name: 'Old', agreed: true, lastPurchaseOn: daysAgo(31) });
    await makeContact({ name: 'Unknown', agreed: true });
    expect(await names({ purchase: { kind: 'within', days: 30 } })).toEqual(['Edge']);
    expect(await names({ purchase: { kind: 'not_within', days: 30 } })).toEqual(['Old']);
    expect(await names({ purchase: { kind: 'no_date' } })).toEqual(['Unknown']);
  });

  test('address book, customer type and recent campaigns', async () => {
    await makeContact({ name: 'A', agreed: true, inPhone: true, savedOurNumber: 'YES', segmentLabel: 'Wholesale' });
    const b = await makeContact({ name: 'B', agreed: true, savedOurNumber: 'NO', segmentLabel: 'Retail' });
    const campaign = await db.campaign.create({ data: { name: 'Eid', messageBody: 'Hi', plannedOn: new Date() } });
    await db.campaignTask.create({ data: { campaignId: campaign.id, contactId: b.id, position: 0, messageText: 'Hi', status: 'SENT', sentAt: new Date() } });
    expect(await names({ inPhone: 'yes' })).toEqual(['A']);
    expect(await names({ inPhone: 'no' })).toEqual(['B']);
    expect(await names({ savedOurNumber: 'no' })).toEqual(['B']);
    expect(await names({ labels: ['wholesale'] })).toEqual(['A']);
    expect(await names({ quietDays: 7 })).toEqual(['A']);
    expect(await countSegment(rules())).toMatchObject({ eligible: 2, inPhone: 1, savedYes: 1, savedNo: 1, messagedRecently: 1 });
  });
});

describe('saved segments', () => {
  test('names are unique, and rules are checked', async () => {
    const id = await saveSegment(admin, null, { name: 'VIP', description: '', rules: { tagsAny: ['vip'] } });
    expect((await failure(saveSegment(admin, null, { name: 'vip', description: '', rules: {} }))).fields).toHaveProperty('name');
    await expect(saveSegment(admin, id, { name: 'VIP', description: 'Best', rules: { tagsAny: ['vip'] } })).resolves.toBe(id);
    await expect(saveSegment(admin, null, { name: 'Odd', description: '', rules: { purchase: { kind: 'within', days: -1 } } })).rejects.toThrow();
  });

  test('a segment used by a draft cannot be deleted', async () => {
    const id = await saveSegment(admin, null, { name: 'VIP', description: '', rules: {} });
    const campaign = await db.campaign.create({ data: { name: 'Eid', messageBody: 'Hi', plannedOn: new Date(), segmentId: id } });
    await expect(deleteSegment(admin, id)).rejects.toThrow(/draft/);
    await db.campaign.update({ where: { id: campaign.id }, data: { status: 'COMPLETED' } });
    await deleteSegment(admin, id);
    expect(await db.segment.count()).toBe(0);
  });
});
