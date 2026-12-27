export type CsvCell = string | number | boolean | null | undefined;

const INJECTION_PREFIX = /^[=+\-@\t\r]/;

export function escapeCsvCell(value: CsvCell): string {
  if (value === null || value === undefined) {
    return '';
  }

  let str = String(value);
  if (typeof value === 'string' && INJECTION_PREFIX.test(str)) {
    str = `'${str}`;
  }

  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(headers: string[], rows: CsvCell[][]): string {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(',');
  const bodyLines = rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(','));
  const lines = [headerLine, ...bodyLines];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function csvFilename(kind: string, businessDateIso: string): string {
  return `fresh-inventory_${kind}_${businessDateIso.slice(0, 10)}.csv`;
}
