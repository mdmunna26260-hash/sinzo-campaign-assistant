import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { Availability, ConversationOutcome, TaskStatus } from '../src/generated/prisma/client';
import { addDays, dayToDate, startOfDay, today } from '../src/lib/dates';
import { renderMessage } from '../src/lib/message';
import type { Actor } from '../src/server/actor';
import { saveCampaign, startCampaign } from '../src/server/campaigns';
import { optOut } from '../src/server/consent';
import { hashPassword, randomToken } from '../src/server/crypto';
import { db } from '../src/server/db';
import { createFollowUp } from '../src/server/follow-ups';
import { toPicked } from '../src/server/products';
import { createReminders } from '../src/server/reminders';
import { saveSegment } from '../src/server/segments';
import { updateTasks } from '../src/server/tasks';
import { addStarters } from '../src/server/templates';

/**
 * Fills an empty database with made-up customers, products and campaigns, for
 * trying the app out. Every number starts with 011, which no operator uses.
 */
const NAMES = [
  'Nusrat Jahan', 'Tanvir Ahmed', 'Sadia Islam', 'Mehedi Hasan', 'Farhana Akter', 'Rakib Hossain', 'Tasnim Rahman', 'Imran Kabir', 'Sharmin Sultana', 'Arif Chowdhury',
  'Jannatul Ferdous', 'Sabbir Khan', 'Maliha Tabassum', 'Naimur Rahman', 'Afsana Mimi', 'Shahriar Alam', 'Rumana Haque', 'Fahim Muntasir', 'Lamia Karim', 'Zahid Hasan',
  'Tania Rahman', 'Ashraful Islam', 'Mim Akter', 'Rifat Mahmud', 'Sumaiya Binte Ali', 'Nayeem Uddin', 'Israt Jahan', 'Kamrul Hasan', 'Priya Das', 'Joy Barua',
  'মাহমুদা খাতুন', 'আব্দুল করিম', 'Anika Tahsin', 'Towhid Rahman', 'Nabila Haque', 'Shuvo Saha', 'Rezaul Karim', 'Samia Chowdhury', 'Adnan Sami', 'Moumita Roy',
  'Hasib Ullah', 'Sanjida Akter', 'Tawsif Islam', 'Ritu Moni', 'Asif Iqbal', 'Fariha Noor', 'Jubayer Hossain', 'Tamanna Yasmin', 'Shakil Mia', 'Orpita Sen',
  'Mahfuz Anam', 'Rehnuma Tarin', 'Saiful Azam', 'Dilruba Yasmin', 'Emon Talukder', 'Shirin Akhter', null, 'Wasif Zaman', null, 'Nafisa Anjum',
];
const PRODUCTS: { name: string; price: string; before?: string; category: string; stock: Availability; days?: number }[] = [
  { name: 'Black straight jeans', price: '1400', category: 'Straight fit', stock: 'IN_STOCK' },
  { name: 'Washed blue baggy jeans', price: '1550', before: '1800', category: 'Baggy fit', stock: 'IN_STOCK' },
  { name: 'Light grey wide leg', price: '1600', category: 'Wide leg', stock: 'IN_STOCK' },
  { name: 'White baggy jeans', price: '1550', category: 'Baggy fit', stock: 'OUT_OF_STOCK' },
  { name: 'Dark indigo straight jeans', price: '1450', category: 'Straight fit', stock: 'IN_STOCK' },
  { name: 'Stone wash cargo', price: '1750', category: 'Cargo', stock: 'PREORDER' },
  { name: 'Charcoal relaxed denim', price: '1500', before: '1700', category: 'Relaxed fit', stock: 'IN_STOCK' },
  { name: 'Denim jacket', price: '2200', category: 'Jackets', stock: 'IN_STOCK', days: 9 },
];
const SOURCES = ['Website form', 'Checkout checkbox', 'WhatsApp message', 'Facebook or Instagram message', 'In-store sign-up'];

/** The same "random" choices every time. */
function dice(seed: number) {
  let state = seed;
  return (sides: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * sides);
  };
}

