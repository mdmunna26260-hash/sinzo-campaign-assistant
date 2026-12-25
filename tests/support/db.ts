import type { Contact, Prisma } from '@/generated/prisma/client';
import { dayToDate, today } from '@/lib/dates';
import type { Actor } from '@/server/actor';
import { db } from '@/server/db';

export { db };
export const TODAY = today('Asia/Dhaka');

const TABLES = [
  'User', 'Session', 'LoginAttempt', 'Contact', 'ConsentEvent', 'Suppression', 'ImportBatch', 'Product', 'SyncRun', 'Segment', 'MessageTemplate',
  'QuickReply', 'Campaign', 'CampaignProduct', 'CampaignTask', 'BroadcastList', 'FollowUp', 'Conversation', 'Notification', 'AuditLog', 'StoredSecret', 'AppSettings', 'WhatsAppAccount',
];

/** Empties the test database and puts the default settings back. */
export async function resetDatabase(): Promise<void> {
  const [row] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  if (!row!.name.includes('test')) throw new Error('Refusing to empty a database without "test" in its name');
  await db.$executeRawUnsafe(`TRUNCATE ${TABLES.map((table) => `"${table}"`).join(', ')} RESTART IDENTITY CASCADE`);
  await db.appSettings.create({ data: { id: 1 } });
}

export async function makeUser(role: Actor['role'] = 'ADMIN', name = `Test ${role}`): Promise<Actor & { id: string }> {
  const user = await db.user.create({ data: { name, role, email: `${name.toLowerCase().replace(/\W+/g, '.')}@example.com`, passwordHash: 'x' } });
  return { id: user.id, name, role };
}

let next = 0;
/** 0171 followed by a running number, so every customer has a valid one. */
export const phoneNumber = (n = (next += 1)) => `+88017${String(n).padStart(8, '0')}`;

export async function makeContact(data: Partial<Prisma.ContactCreateInput> & { agreed?: boolean } = {}): Promise<Contact> {
  const { agreed, ...rest } = data;
  return db.contact.create({
    data: {
      phone: phoneNumber(),
      ...(agreed ? { consentStatus: 'OPTED_IN', consentSource: 'Website form', consentDate: dayToDate('2026-06-01') } : {}),
      ...rest,
    },
  });
}

export const makeProduct = (data: Partial<Prisma.ProductCreateInput> = {}) =>
  db.product.create({
    data: {
      name: 'Fade Black', price: '1400', availability: 'IN_STOCK', productUrl: 'https://sinzooffcial.com/products/fade-black',
      source: 'ADMIN_EXPORT', lastSyncedAt: new Date(), ...data,
    },
  });

/** The error a promise fails with, for checking its message and fields. */
export async function failure(promise: Promise<unknown>): Promise<Error & { fields?: Record<string, string> }> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error('Expected this to fail, but it worked');
}
