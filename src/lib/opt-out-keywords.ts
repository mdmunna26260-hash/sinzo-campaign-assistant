import { fold } from './text';

/**
 * Finds an opt-out keyword in what a customer wrote. This only suggests: "don't
 * stop, I love it" also matches, so a person confirms before anything changes.
 */
export function findOptOutKeyword(text: string | null | undefined, keywords: readonly string[]): string | null {
  const haystack = ` ${fold(text ?? '')} `;
  if (haystack.trim() === '') return null;
  for (const keyword of keywords) {
    const needle = fold(keyword);
    if (needle && haystack.includes(` ${needle} `)) return keyword;
  }
  return null;
}
