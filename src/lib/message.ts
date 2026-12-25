import { formatPrice } from './money';

export type Availability = 'IN_STOCK' | 'OUT_OF_STOCK' | 'PREORDER' | 'UNKNOWN';

export type MessageProduct = {
  name: string;
  price: string | null;
  currency: string;
  link: string | null;
  availability: Availability;
};

export type MessageContext = {
  name: string | null;
  /** Used when a customer has no name: "there" gives "Hi there". */
  nameFallback: string;
  products: readonly MessageProduct[];
};

export const MESSAGE_VARIABLES = ['name', 'product_name', 'price', 'product_link'] as const;
/** Quick replies answer one person's question, so they can also mention stock. */
export const REPLY_VARIABLES = ['name', 'product_name', 'price', 'product_link', 'stock'] as const;

export const MAX_MESSAGE_LENGTH = 4000;

const TOKEN = /\{\s*([a-z][a-z_]*?)(?:_(\d{1,2}))?\s*\}/gi;

const STOCK_TEXT: Record<Availability, string> = {
  IN_STOCK: 'in stock',
  OUT_OF_STOCK: 'sold out right now',
  PREORDER: 'on pre-order',
  UNKNOWN: '',
};

export type Token = { raw: string; key: string; position: number };

/** {price} and {price_2} are the first and second product's price. */
export function findTokens(body: string): Token[] {
  return [...body.matchAll(TOKEN)].map((match) => ({
    raw: match[0],
    key: match[1]!.toLowerCase(),
    position: match[2] ? Number(match[2]) : 1,
  }));
}

function valueOf(token: Token, context: MessageContext): string | null {
  if (token.key === 'name') return context.name ?? context.nameFallback;
  const product = context.products[token.position - 1];
  if (!product) return null;
  switch (token.key) {
    case 'product_name':
      return product.name;
    case 'price':
      return formatPrice(product.price, product.currency) || null;
    case 'product_link':
      return product.link;
    case 'stock':
      return STOCK_TEXT[product.availability] || null;
    default:
      return null;
  }
}

/** Fills in the variables. Anything that cannot be filled stays visible and is listed in `missing`. */
export function renderMessage(body: string, context: MessageContext): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const text = body.replace(TOKEN, (raw, key: string, position?: string) => {
    const value = valueOf({ raw, key: key.toLowerCase(), position: position ? Number(position) : 1 }, context);
    if (value === null || value === '') {
      missing.add(raw);
      return raw;
    }
    return value;
  });
  return { text, missing: [...missing] };
}

/** Counts what a person sees as one character, including Bangla and emoji. */
export function countCharacters(text: string): number {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length;
  }
  return [...text].length;
}
