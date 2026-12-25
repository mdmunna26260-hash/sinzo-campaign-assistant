import { fold } from './text';

export type FieldSpec = {
  key: string;
  label: string;
  required?: boolean;
  /** Header names that mean this field, most specific first. */
  aliases: readonly string[];
};

export const CONTACT_FIELDS = [
  { key: 'phone', label: 'Phone number', required: true, aliases: ['phone number', 'mobile number', 'whatsapp number', 'phone 1 value', 'contact number', 'phone', 'mobile', 'whatsapp', 'cell', 'msisdn', 'contact no', 'number', 'মোবাইল নম্বর', 'ফোন নম্বর', 'মোবাইল', 'ফোন', 'নম্বর'] },
  { key: 'name', label: 'Name', aliases: ['full name', 'customer name', 'name', 'first name', 'given name', 'customer', 'নাম'] },
  { key: 'lastName', label: 'Last name (added after the name)', aliases: ['last name', 'family name', 'surname'] },
  { key: 'tags', label: 'Tags', aliases: ['tags', 'tag', 'labels', 'label', 'group membership', 'groups'] },
  { key: 'segmentLabel', label: 'Customer type', aliases: ['customer type', 'segment', 'type', 'group', 'category'] },
  { key: 'consentStatus', label: 'Agreed to messages?', aliases: ['consent status', 'consent', 'opt in status', 'opt in', 'optin', 'opted in', 'marketing consent', 'permission', 'subscribed', 'agreed', 'সম্মতি'] },
  { key: 'consentSource', label: 'Where they agreed', aliases: ['consent source', 'opt in source', 'optin source', 'source of consent', 'source'] },
  { key: 'consentDate', label: 'When they agreed', aliases: ['consent date', 'opt in date', 'optin date', 'date of consent', 'agreed on', 'subscribed at', 'timestamp'] },
  { key: 'lastPurchaseOn', label: 'Last purchase date', aliases: ['last purchase date', 'last purchase', 'last order date', 'last order', 'order date', 'purchase date', 'date'] },
  { key: 'notes', label: 'Notes', aliases: ['notes', 'note', 'comments', 'comment', 'remarks', 'address', 'delivery address', 'shipping address', 'মন্তব্য'] },
] as const satisfies readonly FieldSpec[];

export const OPT_OUT_FIELDS = [
  CONTACT_FIELDS[0],
  { key: 'message', label: 'What they wrote', aliases: ['message', 'reply', 'text', 'keyword', 'reason', 'বার্তা'] },
  { key: 'date', label: 'Date they asked', aliases: ['opt out date', 'date', 'timestamp', 'time', 'তারিখ'] },
  { key: 'notes', label: 'Notes', aliases: ['notes', 'note', 'comment', 'remarks'] },
] as const satisfies readonly FieldSpec[];

export const PRODUCT_FIELDS = [
  { key: 'name', label: 'Product name', required: true, aliases: ['product name', 'product title', 'title', 'name', 'product', 'item name'] },
  { key: 'sku', label: 'SKU', aliases: ['variant sku', 'product sku', 'sku', 'product code', 'item code', 'code', 'id'] },
  { key: 'price', label: 'Price now', aliases: ['sale price', 'selling price', 'current price', 'discount price', 'variant price', 'price bdt', 'price', 'regular price', 'unit price', 'amount'] },
  { key: 'compareAtPrice', label: 'Price before discount', aliases: ['compare at price', 'variant compare at price', 'original price', 'old price', 'regular price', 'mrp', 'list price', 'price'] },
  { key: 'currency', label: 'Currency', aliases: ['currency', 'currency code'] },
  { key: 'availability', label: 'Availability', aliases: ['availability', 'stock status', 'in stock', 'available', 'is in stock'] },
  { key: 'stockQty', label: 'Stock quantity', aliases: ['stock quantity', 'variant inventory qty', 'inventory quantity', 'total stock', 'quantity', 'stock', 'qty', 'inventory'] },
  { key: 'description', label: 'Description', aliases: ['description', 'body html', 'short description', 'details'] },
  { key: 'imageUrl', label: 'Picture link', aliases: ['image url', 'image link', 'image src', 'main image', 'thumbnail', 'image', 'images', 'photo', 'picture'] },
  { key: 'productUrl', label: 'Product link', aliases: ['product url', 'product link', 'url', 'link', 'permalink', 'slug', 'handle'] },
  { key: 'category', label: 'Category', aliases: ['product category', 'category', 'categories', 'collection', 'product type', 'type'] },
  // "Status" in a shop export: ARCHIVED/DRAFT rows stay out of the shop.
  { key: 'isActive', label: 'Listed in the shop', aliases: ['status', 'active', 'published', 'visibility'] },
] as const satisfies readonly FieldSpec[];

export type ContactField = (typeof CONTACT_FIELDS)[number]['key'];
export type OptOutField = (typeof OPT_OUT_FIELDS)[number]['key'];
export type ProductField = (typeof PRODUCT_FIELDS)[number]['key'];

/** Also splits "compareAtPrice" into words. */
const foldHeader = (header: string) => fold(header.replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2'));

/** Field name to column index. Null means the file does not have it. */
export type Mapping<K extends string> = Record<K, number | null>;

/** Best guess for each field. An exact header match wins over a partial one. */
export function guessMapping<K extends string>(
  headers: readonly string[],
  fields: readonly (FieldSpec & { key: K })[],
): Mapping<K> {
  const folded = headers.map(foldHeader);
  const taken = new Set<number>();
  const mapping = Object.fromEntries(fields.map((field) => [field.key, null])) as Mapping<K>;

  const claim = (matches: (header: string, alias: string) => boolean) => {
    // Rank by alias position first, so "sale price" beats "price" for the price field.
    const options = fields.flatMap((field) =>
      field.aliases.flatMap((alias, rank) =>
        folded.flatMap((header, column) => (header && matches(header, fold(alias)) ? [{ field: field.key, column, rank }] : [])),
      ),
    );
    for (const option of options.sort((a, b) => a.rank - b.rank)) {
      if (mapping[option.field] === null && !taken.has(option.column)) {
        mapping[option.field] = option.column;
        taken.add(option.column);
      }
    }
  };

  claim((header, alias) => header === alias);
  // Short words such as "type" or "code" appear in unrelated headers, so they
  // need an exact match. "Your name" is common enough in form exports to allow.
  claim((header, alias) => (alias.length > 4 || alias === 'name') && ` ${header} `.includes(` ${alias} `));
  return mapping;
}

export function cellOf(row: readonly string[], column: number | null | undefined): string {
  return column === null || column === undefined ? '' : (row[column] ?? '').trim();
}
