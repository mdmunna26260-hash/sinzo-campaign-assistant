export type Cell = string | number | null | undefined;

/**
 * Spreadsheets run cells that start with these characters as formulas. Names
 * and notes come from customers, so such cells get a leading apostrophe.
 */
const RISKY = /^[=+\-@\t\r]/;
const SAFE_NUMBER = /^[+-]?\d+(\.\d+)?$/;

export function guardCell(value: string): string {
  return RISKY.test(value) && !SAFE_NUMBER.test(value) ? `'${value}` : value;
}

/** Undoes guardCell, so an exported file can be imported again unchanged. */
export function unguardCell(value: string): string {
  return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

export function toCsv(rows: readonly (readonly Cell[])[]): string {
  const body = rows
    .map((row) =>
      row
        .map((cell) => {
          const text = guardCell(String(cell ?? ''));
          return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
        })
        .join(','),
    )
    .join('\r\n');
  // The byte order mark makes Excel read Bangla text correctly.
  return `\ufeff${body}\r\n`;
}
