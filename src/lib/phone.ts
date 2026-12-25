import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';
import { toAsciiDigits } from './text';

export type PhoneOptions = {
  defaultCountry: string;
  /** Also accepts the made-up customers' numbers. Only on for demo data. */
  demoData?: boolean;
};

export type PhoneProblem = 'empty' | 'rounded' | 'several' | 'not_mobile' | 'invalid';

export type PhoneResult =
  | { ok: true; e164: string; country: string; foreign: boolean }
  | { ok: false; problem: PhoneProblem; message: string };

const BANGLADESH_MOBILE = /^\+8801[3-9]\d{8}$/;
/** No operator uses 011 today, so a message to a demo customer reaches nobody. */
const DEMO_MOBILE = /^\+88011\d{8}$/;

const fail = (problem: PhoneProblem, message: string): PhoneResult => ({ ok: false, problem, message });

/**
 * Turns whatever was typed or exported into E.164, or says what is wrong.
 * Never guesses missing digits.
 */
export function normalizePhone(input: unknown, { defaultCountry, demoData }: PhoneOptions): PhoneResult {
  const text = toAsciiDigits(String(input ?? ''))
    .normalize('NFKC')
    .trim()
    .replace(/^'+/, '') // Excel's "this is text" marker
    .replace(/^(tel|phone|mobile|whatsapp)\s*[:=]\s*/i, '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .trim();

  if (text === '') return fail('empty', 'No phone number');
  if (/^\d+([.,]\d+)?e\+?\d+$/i.test(text)) {
    return fail('rounded', 'Excel shortened this number and lost digits. Format the column as Text and export again.');
  }

  const digitsOnly = text.replace(/\.0+$/, '').replace(/\D/g, '');
  if (digitsOnly === '') return fail('invalid', 'Not a phone number');
  if (digitsOnly.length > 15 || /\d{6,}\s*[/,;|&]\s*\+?\d{6,}/.test(text)) {
    return fail('several', 'More than one number in this cell');
  }
  if (/[a-z]/i.test(text.replace(/\b(ext|x)\b.*$/i, ''))) return fail('invalid', 'Not a phone number');

  const country = defaultCountry as CountryCode;
  const international = text.startsWith('+') || digitsOnly.startsWith('00');
  // Without a plus, "17123456789" is far more likely a mistyped 017… number than
  // an American one, so only numbers that cannot be local are tried as foreign.
  const looksLocal = country === 'BD' && /^0?1/.test(digitsOnly);
  const candidates = international
    ? [`+${digitsOnly.replace(/^00/, '')}`]
    : looksLocal
      ? [digitsOnly]
      : [digitsOnly, `+${digitsOnly}`];

  for (const candidate of candidates) {
    // "+880 01712…" is a common slip: the 0 belongs to the local form only.
    const tidy = candidate.replace(/^\+8800(?=1\d{9}$)/, '+880');
    const parsed = parsePhoneNumberFromString(tidy, country);
    if (!parsed?.isValid()) continue;

    if (parsed.country === 'BD' && !BANGLADESH_MOBILE.test(parsed.number) && !(demoData && DEMO_MOBILE.test(parsed.number))) {
      return fail('not_mobile', 'Not a Bangladeshi mobile number (they start with 013 to 019)');
    }
    if (parsed.getType() === 'FIXED_LINE') return fail('not_mobile', 'This is a landline');
    return {
      ok: true,
      e164: parsed.number,
      country: parsed.country ?? '',
      foreign: parsed.country !== country,
    };
  }

  if (country === 'BD') {
    const local = digitsOnly.replace(/^(00)?880?/, '').replace(/^0/, '');
    if (/^1\d+$/.test(local) && local.length !== 10) {
      return fail('invalid', `${local.length < 10 ? 'Too few' : 'Too many'} digits: 01… numbers have 11`);
    }
    if (/^1[0-2]\d{8}$/.test(local)) {
      return fail('not_mobile', 'Not a Bangladeshi mobile number (they start with 013 to 019)');
    }
  }
  return fail('invalid', 'Not a valid phone number');
}

/** Reads pasted numbers, one per line or separated by commas. */
export function parsePhoneList(text: string, options: PhoneOptions) {
  const valid = new Set<string>();
  const invalid: string[] = [];
  for (const part of text.split(/[\n,;\t]+/)) {
    const raw = part.trim();
    if (!raw) continue;
    const result = normalizePhone(raw, options);
    if (result.ok) valid.add(result.e164);
    else invalid.push(raw);
  }
  return { valid: [...valid], invalid };
}

/** Finds the phone column by what is in it, for files whose headers don't say. */
export function findPhoneColumn(rows: readonly (readonly string[])[], options: PhoneOptions): number | null {
  const sample = rows.slice(0, 50);
  const width = Math.max(0, ...sample.map((row) => row.length));
  let best: { column: number; hits: number } | null = null;
  for (let column = 0; column < width; column += 1) {
    const hits = sample.filter((row) => normalizePhone(row[column], options).ok).length;
    if (hits > (best?.hits ?? 0)) best = { column, hits };
  }
  return best && best.hits >= sample.length / 2 ? best.column : null;
}
