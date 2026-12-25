import { fold } from './text';

export type ConsentWord = 'agreed' | 'opted_out' | 'unknown';

const AGREED = new Set(['yes', 'y', 'true', '1', 'agreed', 'agree', 'opted in', 'opt in', 'optin', 'subscribed', 'consented', 'granted', 'accepted', 'হ্যাঁ', 'হ্যা', 'জি', 'রাজি', 'সম্মত']);
const OPTED_OUT = new Set(['opted out', 'opt out', 'optout', 'unsubscribed', 'unsubscribe', 'stop', 'revoked', 'withdrawn', 'blocked', 'do not contact', 'dnc']);

/**
 * Reads a consent cell. "No" is not an opt-out: the person never agreed, which
 * is the same as unknown. Anything unclear is unknown too, never a yes.
 */
export function readConsent(value: string): ConsentWord {
  const word = fold(value);
  if (AGREED.has(word)) return 'agreed';
  if (OPTED_OUT.has(word)) return 'opted_out';
  return 'unknown';
}

/** Offered as suggestions. Free text is allowed. */
export const CONSENT_SOURCES = [
  'Website form',
  'Checkout checkbox',
  'WhatsApp message',
  'Facebook or Instagram message',
  'In-store sign-up',
  'Phone call',
] as const;

const NOT_CONSENT = /\b(old|past|previous|existing|order(ed|s)?|bought|purchase[ds]?|buyers?|customers?|contacts?|imported?|phone ?book|facebook ads?|purchased list)\b/i;
const CLEARLY_A_YES = /\b(form|checkbox|check ?box|tick|message|messenger|whatsapp|instagram|sign ?-?up|signed|sms|email|call|said|asked|agreed|consent|opt ?-?in|subscri\w+)\b/i;

/**
 * "Old customers" or "past order" describe a relationship, not a yes. This
 * catches the honest mistake before it becomes a consent record.
 */
export function soundsLikeNoConsent(source: string): boolean {
  return NOT_CONSENT.test(source) && !CLEARLY_A_YES.test(source);
}

export const NOT_A_YES = 'An old order or a saved number is not a yes. Write where they agreed to get messages.';
