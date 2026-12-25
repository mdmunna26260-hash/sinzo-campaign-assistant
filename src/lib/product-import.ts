import { cellOf, type Mapping, type ProductField } from './columns';
import type { Availability } from './message';
import { parsePrice } from './money';
import { clean, cleanMultiline, fold, toAsciiDigits } from './text';

export type ProductValues = {
  sku: string | null;
  name: string;
  price: string | null;
  compareAtPrice: string | null;
  currency: string;
  availability: Availability;
  stockQty: number | null;
  description: string | null;
  imageUrl: string | null;
  productUrl: string | null;
  category: string | null;
};

export type ExistingProduct = ProductValues & { id: string; isActive: boolean };

export type ProductImportOptions = {
  /** Turns "faded-black" and "/products/faded-black" into full links. */
  siteUrl: string;
  /** The file lists every product, so anything missing from it was removed. */
  fullList: boolean;
};

export type PlannedProduct = {
  /** The first spreadsheet row for this product. Sizes on later rows are merged into it. */
  row: number;
  mergedRows: number;
  outcome: 'create' | 'update' | 'unchanged' | 'invalid';
  productId: string | null;
  values: ProductValues;
  /** Field names whose value changes. */
  changes: (keyof ProductValues | 'isActive')[];
  /** Whether the file wants this product listed (an ARCHIVED status hides it). */
  listed: boolean;
  notes: string[];
};

const IN_STOCK = new Set(['in stock', 'instock', 'available', 'yes', 'true', '1', 'active', 'limited', 'low stock', 'https schema org instock']);
const OUT_OF_STOCK = new Set(['out of stock', 'outofstock', 'sold out', 'soldout', 'unavailable', 'no', 'false', '0', 'stock out', 'https schema org outofstock']);
const PREORDER = new Set(['preorder', 'pre order', 'backorder', 'coming soon', 'https schema org preorder']);
/** Status words that mean "keep this out of the shop". Anything else stays listed. */
const HIDDEN_STATES = new Set(['archived', 'archive', 'draft', 'hidden', 'disabled', 'unpublished', 'inactive', 'retired', 'cancelled', 'canceled', 'false', 'no', '0']);

export function readAvailability(value: string): Availability {
  const word = fold(value);
  if (PREORDER.has(word)) return 'PREORDER';
  if (OUT_OF_STOCK.has(word)) return 'OUT_OF_STOCK';
  if (IN_STOCK.has(word)) return 'IN_STOCK';
  return 'UNKNOWN';
}

