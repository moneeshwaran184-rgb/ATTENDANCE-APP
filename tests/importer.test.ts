import { describe, expect, it } from 'vitest';
import {
  annotateDuplicates,
  detectColumnMapping,
  isLikelyNonStudentLine,
  mapTableToImportRows,
  parseCsvToTable,
  parseFreeformStudentLine,
  parseOcrLinesToRows,
  parsePlainTextRoster,
  suggestClassNameFromFilename,
} from '../src/lib/importer';
import { groupPdfTextItemsIntoLines } from '../src/lib/pdfImport';

describe('CSV and table parsing', () => {
  it('detects headings, removes blank rows, and maps common columns', () => {
    const csv = [
      '\uFEFFRoll Number,Student Name,Register Number',
      '1,Aarav Patel,CS2401',
      ',,',
      '2,"Chen, Maya",CS2402',
      '3,Omar Hassan,CS2403',
    ].join('\n');

    const table = parseCsvToTable(csv);
    expect(table.blankRowsRemoved).toBe(1);
    expect(table.detectedMapping.hasHeader).toBe(true);
    expect(table.detectedMapping.rollCol).toBe(0);
    expect(table.detectedMapping.nameCol).toBe(1);
    expect(table.detectedMapping.idCol).toBe(2);

    const rows = mapTableToImportRows(table, table.detectedMapping);
    expect(rows).toHaveLength(3);
    expect(rows[1].name).toBe('Chen, Maya');
    expect(rows[1].rollNumber).toBe('2');
    expect(rows[1].studentId).toBe('CS2402');
  });

  it('handles semicolon and tab delimiters and warns on unclosed quotes', () => {
    const tsv = 'Name\tRoll No\tID\nPriya Nair\t04\tREG04\n"Broken Quote\t05\tREG05';
    const parsed = parseCsvToTable(tsv);
    expect(parsed.delimiter).toBe('\t');
    expect(parsed.warnings.some((w) => w.toLowerCase().includes('quote'))).toBe(true);
  });

  it('infers columns when no header row exists', () => {
    const csv = ['01,Alex Rivera,CS101', '02,Maya Lin,CS102', '03,Lucas Meyer,CS103'].join('\n');
    const table = parseCsvToTable(csv);
    const mapping = detectColumnMapping(table.rows);
    expect(mapping.hasHeader).toBe(false);
    expect(mapping.rollCol).toBe(0);
    expect(mapping.nameCol).toBe(1);
    expect(mapping.idCol).toBe(2);
  });

  it('flags missing names without silently dropping rows', () => {
    const csv = 'Name,Roll\nAlex Rivera,1\n,2\nMaya Lin,3';
    const table = parseCsvToTable(csv);
    const rows = mapTableToImportRows(table, table.detectedMapping);
    expect(rows).toHaveLength(3);
    expect(rows[1].excluded).toBe(true);
    expect(rows[1].flaggedReasons).toContain('Missing student name');
  });
});

describe('Plain text and freeform roster parsing', () => {
  it('parses numbered, bulleted, and comma formats while flagging headings', () => {
    const txt = [
      'Department of Computer Science',
      'Attendance Sheet',
      'Page 1 of 2',
      '1. Aisha Rahman',
      '02) Daniel Brooks',
      '• Sofia Morales',
      '04, Priya Nair',
      '05 - CS2405 - Ethan Kim',
      '',
    ].join('\n');

    const result = parsePlainTextRoster(txt);
    expect(result.blankRowsRemoved).toBe(1);
    expect(result.headingsDetected).toBe(3);

    const active = result.rows.filter((r) => !r.excluded);
    expect(active.map((r) => r.name)).toEqual([
      'Aisha Rahman',
      'Daniel Brooks',
      'Sofia Morales',
      'Priya Nair',
      'Ethan Kim',
    ]);
    expect(active[0].rollNumber).toBe('1');
    expect(active[4].rollNumber).toBe('05');
    expect(active[4].studentId).toBe('CS2405');
  });

  it('preserves "Last, First" format without digits as a single name', () => {
    const parsed = parseFreeformStudentLine('Rivera, Alex');
    expect(parsed.name).toBe('Rivera, Alex');
    expect(parsed.rollNumber).toBe('');
  });

  it('detects common document headers and page footers', () => {
    expect(isLikelyNonStudentLine('Page 2 of 4')).toBe(true);
    expect(isLikelyNonStudentLine('STUDENT ATTENDANCE REGISTER')).toBe(true);
    expect(isLikelyNonStudentLine('Student Name')).toBe(true);
    expect(isLikelyNonStudentLine('Maya Lin')).toBe(false);
  });

  it('suggests clean class name from filename', () => {
    expect(suggestClassNameFromFilename('CS_101-Morning_Section.pdf')).toBe('CS 101 Morning Section');
  });
});

describe('Duplicate detection (never silently merges)', () => {
  it('marks duplicate names and duplicate IDs while keeping every row', () => {
    const parsed = parsePlainTextRoster([
      '01, CS001, Alex Rivera',
      '02, CS002, Alex Rivera',
      '03, CS001, Maya Lin',
    ].join('\n'));

    const annotated = annotateDuplicates(parsed.rows);
    expect(annotated).toHaveLength(3);
    expect(annotated[0].duplicateType).toBe('both');
    expect(annotated[1].duplicateType).toBe('name');
    expect(annotated[2].duplicateType).toBe('id');
  });
});

describe('OCR and PDF reading-order parsing', () => {
  it('flags low-confidence OCR rows and headings while keeping source page number', () => {
    const result = parseOcrLinesToRows([
      { text: 'Class Attendance Sheet', confidence: 95, pageNumber: 1 },
      { text: '01 Alex Rivera', confidence: 92, pageNumber: 1 },
      { text: '02 M@ya L1n', confidence: 58, pageNumber: 2 },
    ]);

    expect(result.rows[0].excluded).toBe(true);
    expect(result.rows[1].sourcePage).toBe(1);
    expect(result.rows[1].excluded).toBe(false);
    expect(result.rows[2].sourcePage).toBe(2);
    expect(result.rows[2].flaggedReasons.some((f) => f.includes('Low OCR confidence'))).toBe(true);
    expect(result.rows[2].flaggedReasons.some((f) => f.includes('symbols'))).toBe(true);
  });

  it('groups PDF text items into top-to-bottom left-to-right reading order', () => {
    const lines = groupPdfTextItemsIntoLines([
      { str: 'Rivera', transform: [1, 0, 0, 1, 90, 700] },
      { str: '01', transform: [1, 0, 0, 1, 20, 700] },
      { str: 'Alex', transform: [1, 0, 0, 1, 50, 700] },
      { str: 'Maya Lin', transform: [1, 0, 0, 1, 50, 680] },
      { str: '02', transform: [1, 0, 0, 1, 20, 680] },
    ]);

    expect(lines).toEqual(['01 Alex Rivera', '02 Maya Lin']);
  });
});
