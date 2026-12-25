import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { parseEnv } from '@/server/env';
import { getProvider, type OutgoingMessage } from '@/server/providers';

const base = { DATABASE_URL: 'postgresql://x', APP_SECRET: 'x'.repeat(40) };
const message: OutgoingMessage = {
  phone: '+8801712345678', text: 'Hi Rahim & co', onOptOutList: false,
  consent: { status: 'OPTED_IN', source: 'Website form', date: new Date('2026-06-01') },
  template: { name: 'eid_offer', language: 'en', variables: ['Rahim', '৳1,400'] },
};
const cloud = getProvider(parseEnv({ ...base, WHATSAPP_PROVIDER: 'cloud_api', WHATSAPP_CLOUD_APPROVED_TEMPLATES: 'eid_offer, welcome' }));
const manual = getProvider(parseEnv(base));

afterEach(() => vi.unstubAllGlobals());

describe('which adapter is used', () => {
  test('by hand, unless the Cloud API sandbox is switched on', () => {
    expect(manual.id).toBe('manual');
    expect(getProvider(parseEnv({ ...base, WHATSAPP_PROVIDER: '' })).id).toBe('manual');
    expect(cloud.id).toBe('cloud_api');
  });

  test('there is no live mode to switch on by accident', () => {
    for (const mode of ['live', 'production', 'true']) {
      expect(() => parseEnv({ ...base, WHATSAPP_PROVIDER: 'cloud_api', WHATSAPP_CLOUD_MODE: mode })).toThrow(/sandbox/);
    }
    expect(() => parseEnv({ ...base, WHATSAPP_PROVIDER: 'baileys' })).toThrow(/manual/);
  });
});

describe('no recorded yes, no message', () => {
  test.each([
    ['never asked', { consent: { status: 'UNKNOWN', source: null, date: null } }],
    ['a yes without a source', { consent: { status: 'OPTED_IN', source: null, date: new Date() } }],
    ['opted out', { consent: { status: 'OPTED_OUT', source: null, date: null } }],
    ['on the opt-out list', { onOptOutList: true }],
  ] as [string, Partial<OutgoingMessage>][])('%s', (_, change) => {
    for (const adapter of [manual, cloud]) expect(adapter.prepare({ ...message, ...change })).toMatchObject({ kind: 'refused' });
  });
});

test('by hand: the text, and an official wa.me link a person can open', () => {
  expect(manual.prepare(message)).toEqual({ kind: 'by-hand', text: 'Hi Rahim & co', chatLink: 'https://wa.me/8801712345678?text=Hi%20Rahim%20%26%20co' });
});

describe('Cloud API sandbox', () => {
  test('needs a template Meta approved', () => {
    expect(cloud.prepare({ ...message, template: undefined })).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/template/) });
    expect(cloud.prepare({ ...message, template: { name: 'other', language: 'en', variables: [] } })).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/approved/) });
  });

  test('builds the request in the documented format, and sends nothing', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(cloud.prepare(message)).toMatchObject({
      kind: 'dry-run',
      request: { body: { messaging_product: 'whatsapp', to: '+8801712345678', type: 'template', template: { name: 'eid_offer', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Rahim' }, { type: 'text', text: '৳1,400' }] }] } } },
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

test('adapters never reach the network, and only Baileys is allowed as an unofficial library', () => {
  for (const file of readdirSync('src/server/providers')) {
    const code = readFileSync(`src/server/providers/${file}`, 'utf8');
    expect(code, file).not.toMatch(/\bfetch\s*\(|node:https?|XMLHttpRequest|axios|WebSocket|\.send\s*\(/);
  }
  const lock = readFileSync('package-lock.json', 'utf8');
  // Baileys is the one linked-account library this build allows, by the owner's
  // decision of 2026-12-25 (see docs/WHATSAPP-POLICY.md). It lives outside
  // providers/, which stay prepare-only. The rest stay out.
  expect(lock).toMatch(/@whiskeysockets\/baileys/);
  expect(lock).not.toMatch(/whatsapp-web|venom-bot|wppconnect|wa-automate|puppeteer/i);
});