function toUrl(value: string, base: string): string | null {
  // Exports often hold several pictures in one cell. The first is the main one.
  const first = value.replace(/^[["\s]+/, '').split(/["\s|]+|,(?=\s*(?:https?:|\/))/)[0]?.replace(/[\]"]+$/, '') ?? '';
  if (!first) return null;
  try {
    const url = new URL(first, base);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function toProductUrl(value: string, siteUrl: string): string | null {
  const text = value.trim();
  if (!text) return null;
  const isSlug = /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(text);
  return toUrl(isSlug ? `/products/${text}` : text, siteUrl);
}

function stripHtml(value: string): string {
  return value
    .replace(/<(br|\/p|\/li|\/div)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}

type ReadRow = { row: number; values: ProductValues; listed: boolean; problem: string | null; notes: string[] };

function readRow(cells: readonly string[], row: number, mapping: Mapping<ProductField>, options: ProductImportOptions): ReadRow {
  const notes: string[] = [];
  const name = clean(cellOf(cells, mapping.name))?.slice(0, 200) ?? '';
  const rawPrice = cellOf(cells, mapping.price);
  const rawBefore = cellOf(cells, mapping.compareAtPrice);
  const before = parsePrice(rawBefore);
  // An empty sale price means the product is not on sale.
  const price = rawPrice ? parsePrice(rawPrice) : before;
  if (rawPrice && price === null) notes.push(`Could not read the price "${rawPrice.slice(0, 20)}"`);
  else if (price === null) notes.push('No price');

  const rawStatus = cellOf(cells, mapping.isActive);
  const listed = rawStatus === '' || !HIDDEN_STATES.has(fold(rawStatus));
  if (!listed) notes.push(`Stays out of the shop — the file says ${rawStatus.slice(0, 20)}`);

  const rawQty = toAsciiDigits(cellOf(cells, mapping.stockQty)).replace(/,/g, '');
  const stockQty = /^-?\d+(\.0+)?$/.test(rawQty) ? Math.max(0, Math.trunc(Number(rawQty))) : null;
  const rawAvailability = cellOf(cells, mapping.availability);
  let availability = readAvailability(rawAvailability);
  if (availability === 'UNKNOWN') {
    if (rawAvailability) notes.push(`Could not read the availability "${rawAvailability.slice(0, 20)}"`);
    if (stockQty !== null) availability = stockQty > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK';
  }

  return {
    row,
    listed,
    problem: name === '' ? 'No product name' : null,
    notes,
    values: {
      sku: clean(cellOf(cells, mapping.sku))?.slice(0, 80) ?? null,
      name,
      price,
      compareAtPrice: price !== null && before !== null && Number(before) > Number(price) ? before : null,
      currency: /^[a-z]{3}$/i.test(cellOf(cells, mapping.currency)) ? cellOf(cells, mapping.currency).toUpperCase() : 'BDT',
      availability,
      stockQty,
      description: cleanMultiline(stripHtml(cellOf(cells, mapping.description)))?.slice(0, 5000) ?? null,
      imageUrl: toUrl(cellOf(cells, mapping.imageUrl), options.siteUrl),
      productUrl: toProductUrl(cellOf(cells, mapping.productUrl), options.siteUrl),
      category: clean(cellOf(cells, mapping.category))?.slice(0, 120) ?? null,
    },
  };
}

const RANK: Record<Availability, number> = { IN_STOCK: 3, PREORDER: 2, OUT_OF_STOCK: 1, UNKNOWN: 0 };

/** Shops often export one row per size. The product is in stock if any size is. */
function mergeSizes(into: ProductValues, size: ProductValues): void {
  if (RANK[size.availability] > RANK[into.availability]) into.availability = size.availability;
  if (size.stockQty !== null) into.stockQty = (into.stockQty ?? 0) + size.stockQty;
  into.sku ??= size.sku;
  into.price ??= size.price;
  into.compareAtPrice ??= size.compareAtPrice;
  into.description ??= size.description;
  into.imageUrl ??= size.imageUrl;
  into.productUrl ??= size.productUrl;
  into.category ??= size.category;
}

/** Links end in the slug and never change with letter case or a trailing slash. */
export const urlKey = (url: string) => url.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
const nameKey = (name: string) => fold(name);

export function planProductImport(
  rows: readonly (readonly string[])[],
  mapping: Mapping<ProductField>,
  options: ProductImportOptions,
  existing: readonly ExistingProduct[],
  rowNumbers?: readonly number[],
): { products: PlannedProduct[]; removed: ExistingProduct[] } {
  // Group first: same link, or the same name when there is no link.
  const groups = new Map<string, ReadRow & { mergedRows: number }>();
  const invalid: PlannedProduct[] = [];
  rows.forEach((cells, index) => {
    const read = readRow(cells, rowNumbers?.[index] ?? index + 2, mapping, options);
    if (read.problem) {
      invalid.push({ row: read.row, mergedRows: 1, outcome: 'invalid', productId: null, values: read.values, listed: read.listed, changes: [], notes: [read.problem] });
      return;
    }
    const key = read.values.productUrl ? `url:${urlKey(read.values.productUrl)}` : `name:${nameKey(read.values.name)}`;
    const group = groups.get(key);
    if (group) {
      mergeSizes(group.values, read.values);
      group.listed = group.listed && read.listed;
      group.mergedRows += 1;
    } else {
      groups.set(key, { ...read, mergedRows: 1 });
    }
  });

  // Match on link, then SKU, then name. On Sinzo's site some products have no
  // SKU, and names differ from links, so no single one is enough.
  const byUrl = new Map(existing.flatMap((item) => (item.productUrl ? [[urlKey(item.productUrl), item]] : [])));
  const bySku = new Map(existing.flatMap((item) => (item.sku ? [[item.sku.toLowerCase(), item]] : [])));
  const byName = new Map(existing.map((item) => [nameKey(item.name), item]));
  const matched = new Set<string>();

  const products = [...groups.values()].map(({ row, mergedRows, values, listed, notes }): PlannedProduct => {
    const candidates = [
      values.productUrl ? byUrl.get(urlKey(values.productUrl)) : undefined,
      values.sku ? bySku.get(values.sku.toLowerCase()) : undefined,
      byName.get(nameKey(values.name)),
    ];
    const match = candidates.find((item) => item && !matched.has(item.id));
    if (!match) return { row, mergedRows, outcome: 'create', productId: null, values, listed, changes: [], notes };
    matched.add(match.id);

    // A column the file does not have must not wipe what is already known.
    const merged: ProductValues = { ...values };
    for (const field of ['sku', 'description', 'imageUrl', 'productUrl', 'category', 'stockQty', 'price'] as const) {
      if (merged[field] === null) Object.assign(merged, { [field]: match[field] });
    }
    if (merged.availability === 'UNKNOWN') merged.availability = match.availability;
    if (mapping.compareAtPrice === null && values.price === null) merged.compareAtPrice = match.compareAtPrice;

    const changes: PlannedProduct['changes'] = (Object.keys(merged) as (keyof ProductValues)[]).filter(
      (field) => merged[field] !== match[field],
    );
    if (listed !== match.isActive) changes.push('isActive');
    return { row, mergedRows, outcome: changes.length ? 'update' : 'unchanged', productId: match.id, values: merged, listed, changes, notes };
  });

  return {
    products: [...products, ...invalid].sort((a, b) => a.row - b.row),
    removed: options.fullList ? existing.filter((item) => item.isActive && !matched.has(item.id)) : [],
  };
}
