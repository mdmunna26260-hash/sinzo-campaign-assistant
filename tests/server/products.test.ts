import { createServer, type IncomingHttpHeaders, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Actor } from '@/server/actor';
import { encryptSecret } from '@/server/crypto';
import { getBatch, saveChoices, uploadList } from '@/server/imports';
import { downloadFeed, isFeedDue, isPublicAddress, startFeedRun, syncFeed, type FeedPolicy } from '@/server/product-feed';
import { commitProducts, listProducts, previewProducts, productFreshness, renameForMessages, toPicked } from '@/server/products';
import { FEED_TOKEN_KEY } from '@/server/settings';
import { db, failure, makeProduct, makeUser, resetDatabase } from '../support/db';

let admin: Actor;
beforeEach(async () => {
  await resetDatabase();
  admin = await makeUser();
});

async function importProducts(csv: string, choices: Record<string, unknown> = {}) {
  const id = await uploadList(admin, 'PRODUCTS', new File([csv], 'products.csv'));
  const batch = (await getBatch('PRODUCTS', id))!;
  await saveChoices('PRODUCTS', id, { ...(batch.choices as object), ...choices });
  return { id, preview: await previewProducts((await getBatch('PRODUCTS', id))!), run: await commitProducts(admin, id) };
}
const all = () => db.product.findMany({ orderBy: { name: 'asc' } });
const LIST = 'Name,SKU,Price,Stock,Slug,Category\nFade Black,,1400,12,fade-black,stright-fit\nLight Grey,LG-1,"1,200",0,light-grey,wide-leg\n';

describe('the product file from the shop', () => {
  test('adds products, reads stock, and turns slugs into links', async () => {
    const { run } = await importProducts(LIST);
    expect(run).toMatchObject({ status: 'SUCCEEDED', created: 2, source: 'ADMIN_EXPORT', trigger: 'MANUAL', fileName: 'products.csv' });
    expect((await all()).map((item) => [item.name, item.price?.toFixed(2), item.availability, item.productUrl])).toEqual([
      ['Fade Black', '1400.00', 'IN_STOCK', 'https://sinzooffcial.com/products/fade-black'],
      ['Light Grey', '1200.00', 'OUT_OF_STOCK', 'https://sinzooffcial.com/products/light-grey'],
    ]);
  });

  test('a second upload updates in place and refreshes unchanged products', async () => {
    await importProducts(LIST);
    await db.product.updateMany({ data: { lastSyncedAt: new Date('2026-01-01') } });
    expect((await productFreshness()).isStale).toBe(true);
    const { run } = await importProducts(LIST.replace('1400', '1300'));
    expect(run).toMatchObject({ created: 0, updated: 1, unchanged: 1 });
    expect(await productFreshness()).toMatchObject({ active: 2, days: 0, isStale: false });
  });

  test('a product missing from a full list is hidden, not deleted, and comes back later', async () => {
    await importProducts(LIST);
    const { preview, run } = await importProducts('Name,Price,Slug\nFade Black,1400,fade-black\n', { fullList: true });
    expect(preview.removed.map((item) => item.name)).toEqual(['Light Grey']);
    expect(run.removed).toBe(1);
    expect((await listProducts({}, 1)).products.map((item) => item.name)).toEqual(['Fade Black']);
    await importProducts(LIST);
    expect((await listProducts({}, 1)).total).toBe(2);
  });

  test('without "full list", nothing disappears', async () => {
    await importProducts(LIST);
    expect((await importProducts('Name,Price,Slug\nFade Black,1400,fade-black\n')).run.removed).toBe(0);
    expect((await listProducts({}, 1)).total).toBe(2);
  });

  test('rows without a name are reported and the rest still comes in', async () => {
    const { run } = await importProducts('Name,Price\nFade Black,1400\n,900\n');
    expect(run).toMatchObject({ status: 'PARTIAL', created: 1, failed: 1, errors: [{ row: 3, message: 'No product name' }] });
  });

  test('the name used in messages survives updates', async () => {
    await importProducts(LIST);
    const [fade] = await all();
    await renameForMessages(admin, fade!.id, 'Fade Black baggy jeans');
    await importProducts(LIST.replace('1400', '1350'));
    const [after] = await all();
    expect(toPicked(after!, 'Asia/Dhaka')).toMatchObject({ name: 'Fade Black baggy jeans', price: '1350.00', daysSinceUpdate: 0 });
  });

  test('search and stock filters', async () => {
    await importProducts(LIST);
    expect((await listProducts({ q: 'lg-1' }, 1)).products.map((item) => item.name)).toEqual(['Light Grey']);
    expect((await listProducts({ stock: 'in' }, 1)).products.map((item) => item.name)).toEqual(['Fade Black']);
    expect((await listProducts({ category: 'wide-leg' }, 1)).total).toBe(1);
  });
});

