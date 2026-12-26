import { z } from 'zod';
import type { AppSettings, Prisma } from '@/generated/prisma/client';
import { today, type Day } from '@/lib/dates';
import { clean } from '@/lib/text';
import type { Actor } from './actor';
import { audit } from './audit';
import { encryptSecret } from './crypto';
import { db, type Tx } from './db';
import { UserError } from './errors';

export const FEED_TOKEN_KEY = 'product-feed-token';

export async function getSettings(client: Tx = db): Promise<AppSettings> {
  return client.appSettings.findUniqueOrThrow({ where: { id: 1 } });
}

export async function getToday(client: Tx = db): Promise<Day> {
  return today((await getSettings(client)).timezone);
}

const between = (min: number, max: number) => z.coerce.number({ error: `Between ${min} and ${max}` }).int(`Between ${min} and ${max}`).min(min, `Between ${min} and ${max}`).max(max, `Between ${min} and ${max}`);
/** An empty field means "no limit" or "keep forever". */
const optionalBetween = (min: number, max: number) => z.preprocess((value) => (value === '' || value === undefined ? null : value), between(min, max).nullable());

const SECTIONS = {
  customers: z.object({
    allowForeignNumbers: z.boolean(),
    nameFallback: z.string().trim().min(1, 'Enter a word, such as "there"').max(30),
    optOutKeywords: z.array(z.string().trim().min(2).max(40)).min(1, 'Keep at least one word').max(40),
  }),
  sending: z.object({
    followUpDays: between(1, 60),
    broadcastListSize: between(1, 256),
    monthlyBroadcastLimit: optionalBetween(1, 10_000),
    openChatLinks: z.boolean(),
    activeSendWindowStart: between(0, 23),
    activeSendWindowEnd: between(0, 24),
    // Auto-send: WhatsApp blocks accounts that message too fast, so the app is
    // deliberately slower than it could be.
    autoSendDelaySeconds: between(10, 600),
    // One a day is a legitimate, cautious setting: somebody testing whether
    // auto-send works before trusting it with a list.
    autoSendDailyCap: between(1, 1000),
  }),
  bot: z.object({
    botEnabled: z.boolean(),
    // Auto-replies the worker sends when an incoming message matches a trigger.
    botRules: z
      .array(z.object({ trigger: z.string().trim().min(1).max(60), reply: z.string().trim().min(1).max(1000) }))
      .max(50),
  }),
  products: z.object({
    staleProductDays: between(1, 90),
    catalogCountryOfOrigin: z.preprocess((value) => clean(String(value ?? ''))?.toUpperCase() ?? null, z.string().regex(/^[A-Z]{2}$/, 'Use the two-letter code, such as BD').nullable()),
  }),
  privacy: z.object({
    keepConversationsMonths: optionalBetween(1, 120),
    keepMessagesMonths: optionalBetween(1, 120),
    keepAuditMonths: optionalBetween(6, 120),
  }),
} as const;

export type SettingsSection = keyof typeof SECTIONS;
export const isSettingsSection = (value: string): value is SettingsSection => value in SECTIONS;

export async function saveSettings(actor: Actor, section: SettingsSection, input: unknown): Promise<void> {
  const data = SECTIONS[section].parse(input) as Partial<AppSettings>;
  await db.$transaction(async (tx) => {
    const before = await getSettings(tx);
    const changed = (Object.keys(data) as (keyof AppSettings)[]).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(data[key]));
    if (changed.length === 0) return;
    // The parsed section is a partial row; Prisma accepts it once the JSON
    // columns (botRules) are typed as input JSON.
    await tx.appSettings.update({ where: { id: 1 }, data: data as unknown as Prisma.AppSettingsUpdateInput });
    await audit(tx, actor, {
      action: 'settings.update', summary: `Changed the ${section} settings`,
      meta: { changes: changed.map((key) => ({ setting: key, from: JSON.stringify(before[key]), to: JSON.stringify(data[key]) })) },
    });
  });
}

const feedSchema = z.object({
  feedEnabled: z.boolean(),
  feedUrl: z.string().trim().max(500),
  feedEveryHours: between(1, 168),
  /** Left empty keeps the stored token. */
  token: z.string().trim().max(2000),
  removeToken: z.boolean(),
});

export async function saveFeed(actor: Actor, input: unknown): Promise<void> {
  const { token, removeToken, ...feed } = feedSchema.parse(input);
  if (feed.feedUrl && !URL.canParse(feed.feedUrl)) throw new UserError('This is not a web address.', { feedUrl: 'Enter a full address that starts with https://' });
  if (feed.feedUrl && new URL(feed.feedUrl).protocol !== 'https:') throw new UserError('The feed address must start with https://', { feedUrl: 'Must start with https://' });
  if (feed.feedEnabled && !feed.feedUrl) throw new UserError('Enter the feed address first.', { feedUrl: 'Enter the feed address' });
  await db.$transaction(async (tx) => {
    const before = await getSettings(tx);
    // A token belongs to one server. Never send it to a new address by surprise.
    const movedAway = Boolean(before.feedUrl) && (!feed.feedUrl || new URL(before.feedUrl!).origin !== new URL(feed.feedUrl).origin);
    if (removeToken || (movedAway && !token)) await tx.storedSecret.deleteMany({ where: { key: FEED_TOKEN_KEY } });
    if (token) {
      const ciphertext = encryptSecret(token);
      await tx.storedSecret.upsert({ where: { key: FEED_TOKEN_KEY }, create: { key: FEED_TOKEN_KEY, ciphertext }, update: { ciphertext } });
    }
    await tx.appSettings.update({ where: { id: 1 }, data: { ...feed, feedUrl: feed.feedUrl || null } });
    await audit(tx, actor, { action: 'settings.feed', summary: feed.feedEnabled ? 'Changed the product feed' : 'Turned the product feed off', meta: { enabled: feed.feedEnabled, everyHours: feed.feedEveryHours, tokenChanged: Boolean(token) || removeToken } });
  });
}

export const hasFeedToken = async () => (await db.storedSecret.count({ where: { key: FEED_TOKEN_KEY } })) > 0;
