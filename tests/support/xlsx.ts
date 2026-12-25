import readXlsxFile from 'read-excel-file/node';

export type ReadSheet = { sheet: string; rows: unknown[][] };

/** Every sheet of a workbook, in order. */
export async function readXlsx(file: Buffer): Promise<ReadSheet[]> {
  const sheets = await readXlsxFile(file);
  return (sheets as unknown as { sheet: string; data: unknown[][] }[]).map(({ sheet, data }) => ({ sheet, rows: data }));
}
