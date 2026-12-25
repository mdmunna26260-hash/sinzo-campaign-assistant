const BANGLA_ZERO = 0x09e6;
const ARABIC_ZERO = 0x0660;
const PERSIAN_ZERO = 0x06f0;

/** Turns ০১৭ and other non-Latin digits into 017. */
export function toAsciiDigits(text: string): string {
  return text.replace(/[\u09e6-\u09ef\u0660-\u0669\u06f0-\u06f9]/g, (char) => {
    const code = char.charCodeAt(0);
    const zero = code >= BANGLA_ZERO ? BANGLA_ZERO : code >= PERSIAN_ZERO ? PERSIAN_ZERO : ARABIC_ZERO;
    return String(code - zero);
  });
}

/** Trims, collapses inner whitespace and returns null for nothing. */
export function clean(value: string | null | undefined): string | null {
  const text = (value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  return text === '' ? null : text;
}

/** Same as clean, but keeps line breaks. */
export function cleanMultiline(value: string | null | undefined): string | null {
  const text = (value ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text === '' ? null : text;
}

/** For comparing headers, tags and keywords regardless of case and punctuation. */
export function fold(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

/** Splits "vip, Dhaka; new" into unique tags. Keeps the first spelling seen. */
export function parseTags(value: string | null | undefined): string[] {
  const seen = new Map<string, string>();
  for (const part of (value ?? '').split(/[,;|\n]|:::/)) {
    const tag = clean(part)?.replace(/^\*\s*/, '').slice(0, 40);
    if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
  }
  return [...seen.values()];
}

export function mergeTags(current: readonly string[], extra: readonly string[]): string[] {
  const known = new Set(current.map((tag) => tag.toLowerCase()));
  const added = extra.filter((tag) => !known.has(tag.toLowerCase()));
  return [...current, ...added];
}

export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

export function truncate(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}
