/** Reads fields from a submitted form. Files and missing fields count as empty. */
export function text(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === 'string' ? value : '';
}

export const flag = (data: FormData, name: string): boolean => data.get(name) === 'on' || data.get(name) === 'true';

export const texts = (data: FormData, name: string): string[] => data.getAll(name).filter((value): value is string => typeof value === 'string' && value !== '');

/** A value from a fixed list. Anything else becomes the fallback. */
export function oneOf<T extends string>(value: string | string[] | undefined | null, allowed: readonly T[], fallback: T): T;
export function oneOf<T extends string>(value: string | string[] | undefined | null, allowed: readonly T[]): T | undefined;
export function oneOf<T extends string>(value: string | string[] | undefined | null, allowed: readonly T[], fallback?: T): T | undefined {
  const text = Array.isArray(value) ? value[0] : value;
  return allowed.find((item) => item === text) ?? fallback;
}

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export const param = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''));

export function pageOf(value: string | string[] | undefined): number {
  const page = Number(param(value));
  return Number.isInteger(page) && page > 0 && page < 100_000 ? page : 1;
}

/** Builds a link that keeps the current filters. */
export function withParams(path: string, params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams(Object.entries(params).flatMap(([key, value]) => (value === undefined || value === '' ? [] : [[key, String(value)]])));
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}
