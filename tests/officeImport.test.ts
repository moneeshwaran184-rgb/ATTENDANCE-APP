import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  extractTablesFromHtml,
  matrixToParsedTable,
  parseDocxArrayBuffer,
  parseExcelArrayBuffer,
} from '../src/lib/officeImport';
import { mapTableToImportRows } from '../src/lib/importer';

function buildSampleWorkbookBuffer(): ArrayBuffer {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Empty cover sheet (should be auto-skipped in favor of non-empty sheet)
  const emptySheet = XLSX.utils.aoa_to_sheet([['', '']]);
  XLSX.utils.book_append_sheet(wb, emptySheet, 'Cover');

  // Sheet 2: Title banner + blank row + roster table
  const sheet2 = XLSX.utils.aoa_to_sheet([
    ['Department of Computer Science Attendance List', '', ''],
    ['', '', ''],
    ['Roll Number', 'Student Name', 'Student ID'],
    ['01', 'Alex Rivera', 'CS2401'],
    ['02', 'Maya Lin', 'CS2402'],
    ['', '', ''],
    ['03', 'Omar Hassan', 'CS2403'],
  ]);
  XLSX.utils.book_append_sheet(wb, sheet2, 'CS101_Morning');

  // Sheet 3: Alternate worksheet
  const sheet3 = XLSX.utils.aoa_to_sheet([
    ['Name', 'Roll No'],
    ['Priya Nair', '10'],
    ['Daniel Brooks', '11'],
  ]);
  XLSX.utils.book_append_sheet(wb, sheet3, 'CS101_Evening');

  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return out;
}

describe('Excel (.xlsx) import', () => {
  it('picks the first non-empty sheet, skips title banners, removes blank rows, and maps columns', async () => {
    const buffer = buildSampleWorkbookBuffer();
    const res = await parseExcelArrayBuffer(buffer);

    expect(res.sheetNames).toEqual(['Cover', 'CS101_Morning', 'CS101_Evening']);
    expect(res.selectedSheet).toBe('CS101_Morning');
    expect(res.table.blankRowsRemoved).toBe(2);
    expect(res.table.detectedMapping.hasHeader).toBe(true);
    expect(res.table.detectedMapping.rollCol).toBe(0);
    expect(res.table.detectedMapping.nameCol).toBe(1);
    expect(res.table.detectedMapping.idCol).toBe(2);

    const rows = mapTableToImportRows(res.table, res.table.detectedMapping);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.name)).toEqual(['Alex Rivera', 'Maya Lin', 'Omar Hassan']);
    expect(res.table.warnings.some((w) => w.includes('3 sheets'))).toBe(true);

    // Verify user can switch to the alternate sheet cleanly
    const alt = matrixToParsedTable(res.sheetMatrices['CS101_Evening'], 'sheet');
    expect(alt.rows).toHaveLength(2);
    expect(alt.detectedMapping.nameCol).toBe(0);
    expect(alt.detectedMapping.rollCol).toBe(1);
  });

  it('rejects empty buffers with a friendly error message', async () => {
    await expect(parseExcelArrayBuffer(new ArrayBuffer(0))).rejects.toThrow(/empty/i);
  });
});

describe('Word (.docx) HTML table extraction & validation', () => {
  it('extracts multi-column tables cleanly from DOCX HTML', () => {
    const html = `
      <p>Class Attendance Roster</p>
      <table>
        <tr><th>Roll No.</th><th>Student Name</th><th>Register Number</th></tr>
        <tr><td>1</td><td>Sofia Morales</td><td>REG-01</td></tr>
        <tr><td>2</td><td>Ethan Kim</td><td>REG-02</td></tr>
      </table>
    `;
    const tables = extractTablesFromHtml(html);
    expect(tables).toHaveLength(1);

    const table = matrixToParsedTable(tables[0], 'docx-table');
    expect(table.detectedMapping.hasHeader).toBe(true);
    expect(table.detectedMapping.rollCol).toBe(0);
    expect(table.detectedMapping.nameCol).toBe(1);
    expect(table.detectedMapping.idCol).toBe(2);

    const rows = mapTableToImportRows(table, table.detectedMapping);
    expect(rows.map((r) => r.name)).toEqual(['Sofia Morales', 'Ethan Kim']);
  });

  it('gives a friendly error on empty or invalid DOCX files', async () => {
    await expect(parseDocxArrayBuffer(new ArrayBuffer(0))).rejects.toThrow(/empty/i);
    const junk = new TextEncoder().encode('not a real docx zip').buffer;
    await expect(parseDocxArrayBuffer(junk)).rejects.toThrow(/\.docx/i);
  });
});
