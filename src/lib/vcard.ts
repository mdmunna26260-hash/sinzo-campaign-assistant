export type VCardPerson = { name: string | null; phone: string; tags?: readonly string[] };

const escape = (text: string) =>
  text.replaceAll('\\', '\\\\').replaceAll(';', '\\;').replaceAll(',', '\\,').replace(/\r?\n/g, '\\n');

/** vCard lines hold at most 75 bytes. Longer ones continue after a space. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** A phone's contact app needs a name, so unnamed customers get one. */
export const contactLabel = (person: { name: string | null; phone: string }) =>
  person.name ?? `Customer ${person.phone.slice(-4)}`;

/** vCard 3.0, which both Android and iPhone import. */
export function toVCards(people: readonly VCardPerson[], group: string): string {
  return people
    .map((person) => {
      const label = escape(contactLabel(person));
      const categories = [group, ...(person.tags ?? [])].map(escape).join(',');
      return [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `N:;${label};;;`,
        `FN:${label}`,
        `TEL;TYPE=CELL:${person.phone}`,
        `CATEGORIES:${categories}`,
        'END:VCARD',
      ]
        .map(fold)
        .join('\r\n');
    })
    .join('\r\n')
    .concat(people.length ? '\r\n' : '');
}
