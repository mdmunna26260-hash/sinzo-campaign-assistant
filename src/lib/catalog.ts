import type { Availability } from './message';

export type CatalogProduct = {
  id: string;
  sku: string | null;
  name: string;
  description: string | null;
  price: string | null;
  compareAtPrice: string | null;
  currency: string;
  availability: Availability;
  productUrl: string | null;
  imageUrl: string | null;
  category: string | null;
};

/** Field names and formats from Meta's product feed reference. */
export const CATALOG_COLUMNS = [
  'id', 'title', 'description', 'availability', 'condition', 'price', 'sale_price', 'link', 'image_link', 'brand', 'product_type', 'origin_country',
] as const;

/**
 * One row per product for the WhatsApp catalog. The phone's catalog is filled in
 * by hand; Meta Commerce Manager can read the same file. Unknown values stay
 * empty instead of being made up.
 */
export function catalogRows(products: readonly CatalogProduct[], originCountry: string | null): string[][] {
  return products.map((product) => {
    const money = (value: string | null) => (value ? `${value} ${product.currency}` : '');
    return [
      (product.sku ?? product.id).slice(0, 100),
      product.name.slice(0, 200),
      (product.description ?? '').slice(0, 9999),
      // "preorder" is only for shops Meta approved for it.
      product.availability === 'IN_STOCK' ? 'in stock' : 'out of stock',
      'new',
      money(product.compareAtPrice ?? product.price),
      product.compareAtPrice ? money(product.price) : '',
      product.productUrl ?? '',
      product.imageUrl ?? '',
      'Sinzo',
      product.category ?? '',
      originCountry ?? '',
    ];
  });
}

export type CatalogProblem = { productId: string; name: string; problems: string[] };

/** What to fix before adding products to the catalog. */
export function catalogProblems(products: readonly CatalogProduct[]): CatalogProblem[] {
  return products.flatMap((product) => {
    const problems: string[] = [];
    if (!product.imageUrl) problems.push('no picture');
    if (!product.price) problems.push('no price');
    if (!product.description) problems.push('no description');
    if (!product.productUrl) problems.push('no link');
    if (product.availability === 'PREORDER') problems.push('pre-order, listed as out of stock');
    if (product.availability === 'UNKNOWN') problems.push('stock not known, listed as out of stock');
    return problems.length ? [{ productId: product.id, name: product.name, problems }] : [];
  });
}
