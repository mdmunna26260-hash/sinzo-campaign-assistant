import writeExcelFile from 'write-excel-file/node';
import type { Cell } from '@/lib/csv';

export type SheetContent = {
  name: string;
  /** The first row is the header. */
  rows: readonly (readonly Cell[])[];
  widths?: readonly number[];
};

/** Every cell is written as text or a number, so nothing runs as a formula and phone numbers keep all digits. */
export async function toExcel(sheets: readonly SheetContent[]): Promise<Buffer> {
  return writeExcelFile(
    sheets.map((sheet) => ({
      // Excel allows 31 characters and none of : \ / ? * [ ]
      sheet: sheet.name.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31),
      columns: sheet.widths?.map((width) => ({ width })),
      stickyRowsCount: 1,
      data: sheet.rows.map((row, index) =>
        row.map((cell) => {
          if (cell === null || cell === undefined || cell === '') return null;
          const style = index === 0 ? ({ fontWeight: 'bold' } as const) : {};
          return typeof cell === 'number' ? { value: cell, type: Number, ...style } : { value: cell, type: String, ...style };
        }),
      ),
    })),
  ).toBuffer();
}
