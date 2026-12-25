import { beforeEach, describe, expect, test } from 'vitest';
import { changePassword, checkSignIn, createUser, resetPassword, updateUser } from '@/server/auth';
import type { Actor } from '@/server/actor';
import { decryptSecret, encryptSecret, hashPassword, verifyPassword } from '@/server/crypto';
import { parseEnv } from '@/server/env';
import { describeError } from '@/server/log';
import { hasFeedToken, saveFeed, saveSettings } from '@/server/settings';
import { db, failure, makeUser, resetDatabase } from '../support/db';

let admin: Actor & { id: string };
beforeEach(async () => {
  await resetDatabase();
  admin = await makeUser();
});

const PASSWORD = 'correct horse battery';
async function person(role: Actor['role'] = 'STAFF', email = 'rina@example.com') {
  const { id, password } = await createUser(admin, { name: 'Rina', email, role });
  return { id, password, email };
}

describe('signing in', () => {
  test('works with the right password, in any letter case of the email', async () => {
    const { email, password } = await person();
    expect(await checkSignIn(` ${email.toUpperCase()} `, password, '1.1.1.1')).toMatchObject({ email, mustChangePassword: true });
    expect(await db.auditLog.count({ where: { action: 'auth.sign_in' } })).toBe(1);
  });

  test('says the same for a wrong password, an unknown email and a turned-off account', async () => {
    const { id, email, password } = await person();
    const wrong = await failure(checkSignIn(email, 'nope', '1.1.1.1'));
    const unknown = await failure(checkSignIn('nobody@example.com', 'nope', '1.1.1.1'));
    await updateUser(admin, id, { name: 'Rina', email, role: 'STAFF', isActive: false });
    const off = await failure(checkSignIn(email, password, '1.1.1.1'));
    expect(new Set([wrong.message, unknown.message, off.message])).toEqual(new Set(['Wrong email or password.']));
  });

  test('five wrong passwords lock that email from that place, but not from elsewhere', async () => {
    const { email, password } = await person();
    for (let attempt = 0; attempt < 5; attempt += 1) await failure(checkSignIn(email, 'nope', '1.1.1.1'));
    expect((await failure(checkSignIn(email, password, '1.1.1.1'))).message).toMatch(/Too many/);
    await expect(checkSignIn(email, password, '2.2.2.2')).resolves.toBeTruthy();
    // Old attempts stop counting.
    await db.loginAttempt.updateMany({ data: { at: new Date(Date.now() - 16 * 60_000) } });
    await expect(checkSignIn(email, password, '1.1.1.1')).resolves.toBeTruthy();
  }, 40_000);

  test('attempts are stored without the email or the address', async () => {
    await failure(checkSignIn('nobody@example.com', 'nope', '1.1.1.1'));
    const stored = JSON.stringify(await db.loginAttempt.findMany());
    expect(stored).not.toMatch(/nobody|1\.1\.1\.1/);
  });
});

describe('passwords', () => {
  test('are stored as salted hashes', async () => {
    const [one, two] = [await hashPassword(PASSWORD), await hashPassword(PASSWORD)];
    expect(one).not.toBe(two);
    expect(one).not.toContain(PASSWORD);
    expect(await verifyPassword(PASSWORD, one)).toBe(true);
    expect(await verifyPassword('other', one)).toBe(false);
    expect(await verifyPassword(PASSWORD, 'broken')).toBe(false);
  });

  test('changing one signs out every other device', async () => {
    const { id, password } = await person();
    for (const name of ['this', 'other']) await db.session.create({ data: { id: name, userId: id, expiresAt: new Date(Date.now() + 1e6) } });
    const rina = { id, name: 'Rina', role: 'STAFF' as const, sessionId: 'this' };
    expect((await failure(changePassword(rina, 'wrong', PASSWORD))).fields).toHaveProperty('current');
    for (const weak of ['short', 'aaaaaaaaaaaaaaa', 'sinzo-password', 'rina-123456-rina']) {
      expect((await failure(changePassword(rina, password, weak))).fields, weak).toHaveProperty('password');
    }
    await changePassword(rina, password, PASSWORD);
    expect((await db.session.findMany()).map((session) => session.id)).toEqual(['this']);
    expect((await db.user.findUniqueOrThrow({ where: { id } })).mustChangePassword).toBe(false);
  }, 40_000);

  test('a reset gives a temporary one and signs the person out', async () => {
    const { id, email } = await person();
    await db.session.create({ data: { id: 'x', userId: id, expiresAt: new Date(Date.now() + 1e6) } });
    const password = await resetPassword(admin, id);
    expect(password).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
    expect(await db.session.count()).toBe(0);
    expect(await checkSignIn(email, password, '1.1.1.1')).toMatchObject({ mustChangePassword: true });
  });
});

