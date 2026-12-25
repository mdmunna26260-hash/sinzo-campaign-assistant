import { lookup as dnsLookup } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import type { SyncTrigger } from '@/generated/prisma/client';
import { guessMapping, PRODUCT_FIELDS } from '@/lib/columns';
import { planProductImport } from '@/lib/product-import';
import type { Actor } from './actor';
import { decryptSecret } from './crypto';
import { db, LONG_TRANSACTION } from './db';
import { UserError } from './errors';
import { parseTable, UPLOAD_LIMITS } from './files/parse-table';
import { log } from './log';
import { applyProductPlan, loadExistingProducts, rejectSuspiciousFeed, SITE_URL } from './products';
import { FEED_TOKEN_KEY, getSettings } from './settings';

// ------------------------------------------------------------- download ---

/** Addresses inside the server's own network. A feed link must never reach them. */
const internal = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) internal.addSubnet(address, bits, 'ipv4');
for (const [address, bits] of [['::', 127], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) {
  internal.addSubnet(address, bits, 'ipv6');
}

export function isPublicAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  const ip = mapped ?? address;
  const version = isIP(ip);
  return version !== 0 && !internal.check(ip, version === 6 ? 'ipv6' : 'ipv4');
}

export type FeedPolicy = { protocols: readonly string[]; allows: (address: string) => boolean };
const PUBLIC_HTTPS: FeedPolicy = { protocols: ['https:'], allows: isPublicAddress };

const blocked = () => new UserError('The feed address points inside a private network, so it was not opened.');

/** Checks the address at the moment of connecting, so DNS cannot change in between. */
function guardedLookup(policy: FeedPolicy): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error, '', 0);
      if (addresses.length === 0 || !addresses.every(({ address }) => policy.allows(address))) return callback(blocked(), '', 0);
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0]!.address, addresses[0]!.family);
    });
  };
}

function open(url: URL, headers: Record<string, string>, policy: FeedPolicy): Promise<IncomingMessage> {
  if (!policy.protocols.includes(url.protocol)) throw new UserError('The feed address must start with https://');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) !== 0 && !policy.allows(host)) throw blocked();
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    request(url, { headers, lookup: guardedLookup(policy), timeout: 30_000, signal: AbortSignal.timeout(60_000) }, resolve)
      .on('timeout', function (this: { destroy: (error: Error) => void }) {
        this.destroy(new UserError('The feed took too long to answer.'));
      })
      .on('error', reject)
      .end();
  });
}

export async function downloadFeed(address: string, token: string | null, policy: FeedPolicy = PUBLIC_HTTPS): Promise<Buffer> {
  const start = new URL(address);
  let url = start;
  for (let hop = 0; hop < 4; hop += 1) {
    // The token belongs to the shop's own server. Never forward it elsewhere.
    const headers: Record<string, string> = { accept: 'text/csv, */*;q=0.1', 'user-agent': 'SinzoCampaignAssistant/1.0' };
    if (token && url.origin === start.origin) headers.authorization = `Bearer ${token}`;
    const response = await open(url, headers, policy);
    const status = response.statusCode ?? 0;
    if (status >= 300 && status < 400 && response.headers.location) {
      response.resume();
      url = new URL(response.headers.location, url);
      continue;
    }
    if (status !== 200) {
      response.resume();
      throw new UserError(
        status === 401 || status === 403 ? 'The feed refused access. Check the token.' : `The feed answered with status ${status}.`,
      );
    }
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of response) {
      size += (part as Buffer).length;
      if (size > UPLOAD_LIMITS.bytes) {
        response.destroy();
        throw new UserError('The feed is larger than 5 MB.');
      }
      parts.push(part as Buffer);
    }
    return Buffer.concat(parts);
  }
  throw new UserError('The feed redirected too many times.');
}

// ----------------------------------------------------------------- sync ---

function explain(error: unknown): string {
  if (error instanceof UserError) return error.message;
  const code = error instanceof Error && 'code' in error ? String(error.code) : '';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'The feed address could not be found.';
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'ABORT_ERR') return 'The feed could not be reached.';
  if (code.startsWith('CERT') || code.includes('TLS') || code.includes('SSL')) return "The feed's security certificate is not valid.";
  return 'The feed could not be read.';
}

/** Creates the log entry first, so a sync that crashes still shows up as failed. */
export async function startFeedRun(actor: Actor, trigger: SyncTrigger): Promise<string> {
  const run = await db.syncRun.create({ data: { source: 'FEED', trigger, startedById: actor.id } });
  return run.id;
}

export async function syncFeed(actor: Actor, runId: string, trigger: SyncTrigger, policy?: FeedPolicy): Promise<void> {
  try {
    const settings = await getSettings();
    if (!settings.feedUrl) throw new UserError('No feed address is set.');
    const secret = await db.storedSecret.findUnique({ where: { key: FEED_TOKEN_KEY } });
    const bytes = await downloadFeed(settings.feedUrl, secret ? decryptSecret(secret.ciphertext) : null, policy);
    const table = await parseTable(bytes, settings);
    const mapping = guessMapping(table.headers, PRODUCT_FIELDS);
    if (mapping.name === null || mapping.price === null) {
      throw new UserError(`The feed needs a product name and a price column. It has: ${table.headers.slice(0, 12).join(', ')}.`);
    }
    await db.$transaction(async (tx) => {
      const existing = await loadExistingProducts(tx);
      const plan = planProductImport(table.rows, mapping, { siteUrl: SITE_URL, fullList: true }, existing, table.rowNumbers);
      rejectSuspiciousFeed(existing.filter((product) => product.isActive).length, plan.removed.length);
      await applyProductPlan(tx, actor, plan, { source: 'FEED', trigger, runId });
    }, LONG_TRANSACTION);
    log.info('feed_sync_done', { runId });
  } catch (error) {
    if (!(error instanceof UserError)) log.error('feed_sync_failed', error, { runId });
    await db.syncRun.update({ where: { id: runId }, data: { status: 'FAILED', message: explain(error), finishedAt: new Date() } });
  }
}

/** True when the feed is switched on and the last attempt is old enough. */
export async function isFeedDue(now = new Date()): Promise<boolean> {
  const settings = await getSettings();
  if (!settings.feedEnabled || !settings.feedUrl) return false;
  const last = await db.syncRun.findFirst({ where: { source: 'FEED' }, orderBy: { startedAt: 'desc' } });
  return !last || now.getTime() - last.startedAt.getTime() >= settings.feedEveryHours * 3_600_000;
}
