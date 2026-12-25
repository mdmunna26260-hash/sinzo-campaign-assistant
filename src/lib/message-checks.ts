import { count } from './text';
import {
  countCharacters,
  findTokens,
  MAX_MESSAGE_LENGTH,
  MESSAGE_VARIABLES,
  type MessageProduct,
} from './message';
import { findOptOutKeyword } from './opt-out-keywords';

export type SendMode = 'ONE_BY_ONE' | 'BROADCAST' | 'AUTO';

export type Check = {
  id: string;
  /** Errors stop the send list from being made. Warnings are advice. */
  level: 'error' | 'warning';
  text: string;
};

export type CheckInput = {
  body: string;
  mode: SendMode;
  products: readonly (MessageProduct & { isActive?: boolean; daysSinceUpdate?: number })[];
  staleAfterDays: number;
  optOutKeywords: readonly string[];
  /** Undefined until a segment is chosen. */
  audience?: { eligible: number; messagedRecently: number };
  listSize: number;
};

const SHORTENERS = /\b(bit\.ly|tinyurl\.com|t\.co|goo\.gl|cutt\.ly|rb\.gy|is\.gd|shorturl\.at|ow\.ly|rebrand\.ly)\b/i;
const LINK = /(?:https?:\/\/|www\.)[^\s{]+|\{\s*product_link(_\d+)?\s*\}/gi;
const EMOJI = /\p{Extended_Pictographic}/gu;

export const LONG_MESSAGE = 700;
const MANY_BY_HAND = 100;

export function checkMessage(input: CheckInput): Check[] {
  const { body, mode, products, audience } = input;
  const checks: Check[] = [];
  const add = (level: Check['level'], id: string, text: string) => checks.push({ level, id, text });

  if (body.trim() === '') {
    add('error', 'empty', 'Write the message first.');
    return checks;
  }
  const length = countCharacters(body);
  if (length > MAX_MESSAGE_LENGTH) {
    add('error', 'too-long', `Keep the message under ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters.`);
  }

  const tokens = findTokens(body);
  const known = new Set<string>(MESSAGE_VARIABLES);
  for (const raw of new Set(tokens.filter((token) => !known.has(token.key)).map((token) => token.raw))) {
    add('error', `unknown-${raw}`, `${raw} is not a variable. Use {name}, {product_name}, {price} or {product_link}.`);
  }

  const used = tokens.filter((token) => known.has(token.key));
  if (mode === 'BROADCAST' && used.some((token) => token.key === 'name')) {
    add(
      'error',
      'broadcast-name',
      'A broadcast sends everyone the same text, so {name} cannot be filled in. Remove it, or send one by one.',
    );
  }

  const seen = new Set<string>();
  for (const token of used) {
    if (token.key === 'name' || seen.has(token.raw)) continue;
    seen.add(token.raw);
    const product = products[token.position - 1];
    if (!product) {
      add(
        'error',
        `no-product-${token.raw}`,
        products.length === 0
          ? `Pick a product to fill in ${token.raw}, or remove it.`
          : `${token.raw} needs ${count(token.position, 'product')}, and you picked ${products.length}.`,
      );
    } else if (token.key === 'price' && product.price === null) {
      add('error', `no-price-${token.raw}`, `${product.name} has no price. Update the product or remove ${token.raw}.`);
    } else if (token.key === 'product_link' && !product.link) {
      add('error', `no-link-${token.raw}`, `${product.name} has no link. Update the product or remove ${token.raw}.`);
    }
  }

  for (const product of products) {
    if (product.isActive === false) {
      add('warning', `gone-${product.name}`, `${product.name} is no longer in your product list.`);
    } else if (product.availability === 'OUT_OF_STOCK') {
      add('warning', `sold-out-${product.name}`, `${product.name} is out of stock.`);
    } else if (product.availability === 'PREORDER') {
      add('warning', `preorder-${product.name}`, `${product.name} is on pre-order. Say when it ships.`);
    }
    if ((product.daysSinceUpdate ?? 0) > input.staleAfterDays) {
      add(
        'warning',
        `stale-${product.name}`,
        `${product.name} was last updated ${count(product.daysSinceUpdate!, 'day')} ago. Check the price and stock before sending.`,
      );
    }
  }

  if (!findOptOutKeyword(body, input.optOutKeywords)) {
    add('warning', 'no-opt-out', 'Tell people how to stop these messages.');
  }
  if (mode !== 'BROADCAST' && !used.some((token) => token.key === 'name')) {
    add('warning', 'no-name', 'Everyone gets the same text. Add {name} so it reads as written for one person.');
  }
  if (mode === 'AUTO') {
    add(
      'warning',
      'auto-risk',
      'Auto-send messages people by itself from a linked account. WhatsApp blocks accounts that message too fast or get reported, and the app cannot undo that. Keep the list small and answer anyone who replies.',
    );
  }
  if (length > LONG_MESSAGE) {
    add('warning', 'long', 'This is long for a chat message. Keep the main point near the top.');
  }
  if (SHORTENERS.test(body)) {
    add('warning', 'shortener', 'Short links hide where they lead and look like spam. Use the full Sinzo link.');
  }
  if ((body.match(LINK) ?? []).length > 2) {
    add('warning', 'links', 'More than two links looks like spam. Pick the ones that matter most.');
  }
  const shouting = body
    .replace(/\{[^}]*\}/g, ' ')
    .split(/\s+/)
    .filter((word) => /^[A-Z]{4,}[!?.,]*$/.test(word) && !findOptOutKeyword(word, input.optOutKeywords));
  if (shouting.length >= 3) add('warning', 'caps', 'Several words in capitals read as shouting.');
  if ((body.match(/[!！]/g) ?? []).length > 3) add('warning', 'exclamation', 'Fewer exclamation marks would look less like spam.');
  if ((body.match(EMOJI) ?? []).length > 6) add('warning', 'emoji', 'Fewer emoji would look less like spam.');

  if (audience) {
    if (audience.eligible === 0) {
      add('error', 'nobody', 'Nobody in this segment can be messaged. People need a recorded yes and must not have opted out.');
    }
    const tooMany = mode === 'BROADCAST' ? input.listSize : MANY_BY_HAND;
    if (audience.eligible > tooMany) {
      add(
        'warning',
        'bulk',
        `${count(audience.eligible, 'person', 'people')} is a large send. WhatsApp says its app is not for bulk messaging and bans accounts that people report${mode === 'ONE_BY_ONE' ? ', and it may limit messages to people who never reply' : ''}. Start with the customers most likely to want this.`,
      );
    }
    if (audience.messagedRecently > 0) {
      add(
        'warning',
        'recent',
        `${count(audience.messagedRecently, 'person', 'people')} here got another campaign in the last 7 days. Frequent messages lead to reports.`,
      );
    }
  }

  return checks.sort((a, b) => Number(b.level === 'error') - Number(a.level === 'error'));
}

export const hasErrors = (checks: readonly Check[]) => checks.some((check) => check.level === 'error');