async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const { values } = parseArgs({ options: { password: { type: 'string' } } });
  const settings = await db.appSettings.findUniqueOrThrow({ where: { id: 1 } });
  if ((await db.contact.count()) + (await db.campaign.count()) + (await db.product.count()) > 0) {
    throw new Error('This database already holds customers, products or campaigns. Demo data only goes into an empty one.');
  }
  const now = today(settings.timezone);
  const roll = dice(20261222);
  const at = (daysAgo: number, hour = 11) => new Date(startOfDay(addDays(now, -daysAgo), settings.timezone).getTime() + hour * 3_600_000 + roll(3_000_000));

  await db.appSettings.update({ where: { id: 1 }, data: { demoData: true } });
  await addStarters(db);

  const password = values.password ?? randomToken().replace(/[^A-Za-z0-9]/g, '').slice(0, 16);
  const passwordHash = await hashPassword(password);
  const person = async (name: string, email: string, role: Actor['role']): Promise<Actor & { id: string }> => {
    const user = await db.user.upsert({ where: { email }, create: { name, email, role, passwordHash }, update: { passwordHash, role, isActive: true } });
    return { id: user.id, name, role };
  };
  const owner = await person('Demo owner', 'owner@demo.example', 'ADMIN');
  const staff = await person('Demo staff', 'staff@demo.example', 'STAFF');

  // ---------------------------------------------------------- customers ---
  for (const [index, name] of NAMES.entries()) {
    const agreed = index % 5 !== 4;
    const agreedOn = addDays(now, -(20 + roll(200)));
    const source = SOURCES[roll(SOURCES.length)]!;
    await db.contact.create({
      data: {
        phone: `+88011${String(20_000_000 + index * 137_911).padStart(8, '0')}`,
        name,
        tags: [index % 7 === 0 && 'VIP', ['Dhaka', 'Dhaka', 'Chattogram', 'Sylhet'][roll(4)], index % 4 === 0 && 'Baggy fit'].filter((tag): tag is string => Boolean(tag)),
        segmentLabel: index % 11 === 0 ? 'Wholesale' : 'Retail',
        lastPurchaseOn: roll(4) === 0 ? null : dayToDate(addDays(now, -roll(240))),
        notes: index === 0 ? 'Prefers size 28. Ask before calling.' : null,
        inPhone: roll(10) < 6,
        savedOurNumber: (['UNKNOWN', 'UNKNOWN', 'YES', 'YES', 'NO'] as const)[roll(5)]!,
        createdAt: at(1 + roll(80)),
        ...(agreed
          ? {
              consentStatus: 'OPTED_IN', consentSource: source, consentDate: dayToDate(agreedOn),
              consentEvents: { create: { status: 'OPTED_IN', source, occurredOn: dayToDate(agreedOn), evidence: `Demo list, row ${index + 2}`, via: 'IMPORT', recordedById: owner.id } },
            }
          : {}),
      },
    });
  }

  // ----------------------------------------------------------- products ---
  for (const { name, price, before, category, stock, days } of PRODUCTS) {
    await db.product.create({
      data: {
        name: `${name} (sample)`, messageName: name, price, compareAtPrice: before, category, availability: stock, source: 'MOCK',
        sku: `DEMO-${name.split(' ').map((word) => word[0]!.toUpperCase()).join('')}`,
        description: 'A made-up product, for trying the app out.',
        productUrl: `https://example.com/products/${name.toLowerCase().replace(/ /g, '-')}`, lastSyncedAt: at(days ?? 0, 0),
      },
    });
  }
  const products = await db.product.findMany({ orderBy: { createdAt: 'asc' } });

  // ----------------------------------------------------------- segments ---
  const segment = (name: string, description: string, rules: object) => saveSegment(owner, null, { name, description, rules });
  const everyone = await segment('Everyone who agreed', 'The widest group. Use it sparingly.', {});
  const baggy = await segment('Baggy fit fans', 'Bought or asked about baggy jeans', { tagsAny: ['Baggy fit'] });
  const recent = await segment('Bought in the last 3 months', '', { purchase: { kind: 'within', days: 90 } });
  await segment('VIP customers', 'First to hear about new styles', { tagsAny: ['VIP'] });

  // ---------------------------------------------------------- campaigns ---
  const text = async (name: string) => (await db.messageTemplate.findFirstOrThrow({ where: { name } })).body;
  const base = { templateId: null, ownerId: owner.id, followUpDays: 3, notes: '' };

  // One that ended two weeks ago, written straight to the database so its dates lie in the past.
  const offer = await text('Offer on one product');
  const past = await db.campaign.create({
    data: {
      name: 'Winter offer on straight jeans', status: 'COMPLETED', mode: 'ONE_BY_ONE', segmentId: recent, messageBodyB: null, messageBody: offer, plannedOn: dayToDate(addDays(now, -16)), ownerId: owner.id,
      followUpDays: 3, startedAt: at(16), completedAt: at(14), createdById: owner.id, createdAt: at(17), products: { create: { productId: products[0]!.id } },
    },
  });
  const buyers = await db.contact.findMany({ where: { consentStatus: 'OPTED_IN', lastPurchaseOn: { gte: dayToDate(addDays(now, -90)) } }, orderBy: { name: 'asc' }, take: 22 });
  const outcomes: TaskStatus[] = ['ORDERED', 'REPLIED', 'SENT', 'SENT', 'DELIVERED', 'REPLIED', 'SENT', 'SENT', 'ORDERED', 'SENT', 'FAILED', 'DELIVERED', 'SENT', 'REPLIED', 'SENT', 'SENT', 'ORDERED', 'SENT', 'SENT', 'DELIVERED', 'REPLIED', 'SENT'];
  const picked = toPicked(products[0]!, settings.timezone);
  for (const [position, contact] of buyers.entries()) {
    const status = outcomes[position]!;
    await db.campaignTask.create({
      data: {
        campaignId: past.id, contactId: contact.id, position, status, sentAt: status === 'FAILED' ? null : at(16 - (position % 2)), statusAt: at(14),
        messageText: renderMessage(offer, { name: contact.name, nameFallback: settings.nameFallback, products: [picked] }).text,
        ...(status === 'ORDERED' ? { orderAmount: '1400', orderRef: `D-10${20 + position}` } : {}), ...(status === 'FAILED' ? { failureNote: 'Not on WhatsApp' } : {}),
      },
    });
  }

  const running = await saveCampaign(owner, null, {
    ...base, name: 'New baggy jeans', segmentId: baggy, mode: 'ONE_BY_ONE', messageBodyB: null, messageBody: await text('Offer on one product'), productIds: [products[1]!.id], mediaUrls: [], plannedOn: addDays(now, -1),
  });
  await startCampaign(owner, running);
  const tasks = await db.campaignTask.findMany({ where: { campaignId: running }, orderBy: { position: 'asc' }, select: { id: true } });
  await updateTasks(owner, running, tasks.slice(0, 5).map((task) => task.id), { status: 'SENT' });
  await updateTasks(owner, running, [tasks[1]!.id], { status: 'REPLIED' });

  const broadcast = await saveCampaign(owner, null, {
    ...base, name: 'New Year arrivals', segmentId: everyone, mode: 'BROADCAST', messageBodyB: null, messageBody: await text('New arrival, for broadcasts'), productIds: [products[2]!.id], mediaUrls: [], plannedOn: now,
  });
  await startCampaign(owner, broadcast);

  await saveCampaign(owner, null, {
    ...base, name: 'White baggy jeans are back', segmentId: baggy, mode: 'ONE_BY_ONE', messageBodyB: null, messageBody: await text('Reminder about a product'), productIds: [products[3]!.id], mediaUrls: [], plannedOn: addDays(now, 4),
  });

  // ------------------------------------------------ logbook, reminders ---
  const talks: [number, number, ConversationOutcome, string][] = [
    [0, 0, 'INTERESTED', 'Asked if the baggy jeans come in size 28. Told her yes.'],
    [1, 1, 'ANSWERED', 'Wanted to know the delivery time to Uttara.'],
    [2, 1, 'COMPLAINT', 'The jeans she got are one size too small. Arranged an exchange.'],
    [3, 2, 'ORDERED', 'Ordered the dark indigo straight jeans, size 32.'],
    [5, 3, 'ANSWERED', 'Asked about the price of the denim jacket.'],
    [6, 5, 'INTERESTED', 'Waiting for the white baggy jeans to come back.'],
    [7, 6, 'NO_ACTION', 'Said thank you for the last order.'],
  ];
  const people = await db.contact.findMany({ orderBy: { phone: 'asc' }, take: 10 });
  for (const [index, daysAgo, outcome, summary] of talks) {
    await db.conversation.create({ data: { contactId: people[index]!.id, happenedOn: dayToDate(addDays(now, -daysAgo)), summary, outcome, loggedById: index % 2 ? staff.id : owner.id, createdAt: at(daysAgo, 0) } });
  }
  await createFollowUp(owner, { contactId: people[6]!.id, dueOn: now, note: 'Tell her when the white baggy jeans are back' });
  await createFollowUp(owner, { contactId: people[2]!.id, dueOn: addDays(now, 2), note: 'Did the exchange arrive?' });
  const late = await db.followUp.create({ data: { contactId: people[0]!.id, dueOn: dayToDate(addDays(now, -2)), note: 'Send a photo of the size chart', assignedToId: owner.id, createdById: owner.id, createdAt: at(4) } });
  await db.followUp.create({ data: { contactId: people[5]!.id, dueOn: late.dueOn, note: 'Ask if the jacket is still of interest', assignedToId: owner.id, createdById: owner.id, createdAt: at(4) } });

  // ------------------------------------------------------------ opt-outs ---
  const leaving = await db.contact.findMany({ where: { consentStatus: 'OPTED_IN', tags: { has: 'Sylhet' } }, take: 3, orderBy: { phone: 'asc' } });
  await optOut(staff, [
    { phone: leaving[0]!.phone, reason: 'KEYWORD', keyword: 'stop', date: addDays(now, -9) },
    { phone: leaving[1]!.phone, reason: 'ASKED', note: 'Asked on the phone', date: addDays(now, -6) },
    { phone: leaving[2]!.phone, reason: 'BLOCKED', date: addDays(now, -2) },
    { phone: '+8801199000123', reason: 'KEYWORD', keyword: 'unsubscribe', date: addDays(now, -30) },
  ], { via: 'MANUAL' });

  await createReminders();
  console.log(`\nDemo data is in place.\n\n  Admin   owner@demo.example\n  Staff   staff@demo.example\n  Password for both: ${password}\n`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
