import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
} from 'docx';
import {
  extractTablesFromHtml,
  matrixToParsedTable,
  parseDocxArrayBuffer,
  parseExcelArrayBuffer,
} from '../src/lib/officeImport';
import {
  mapTableToImportRows,
  parseCsvToTable,
  parseFreeformStudentLine,
} from '../src/lib/importer';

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

describe('DOCX vs CSV parity for 40 numbered 10-digit roll-number entries', () => {
  const sampleEntries: Array<{ roll: string; name: string }> = [
    { roll: '0024100001', name: 'Aarav Kumar Sharma' },
    { roll: '0024100002', name: 'Ananya Nair' },
    { roll: '0024100003', name: 'José García-López' },
    { roll: '0024100004', name: "Maya D'Souza" },
    { roll: '0024100005', name: 'आरव वर्मा' },
    ...Array.from({ length: 35 }, (_, idx) => {
      const n = idx + 6;
      const firstLetter = String.fromCharCode(65 + Math.floor(idx / 5));
      const secondLetter = String.fromCharCode(97 + (idx % 26));
      return {
        roll: `002410${String(n).padStart(4, '0')}`,
        name: `Sample Student ${firstLetter}${secondLetter} Rao`,
      };
    }),
  ];

  async function buildDocxBuffer(mode: 'numbered' | 'table'): Promise<ArrayBuffer> {
    const children =
      mode === 'numbered'
        ? [
            new Paragraph({
              text: "IT batch 1 Students who didn't receive their login credentials.",
              heading: HeadingLevel.HEADING_1,
            }),
            new Paragraph({ text: '' }),
            ...sampleEntries.map(
              (entry, idx) =>
                new Paragraph({
                  children: [new TextRun(`${idx + 1}. ${entry.roll} - ${entry.name}`)],
                }),
            ),
          ]
        : [
            new Paragraph({
              text: 'IT Batch 1 Roster',
              heading: HeadingLevel.HEADING_1,
            }),
            new Table({
              rows: [
                new TableRow({
                  children: [
                    new TableCell({ children: [new Paragraph('Roll Number')] }),
                    new TableCell({ children: [new Paragraph('Student Name')] }),
                  ],
                }),
                ...sampleEntries.map(
                  (entry) =>
                    new TableRow({
                      children: [
                        new TableCell({ children: [new Paragraph(entry.roll)] }),
                        new TableCell({ children: [new Paragraph(entry.name)] }),
                      ],
                    }),
                ),
              ],
            }),
          ];

    const doc = new Document({ sections: [{ children }] });
    const bytes = await Packer.toBuffer(doc);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }

  it('produces identical 40 roll-number/name pairs in order for numbered DOCX and CSV', async () => {
    const docxBuffer = await buildDocxBuffer('numbered');
    const docxRes = await parseDocxArrayBuffer(docxBuffer);
    expect(docxRes.mode).toBe('text');
    expect(docxRes.textRows).toHaveLength(40);
    expect(docxRes.headingsDetected).toBeGreaterThanOrEqual(1);

    const csvText = [
      'Roll Number,Student Name',
      ...sampleEntries.map((e) => `${e.roll},"${e.name}"`),
    ].join('\n');
    const csvTable = parseCsvToTable(csvText);
    const csvRows = mapTableToImportRows(csvTable, csvTable.detectedMapping);
    expect(csvRows).toHaveLength(40);

    const docxPairs = (docxRes.textRows ?? []).map((r) => ({
      rollNumber: r.rollNumber,
      name: r.name,
      flagged: r.flaggedReasons,
      duplicate: r.duplicateType,
    }));
    const csvPairs = csvRows.map((r) => ({
      rollNumber: r.rollNumber,
      name: r.name,
      flagged: r.flaggedReasons,
      duplicate: r.duplicateType,
    }));

    expect(docxPairs).toEqual(csvPairs);
    // Preserve leading zeroes & Unicode without false flags
    expect(docxPairs[0].rollNumber).toBe('0024100001');
    expect(docxPairs[2].name).toBe('José García-López');
    expect(docxPairs[4].name).toBe('आरव वर्मा');
    expect(docxPairs.every((p) => p.flagged.length === 0 && !p.duplicate)).toBe(true);
  });

  it('extracts the exact same 40 pairs from a DOCX table', async () => {
    const tableDocx = await buildDocxBuffer('table');
    const res = await parseDocxArrayBuffer(tableDocx);
    expect(res.mode).toBe('table');
    expect(res.table).toBeDefined();
    const rows = mapTableToImportRows(res.table!, res.table!.detectedMapping);
    expect(rows.map((r) => [r.rollNumber, r.name])).toEqual(
      sampleEntries.map((e) => [e.roll, e.name]),
    );
  });

  it('flags genuinely missing fields and keeps them editable without dropping them', () => {
    const missingName = parseFreeformStudentLine('7. 0024100099 -');
    expect(missingName.rollNumber).toBe('0024100099');
    expect(missingName.name).toBe('');
    expect(missingName.flaggedReasons).toContain('Missing student name');

    const missingRoll = parseFreeformStudentLine('8. - Kiran Desai');
    expect(missingRoll.rollNumber).toBe('');
    expect(missingRoll.name).toBe('Kiran Desai');
    expect(missingRoll.flaggedReasons).toContain('Missing roll number');
  });
});
