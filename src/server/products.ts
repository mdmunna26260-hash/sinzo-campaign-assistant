import type { Prisma, Product, ProductSource, SyncRun, SyncTrigger } from '@/generated/prisma/client';
import { daysBetween, today } from '@/lib/dates';
import type { MessageProduct } from '@/lib/message';
import { planProductImport, type ExistingProduct, type PlannedProduct } from '@/lib/product-import';
import { clean, count } from '@/lib/text';
import type { Actor } from './actor';
import { audit } from './audit';
import { chunk, db, LONG_TRANSACTION, type Tx } from './db';
import { UserError } from './errors';
import { finishBatch, readProductChoices, storedRows, takeBatch } from './imports';
import { getSettings } from './settings';

/** Used to turn slugs from the export into full links. */
export const SITE_URL = 'https://sinzooffcial.com';
export const PRODUCT_PAGE_SIZE = 60;

export type ProductFilter = { q?: string; stock?: 'in' | 'out' | 'preorder' | 'unknown'; category?: string; listed?: 'yes' | 'no' };

export async function listProducts(filter: ProductFilter, page: number) {
  const q = clean(filter.q);
  const where: Prisma.ProductWhereInput = {
    isActive: filter.listed !== 'no',
    ...(filter.category ? { category: filter.category } : {}),
    ...(filter.stock ? { availability: { in: 'IN_STOCK', out: 'OUT_OF_STOCK', preorder: 'PREORDER', unknown: 'UNKNOWN' }[filter.stock] as Product['availability'] } : {}),
    ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { messageName: { contains: q, mode: 'insensitive' } }, { sku: { contains: q, mode: 'insensitive' } }, { category: { contains: q, mode: 'insensitive' } }] } : {}),
  };
  const [total, products, categories] = await Promise.all([
    db.product.count({ where }),
    db.product.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * PRODUCT_PAGE_SIZE, take: PRODUCT_PAGE_SIZE }),
    db.product.groupBy({ by: ['category'], where: { isActive: true, category: { not: null } }, orderBy: { category: 'asc' } }),
  ]);
  return { total, products, pages: Math.max(1, Math.ceil(total / PRODUCT_PAGE_SIZE)), categories: categories.flatMap((row) => (row.category ? [row.category] : [])) };
}

export type PickedProduct = MessageProduct & {
  id: string;
  imageUrl: string | null;
  isActive: boolean;
  isDemo: boolean;
  daysSinceUpdate: number;
};

export function toPicked(product: Product, timezone: string): PickedProduct {
  return {
    id: product.id,
    name: product.messageName ?? product.name,
    price: product.price?.toFixed(2) ?? null,
    currency: product.currency,
    link: product.productUrl,
    availability: product.availability,
    imageUrl: product.imageUrl,
    isActive: product.isActive,
    isDemo: product.source === 'MOCK',
    daysSinceUpdate: Math.max(0, daysBetween(today(timezone, product.lastSyncedAt), today(timezone))),
  };
}

/** How fresh the product list is, for warnings across the app. */
export async function productFreshness() {
  const settings = await getSettings();
  const [active, newest, lastRun] = await Promise.all([
    db.product.count({ where: { isActive: true } }),
    db.product.aggregate({ where: { isActive: true }, _max: { lastSyncedAt: true } }),
    db.syncRun.findFirst({ orderBy: { startedAt: 'desc' } }),
  ]);
  const last = newest._max.lastSyncedAt;
  const days = last ? daysBetween(today(settings.timezone, last), today(settings.timezone)) : null;
  return { active, lastUpdated: last, days, isStale: days !== null && days > settings.staleProductDays, lastRun, staleAfterDays: settings.staleProductDays };
}

export async function renameForMessages(actor: Actor, id: string, messageName: string): Promise<void> {
  const value = clean(messageName)?.slice(0, 120) ?? null;
  await db.$transaction(async (tx) => {
    const product = await tx.product.update({ where: { id }, data: { messageName: value } });
    await audit(tx, actor, { action: 'product.rename', entityType: 'product', entityId: id, summary: `Set the message name of ${product.name} to ${value ?? 'its normal name'}` });
  });
}

// --------------------------------------------------------- applying updates ---

async function loadExisting(tx: Tx): Promise<ExistingProduct[]> {
  const products = await tx.product.findMany({ orderBy: { createdAt: 'asc' } });
  return products.map((product) => ({
    id: product.id, sku: product.sku, name: product.name, price: product.price?.toFixed(2) ?? null,
    compareAtPrice: product.compareAtPrice?.toFixed(2) ?? null, currency: product.currency, availability: product.availability,
    stockQty: product.stockQty, description: product.description, imageUrl: product.imageUrl, productUrl: product.productUrl,
    category: product.category, isActive: product.isActive,
  }));
}

