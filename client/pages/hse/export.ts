import { buildExcelCsv, downloadCsvFile } from '#lib/data-exchange';

export type CsvColumn<T> = {
  key: string;
  label: string;
  value?: (row: T) => string;
};

/** Builds a formula-safe UTF-8 CSV (with BOM) so Excel opens Chinese headers cleanly. */
export function buildCsv<T extends Record<string, unknown>>(
  rows: T[],
  columns: CsvColumn<T>[],
): string {
  return buildExcelCsv(rows, columns);
}

export function downloadCsv(filename: string, csv: string) {
  downloadCsvFile(filename, csv);
}
