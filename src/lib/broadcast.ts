export type Batch<T> = { number: number; name: string; people: T[] };

/** Names broadcast lists so they can be found again on the phone. */
export function listName(base: string, number: number, total: number): string {
  const room = total > 1 ? 40 - ` ${number}`.length : 40;
  const short = [...base.trim()].slice(0, room).join('').trim();
  return total > 1 ? `${short} ${number}` : short;
}

export function intoLists<T>(people: readonly T[], size: number, base: string): Batch<T>[] {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('List size must be a positive whole number');
  const total = Math.ceil(people.length / size);
  return Array.from({ length: total }, (_, index) => ({
    number: index + 1,
    name: listName(base, index + 1, total),
    people: people.slice(index * size, (index + 1) * size),
  }));
}
