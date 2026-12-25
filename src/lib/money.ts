import { toAsciiDigits } from './text';

/** "৳1,400", "BDT 1400.00" and "1400/-" all become "1400.00". Null when unsure. */
export function parsePrice(input: string): string | null {
  const amount = toAsciiDigits(input).replace(/৳|bdt|tk\.?|taka|টাকা|\/-|\s/gi, '');
  // "1.400,50" uses the comma for decimals. Reading it as 1.40 would be wrong.
  if (/\..*,/.test(amount)) return null;
  const text = amount.replace(/,(?=\d{2,3}(\D|$))/g, '');
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) && value < 1e10 ? value.toFixed(2) : null;
}

export function formatPrice(value: string | number | null | undefined, currency = 'BDT'): string {
  if (value === null || value === undefined || value === '') return '';
  const amount = Number(value);
  const digits = Number.isInteger(amount) ? 0 : 2;
  const number = amount.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return currency === 'BDT' ? `৳${number}` : `${currency} ${number}`;
}
