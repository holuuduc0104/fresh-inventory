import { describe, expect, it } from 'vitest';
import { csvFilename, escapeCsvCell, toCsv } from './csv.js';

describe('csv utility', () => {
  it('prefixes UTF-8 BOM and joins lines with CRLF', () => {
    const output = toCsv(
      ['Name', 'Qty'],
      [
        ['Dairy item', 12],
        ['Eggs, large', 6],
      ],
    );
    expect(output.startsWith('\uFEFF')).toBe(true);
    expect(output).toBe('\uFEFFName,Qty\r\nDairy item,12\r\n"Eggs, large",6\r\n');
  });

  it('escapes quotes and newlines per RFC 4180', () => {
    expect(escapeCsvCell('Said "ok"\nnext')).toBe('"Said ""ok""\nnext"');
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
  });

  it('neutralizes CSV formula injection prefixes on string cells', () => {
    expect(escapeCsvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-cmd|calc')).toBe("'-cmd|calc");
    expect(escapeCsvCell('@SUM(1,2)')).toBe('"\'@SUM(1,2)"');
    expect(escapeCsvCell(-5)).toBe('-5');
  });

  it('formats filenames using business date', () => {
    expect(csvFilename('daily-performance', '2017-07-19T00:00:00.000Z')).toBe(
      'fresh-inventory_daily-performance_2017-07-19.csv',
    );
  });
});