export type SyncOrigin = { source: ProductSource; trigger: SyncTrigger; fileName?: string; runId?: string };

/** Saves a product plan and writes the sync log entry for it. */
export async function applyProductPlan(
  tx: Tx,
  actor: Actor,
  plan: { products: PlannedProduct[]; removed: ExistingProduct[] },
  origin: SyncOrigin,
): Promise<SyncRun> {
  const now = new Date();
  const by = (outcome: PlannedProduct['outcome']) => plan.products.filter((product) => product.outcome === outcome);
  const [creates, updates, unchanged, invalid] = [by('create'), by('update'), by('unchanged'), by('invalid')];

  for (const part of chunk(creates, 500)) {
    await tx.product.createMany({ data: part.map(({ values, listed }) => ({ ...values, isActive: listed, source: origin.source, lastSyncedAt: now })) });
  }
  for (const { productId, values, listed } of updates) {
    await tx.product.update({ where: { id: productId! }, data: { ...values, isActive: listed, source: origin.source, lastSyncedAt: now } });
  }
  if (unchanged.length > 0) {
    await tx.product.updateMany({ where: { id: { in: unchanged.map((product) => product.productId!) } }, data: { lastSyncedAt: now, source: origin.source } });
  }
  if (plan.removed.length > 0) {
    await tx.product.updateMany({ where: { id: { in: plan.removed.map((product) => product.id) } }, data: { isActive: false } });
  }

  const problems = plan.products.flatMap((product) => product.notes.map((message) => ({ row: product.row, name: product.values.name.slice(0, 80), message })));
  const result = {
    status: invalid.length > 0 ? ('PARTIAL' as const) : ('SUCCEEDED' as const),
    created: creates.length, updated: updates.length, unchanged: unchanged.length, removed: plan.removed.length, failed: invalid.length,
    errors: problems.slice(0, 100), finishedAt: now, message: null,
  };
  const run = origin.runId
    ? await tx.syncRun.update({ where: { id: origin.runId }, data: result })
    : await tx.syncRun.create({ data: { ...result, source: origin.source, trigger: origin.trigger, fileName: origin.fileName, startedById: actor.id } });
  await audit(tx, actor, {
    action: 'products.sync', entityType: 'sync', entityId: run.id,
    summary: `Updated products${origin.fileName ? ` from ${origin.fileName}` : ''}: ${creates.length} new, ${updates.length} changed, ${plan.removed.length} removed`,
  });
  return run;
}

export async function previewProducts(batch: Parameters<typeof storedRows>[0]) {
  const choices = readProductChoices(batch);
  const rows = storedRows(batch);
  const plan = planProductImport(rows.cells, choices.mapping, { siteUrl: SITE_URL, fullList: choices.fullList }, await loadExisting(db), rows.numbers);
  return { choices, ...plan };
}

export async function commitProducts(actor: Actor, batchId: string): Promise<SyncRun> {
  return db.$transaction(async (tx) => {
    const batch = await takeBatch(tx, 'PRODUCTS', batchId);
    const choices = readProductChoices(batch);
    if (choices.mapping.name === null) throw new UserError('Pick the column that holds the product names.');
    const rows = storedRows(batch);
    const plan = planProductImport(rows.cells, choices.mapping, { siteUrl: SITE_URL, fullList: choices.fullList }, await loadExisting(tx), rows.numbers);
    if (plan.products.every((product) => product.outcome === 'invalid')) throw new UserError('No row in this file has a product name.');
    const run = await applyProductPlan(tx, actor, plan, { source: 'ADMIN_EXPORT', trigger: 'MANUAL', fileName: batch.fileName });
    await finishBatch(tx, batch.id, { created: run.created, updated: run.updated, unchanged: run.unchanged, removed: run.removed, failed: run.failed });
    return run;
  }, LONG_TRANSACTION);
}

/** Refuses a feed that suddenly lists far fewer products: more likely a broken feed than a sale. */
export function rejectSuspiciousFeed(active: number, removed: number): void {
  if (removed > 5 && removed > active / 2) {
    throw new UserError(`The feed left out ${removed} of ${count(active, 'product')}. Nothing was changed, in case the feed is broken.`);
  }
}

export { loadExisting as loadExistingProducts };
