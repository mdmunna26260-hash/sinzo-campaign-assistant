import { describe, expect, test } from 'vitest';
import { guessMapping, PRODUCT_FIELDS } from '@/lib/columns';
import { planProductImport, type ExistingProduct } from '@/lib/product-import';

const SITE = 'https://sinzooffcial.com';
const plan = (headers: string[], rows: string[][], existing: ExistingProduct[] = [], fullList = false) =>
  planProductImport(rows, guessMapping(headers, PRODUCT_FIELDS), { siteUrl: SITE, fullList }, existing);

const faded: ExistingProduct = {
  id: 'p1', sku: 'M2KLP', name: 'FADED INDIGO BLUE', price: '1400.00', compareAtPrice: null, currency: 'BDT', availability: 'IN_STOCK',
  stockQty: 5, description: 'Wide leg', imageUrl: null, productUrl: `${SITE}/products/fade-black`, category: 'wide-leg', isActive: true,
};

test('reads a typical shop export', () => {
  const { products } = plan(
    ['name', 'slug', 'sku', 'price', 'compareAtPrice', 'stock', 'images', 'description'],
    [['Faded Black', 'faded-black', 'FB1', '৳1,400', '1600', '12', '["/api/media/abc","/api/media/def"]', '<p>Soft &amp; wide</p>']],
  );
  expect(products[0]).toMatchObject({
    outcome: 'create',
    values: {
      name: 'Faded Black', sku: 'FB1', price: '1400.00', compareAtPrice: '1600.00', availability: 'IN_STOCK', stockQty: 12,
      productUrl: `${SITE}/products/faded-black`, imageUrl: `${SITE}/api/media/abc`, description: 'Soft & wide',
    },
  });
});

test('an empty sale price means the normal price', () => {
  const { products } = plan(['Title', 'Price', 'Sale Price'], [['A', '1500', ''], ['B', '1500', '1200']]);
  expect(products.map((p) => [p.values.price, p.values.compareAtPrice])).toEqual([['1500.00', null], ['1200.00', '1500.00']]);
});

test('one row per size becomes one product, in stock if any size is', () => {
  const { products } = plan(['Title', 'Handle', 'Price', 'Stock', 'SKU'], [
    ['Box Jacket', 'box-jacket', '1650', '0', 'BJ-S'], ['Box Jacket', 'box-jacket', '1650', '3', 'BJ-M'], ['Box Jacket', 'box-jacket', '1650', '2', 'BJ-L'],
  ]);
  expect(products).toHaveLength(1);
  expect(products[0]).toMatchObject({ mergedRows: 3, values: { stockQty: 5, availability: 'IN_STOCK', sku: 'BJ-S' } });
});

describe('matching products already here', () => {
  test('by link first, so a renamed product is updated and not added twice', () => {
    const { products } = plan(['Name', 'URL', 'Price', 'Stock'], [['Faded Indigo', `${SITE}/products/Fade-Black/`, '1350', '5']], [faded]);
    expect(products[0]).toMatchObject({ outcome: 'update', productId: 'p1' });
    expect(products[0]!.changes).toEqual(expect.arrayContaining(['name', 'price']));
  });

  test('then by SKU, then by name', () => {
    expect(plan(['Name', 'SKU', 'Price'], [['Something new', 'm2klp', '1400']], [faded]).products[0]).toMatchObject({ productId: 'p1' });
    expect(plan(['Name', 'Price'], [['faded indigo blue', '1400']], [faded]).products[0]).toMatchObject({ productId: 'p1' });
  });

  test('columns missing from the file do not wipe known values', () => {
    const { products } = plan(['Name', 'Price'], [['FADED INDIGO BLUE', '1400']], [faded]);
    expect(products[0]).toMatchObject({ outcome: 'unchanged', values: { description: 'Wide leg', stockQty: 5, availability: 'IN_STOCK', sku: 'M2KLP' } });
  });

  test('a product that sold out is updated', () => {
    const { products } = plan(['Name', 'Price', 'Availability'], [['FADED INDIGO BLUE', '1400', 'Out of stock']], [faded]);
    expect(products[0]).toMatchObject({ outcome: 'update', values: { availability: 'OUT_OF_STOCK' }, changes: ['availability'] });
  });

  test('only a full list marks missing products as removed', () => {
    const rows = [['New one', '900']];
    expect(plan(['Name', 'Price'], rows, [faded]).removed).toEqual([]);
    expect(plan(['Name', 'Price'], rows, [faded], true).removed.map((p) => p.id)).toEqual(['p1']);
  });

  test('a removed product that comes back is active again', () => {
    expect(plan(['Name', 'Price'], [['FADED INDIGO BLUE', '1400']], [{ ...faded, isActive: false }]).products[0]!.changes).toEqual(['isActive']);
  });
});

test('problems are reported, not guessed around', () => {
  const { products } = plan(['Name', 'Price', 'Availability'], [['', '100', ''], ['A', 'ask us', 'soon'], ['B', '100', 'Pre-order']]);
  expect(products.map((p) => [p.outcome, p.values.price, p.values.availability, p.notes])).toEqual([
    ['invalid', '100.00', 'UNKNOWN', ['No product name']],
    ['create', null, 'UNKNOWN', ['Could not read the price "ask us"', 'Could not read the availability "soon"']],
    ['create', '100.00', 'PREORDER', []],
  ]);
});

test('script links are dropped', () => {
  expect(plan(['Name', 'URL', 'Image'], [['A', 'javascript:alert(1)', 'data:text/html,x']]).products[0]!.values).toMatchObject({ productUrl: null, imageUrl: null });
});

test('a Status column decides what stays listed', () => {
  const { products } = plan(['Name', 'Price', 'Status'], [
    ['POLO', '700', 'ARCHIVED'], ['JEANS', '1500', 'ACTIVE'], ['SCARF', '300', ''],
  ]);
  expect(products.map((p) => [p.values.name, p.listed, p.outcome])).toEqual([
    ['POLO', false, 'create'], ['JEANS', true, 'create'], ['SCARF', true, 'create'],
  ]);
});

test('an archived row hides a product that was listed', () => {
  const { products } = plan(['Name', 'Price', 'Status'], [['FADED INDIGO BLUE', '1400', 'ARCHIVED']], [faded]);
  expect(products[0]).toMatchObject({ outcome: 'update', listed: false, changes: ['isActive'] });
});