describe('people', () => {
  test('the last admin cannot be removed, demoted or turned off', async () => {
    const other = await person('ADMIN');
    const helper: Actor = { id: other.id, name: 'Rina', role: 'ADMIN' };
    const asAdmin = { name: 'Test ADMIN', email: 'test.admin@example.com', role: 'ADMIN' as const, isActive: true };
    await updateUser(helper, admin.id, { ...asAdmin, role: 'STAFF' });
    expect((await failure(updateUser(admin, other.id, { name: 'Rina', email: other.email, role: 'STAFF', isActive: true }))).message).toMatch(/only admin/);
    expect((await failure(updateUser(helper, other.id, { name: 'Rina', email: other.email, role: 'ADMIN', isActive: false }))).message).toMatch(/your own/);
  });

  test('two admins cannot demote each other at the same moment', async () => {
    const other = await person('ADMIN');
    const demote = (id: string, email: string) => updateUser(admin, id, { name: 'X', email, role: 'STAFF', isActive: true });
    const results = await Promise.allSettled([demote(admin.id, 'test.admin@example.com'), demote(other.id, other.email)]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await db.user.count({ where: { role: 'ADMIN', isActive: true } })).toBe(1);
  });

  test('one email, one account', async () => {
    await person();
    expect((await failure(createUser(admin, { name: 'Copy', email: 'RINA@example.com', role: 'STAFF' }))).fields).toHaveProperty('email');
  });
});

describe('stored credentials', () => {
  test('are encrypted, and tampering is noticed', () => {
    const stored = encryptSecret('feed-token');
    expect(stored).not.toContain('feed-token');
    expect(decryptSecret(stored)).toBe('feed-token');
    const broken = stored.slice(0, -3) + (stored.endsWith('AAA') ? 'BBB' : 'AAA');
    expect(() => decryptSecret(broken)).toThrow();
  });

  const feed = { feedEnabled: true, feedUrl: 'https://shop.example.com/feed.csv', feedEveryHours: 6, token: '', removeToken: false };
  test('a feed token is saved encrypted and forgotten when the feed moves to another site', async () => {
    await saveFeed(admin, { ...feed, token: 'secret-token' });
    expect((await db.storedSecret.findFirstOrThrow()).ciphertext).not.toContain('secret-token');
    await saveFeed(admin, { ...feed, feedUrl: 'https://shop.example.com/other.csv' });
    expect(await hasFeedToken()).toBe(true);
    await saveFeed(admin, { ...feed, feedUrl: 'https://elsewhere.example.com/feed.csv' });
    expect(await hasFeedToken()).toBe(false);
    expect(JSON.stringify(await db.auditLog.findMany())).not.toContain('secret-token');
  });

  test('a feed must use https', async () => {
    expect((await failure(saveFeed(admin, { ...feed, feedUrl: 'http://shop.example.com/feed.csv' }))).fields).toHaveProperty('feedUrl');
  });
});

describe('settings', () => {
  test('are checked, and changes are logged', async () => {
    const pace = { autoSendDelaySeconds: 30, autoSendDailyCap: 60 };
    await expect(saveSettings(admin, 'sending', { followUpDays: 5, broadcastListSize: 300, monthlyBroadcastLimit: '', openChatLinks: false, ...pace })).rejects.toThrow();
    await saveSettings(admin, 'sending', { followUpDays: '5', broadcastListSize: '200', monthlyBroadcastLimit: '', openChatLinks: true, autoSendDelaySeconds: '30', autoSendDailyCap: '60' });
    expect(await db.appSettings.findFirst()).toMatchObject({ followUpDays: 5, broadcastListSize: 200, monthlyBroadcastLimit: null, openChatLinks: true, autoSendDelaySeconds: 30, autoSendDailyCap: 60 });
    expect(await db.auditLog.findFirst({ where: { action: 'settings.update' } })).toMatchObject({ meta: { changes: expect.arrayContaining([{ setting: 'broadcastListSize', from: '256', to: '200' }]) } });
  });

  test('auto-send cannot be set to a pace WhatsApp punishes', async () => {
    const base = { followUpDays: 3, broadcastListSize: 100, monthlyBroadcastLimit: '', openChatLinks: false };
    await expect(saveSettings(admin, 'sending', { ...base, autoSendDelaySeconds: 5, autoSendDailyCap: 200 })).rejects.toThrow(/Between 10 and 600/);
    await expect(saveSettings(admin, 'sending', { ...base, autoSendDelaySeconds: 60, autoSendDailyCap: 5000 })).rejects.toThrow(/Between 1 and 1000/);
  });

  test('missing or weak secrets stop the app with a clear message', () => {
    expect(() => parseEnv({ DATABASE_URL: 'x' })).toThrow(/APP_SECRET is missing/);
    expect(() => parseEnv({ DATABASE_URL: 'x', APP_SECRET: 'short' })).toThrow(/at least 32/);
  });
});

test('error logs hold no customer data', () => {
  const error = Object.assign(new Error('Failing row contains (+8801712345678, Rahim)'), { code: '23514' });
  const logged = JSON.stringify(describeError(error));
  expect(logged).toContain('23514');
  expect(logged).not.toMatch(/Rahim|\+880/);
});