// ---------------------------------------------------------------- feed ---

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
});
async function serve(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
/** Only for tests: real feeds must be https and on the public internet. */
const LOCAL: FeedPolicy = { protocols: ['http:'], allows: () => true };

describe('feed addresses', () => {
  test.each(['127.0.0.1', '10.1.2.3', '172.18.0.2', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', 'nonsense'])(
    '%s is inside a private network',
    (address) => expect(isPublicAddress(address)).toBe(false),
  );
  test.each(['8.8.8.8', '104.21.5.6', '2606:4700::1111'])('%s is public', (address) => expect(isPublicAddress(address)).toBe(true));

  test('private addresses and plain http are refused, by number and by name', async () => {
    for (const url of ['https://127.0.0.1/feed.csv', 'https://[::1]/feed.csv', 'https://169.254.169.254/latest', 'https://localhost/feed.csv']) {
      expect((await failure(downloadFeed(url, null))).message).toMatch(/private network/);
    }
    expect((await failure(downloadFeed('http://example.com/feed.csv', null))).message).toMatch(/https/);
  });

  test('a redirect cannot lead inside, and never carries the token to another site', async () => {
    const seen: IncomingHttpHeaders[] = [];
    const other = await serve((request, response) => {
      seen.push(request.headers);
      response.end('Name,Price\nA,1\n');
    });
    const start = await serve((request, response) => {
      seen.push(request.headers);
      response.writeHead(302, { location: `${other}/feed.csv` }).end();
    });
    await downloadFeed(`${start}/feed.csv`, 'secret-token', LOCAL);
    expect(seen.map((headers) => headers.authorization)).toEqual(['Bearer secret-token', undefined]);

    const onlyStart: FeedPolicy = { protocols: ['http:'], allows: () => true };
    const sneaky = await serve((_, response) => response.writeHead(302, { location: 'file:///etc/passwd' }).end());
    expect((await failure(downloadFeed(sneaky, null, onlyStart))).message).toMatch(/https/);
  });

  test('stops at 5 MB and after too many redirects', async () => {
    const huge = await serve((_, response) => {
      response.writeHead(200);
      for (let index = 0; index < 6; index += 1) response.write(Buffer.alloc(1024 * 1024, 65));
      response.end();
    });
    expect((await failure(downloadFeed(huge, null, LOCAL))).message).toMatch(/5 MB/);
    const loop = await serve((_, response) => response.writeHead(302, { location: '/again' }).end());
    expect((await failure(downloadFeed(loop, null, LOCAL))).message).toMatch(/too many times/);
  });
});

describe('feed sync', () => {
  const setFeed = (feedUrl: string) => db.appSettings.update({ where: { id: 1 }, data: { feedUrl, feedEnabled: true } });
  const sync = async () => {
    const runId = await startFeedRun(admin, 'MANUAL');
    await syncFeed(admin, runId, 'MANUAL', LOCAL);
    return db.syncRun.findUniqueOrThrow({ where: { id: runId } });
  };

  test('updates products with the stored token and logs the run', async () => {
    let token: string | undefined;
    await setFeed(await serve((request, response) => {
      token = request.headers.authorization;
      response.end(LIST);
    }));
    await db.storedSecret.create({ data: { key: FEED_TOKEN_KEY, ciphertext: encryptSecret('feed-token') } });
    expect(await sync()).toMatchObject({ status: 'SUCCEEDED', source: 'FEED', created: 2 });
    expect(token).toBe('Bearer feed-token');
  });

  test('a refused, missing or odd feed is logged as failed and changes nothing', async () => {
    await makeProduct();
    await setFeed(await serve((_, response) => response.writeHead(401).end()));
    expect(await sync()).toMatchObject({ status: 'FAILED', message: 'The feed refused access. Check the token.' });
    await setFeed('http://127.0.0.1:1/feed.csv');
    expect(await sync()).toMatchObject({ status: 'FAILED', message: 'The feed could not be reached.' });
    await setFeed(await serve((_, response) => response.end('<html><body>Not found</body></html>\n<p>x</p>\n')));
    expect((await sync()).message).toMatch(/needs a product name and a price/);
    expect(await db.product.count({ where: { isActive: true } })).toBe(1);
  });

  test('a feed that suddenly lost most products is not trusted', async () => {
    for (let index = 0; index < 10; index += 1) await makeProduct({ name: `Product ${index}`, productUrl: `https://sinzooffcial.com/products/p${index}` });
    await setFeed(await serve((_, response) => response.end('Name,Price,Slug\nProduct 0,100,p0\n')));
    expect(await sync()).toMatchObject({ status: 'FAILED', message: expect.stringMatching(/left out 9 of 10 products/) });
    expect(await db.product.count({ where: { isActive: true } })).toBe(10);
  });

  test('runs on schedule only when it is switched on', async () => {
    expect(await isFeedDue()).toBe(false);
    await setFeed('https://example.com/feed.csv');
    expect(await isFeedDue()).toBe(true);
    await startFeedRun(admin, 'SCHEDULED');
    expect(await isFeedDue()).toBe(false);
    expect(await isFeedDue(new Date(Date.now() + 6 * 3_600_000 + 1000))).toBe(true);
  });
});

test('an ARCHIVED row is imported hidden and comes back when the file says ACTIVE', async () => {
  await importProducts('Name,Price,Status\nFade Black,1400,ARCHIVED\n');
  expect(await db.product.count({ where: { isActive: false } })).toBe(1);
  expect((await listProducts({}, 1)).total).toBe(0);
  const { preview } = await importProducts('Name,Price,Status\nFade Black,1400,ACTIVE\n');
  expect(preview.products[0]).toMatchObject({ outcome: 'update', listed: true, changes: ['isActive'] });
  expect(await db.product.count({ where: { isActive: true } })).toBe(1);
});
