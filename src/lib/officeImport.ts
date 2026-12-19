import type { ImportRow, ParsedTableResult } from '../types';
import {
  detectColumnMapping,
  isLikelyNonStudentLine,
  parsePlainTextRoster,
} from './importer';

export interface ExcelImportResult {
  sheetNames: string[];
  selectedSheet: string;
  table: ParsedTableResult;
  /** Raw matrices per sheet so user can switch sheets without re-reading the file */
  sheetMatrices: Record<string, string[][]>;
}

export interface DocxImportResult {
  mode: 'table' | 'text';
  tablesFound: number;
  table?: ParsedTableResult;
  textRows?: ImportRow[];
  blankRowsRemoved: number;
  headingsDetected: number;
  warnings: string[];
}

/**
 * Convert a 2D array of string cells (from Excel sheet or DOCX table) into a ParsedTableResult
 * ready for the existing column-mapping & duplicate-review UI.
 */
export function matrixToParsedTable(
  rawMatrix: string[][],
  delimiter = 'cell',
  initialWarnings: string[] = [],
): ParsedTableResult {
  const warnings = [...initialWarnings];
  const nonEmpty: string[][] = [];
  let blankRowsRemoved = 0;

  for (const row of rawMatrix) {
    const cleaned = row.map((cell) => String(cell ?? '').replace(/\s+/g, ' ').trim());
    if (cleaned.every((c) => c.length === 0)) {
      blankRowsRemoved++;
      continue;
    }
    nonEmpty.push(cleaned);
  }

  if (nonEmpty.length === 0) {
    return {
      headers: [],
      rows: [],
      delimiter,
      detectedMapping: { nameCol: 0, rollCol: null, idCol: null, hasHeader: false },
      blankRowsRemoved,
      warnings: [...warnings, 'No non-empty rows found in this sheet/table.'],
    };
  }

  // Skip leading single-cell title banner rows (e.g. "Department of CS — Attendance List")
  // when followed by a multi-column header/data block.
  let startIdx = 0;
  while (startIdx < nonEmpty.length - 1) {
    const filled = nonEmpty[startIdx].filter((c) => c.length > 0);
    const nextFilled = nonEmpty[startIdx + 1].filter((c) => c.length > 0);
    if (
      filled.length === 1 &&
      nextFilled.length >= 2 &&
      (isLikelyNonStudentLine(filled[0]) || filled[0].split(/\s+/).length >= 3)
    ) {
      startIdx++;
    } else {
      break;
    }
  }

  const trimmed = nonEmpty.slice(startIdx);
  const maxCols = Math.max(...trimmed.map((r) => r.length));
  const padded = trimmed.map((r) => {
    const copy = [...r];
    while (copy.length < maxCols) copy.push('');
    return copy;
  });

  const detectedMapping = detectColumnMapping(padded);
  const headers = detectedMapping.hasHeader
    ? padded[0].map((h, i) => h || `Column ${i + 1}`)
    : Array.from({ length: maxCols }, (_, i) => `Column ${i + 1}`);
  const dataRows = detectedMapping.hasHeader ? padded.slice(1) : padded;

  return {
    headers,
    rows: dataRows,
    delimiter,
    detectedMapping,
    blankRowsRemoved,
    warnings,
  };
}

/**
 * Parse an Excel / OpenDocument spreadsheet (.xlsx, .xls, .ods) completely locally on-device.
 * Dynamically imports SheetJS so startup JS stays tiny on low-end phones.
 */
export async function parseExcelArrayBuffer(
  buffer: ArrayBuffer,
  preferredSheet?: string,
): Promise<ExcelImportResult> {
  if (buffer.byteLength === 0) {
    throw new Error('This spreadsheet file is empty.');
  }

  const XLSX = await import('xlsx');

  let workbook: import('xlsx').WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    if (/password|encrypt/i.test(detail)) {
      throw new Error(
        'This spreadsheet is password-protected. Please remove the password or save an unprotected copy first.',
      );
    }
    throw new Error(
      'This spreadsheet could not be read. Please verify it is a valid .xlsx, .xls, or .ods file (or export it as CSV).',
    );
  }

  const sheetNames = workbook.SheetNames ?? [];
  if (sheetNames.length === 0) {
    throw new Error('This spreadsheet does not contain any sheets.');
  }

  const sheetMatrices: Record<string, string[][]> = {};
  for (const name of sheetNames) {
    const ws = workbook.Sheets[name];
    if (!ws) {
      sheetMatrices[name] = [];
      continue;
    }
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
      raw: false,
      blankrows: true,
    });
    sheetMatrices[name] = rawRows.map((row) =>
      Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : [],
    );
  }

  const selectedSheet =
    preferredSheet && sheetNames.includes(preferredSheet)
      ? preferredSheet
      : // Pick first sheet that has non-empty data
        sheetNames.find((n) => sheetMatrices[n].some((r) => r.some((c) => c.length > 0))) ??
        sheetNames[0];

  const warnings: string[] = [];
  if (sheetNames.length > 1) {
    warnings.push(
      `This workbook has ${sheetNames.length} sheets. Currently showing "${selectedSheet}" — you can switch sheets above.`,
    );
  }

  const table = matrixToParsedTable(sheetMatrices[selectedSheet] ?? [], 'sheet', warnings);

  return {
    sheetNames,
    selectedSheet,
    table,
    sheetMatrices,
  };
}

/**
 * Extract HTML tables from a DOCX-generated HTML string into 2D string matrices.
 */
export function extractTablesFromHtml(html: string): string[][][] {
  if (typeof DOMParser === 'undefined') return [];
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const tables = Array.from(doc.querySelectorAll('table'));

  return tables
    .map((table) =>
      Array.from(table.querySelectorAll('tr')).map((tr) =>
        Array.from(tr.querySelectorAll('th, td')).map((cell) =>
          (cell.textContent ?? '').replace(/\s+/g, ' ').trim(),
        ),
      ),
    )
    .filter((matrix) => matrix.some((row) => row.some((c) => c.length > 0)));
}

/**
 * Parse a Word .docx file completely locally on-device.
 * - If the document contains tables, merges compatible tables (or selects the largest roster table)
 *   and returns tabular data so the user can map columns.
 * - Otherwise extracts raw text lines and parses numbered/bulleted/plain student lists.
 */
export async function parseDocxArrayBuffer(buffer: ArrayBuffer): Promise<DocxImportResult> {
  if (buffer.byteLength === 0) {
    throw new Error('This Word document is empty.');
  }

  const mammoth = await import('mammoth');
  let htmlResult: { value: string; messages: Array<{ message: string }> };
  let rawTextResult: { value: string };

  try {
    [htmlResult, rawTextResult] = await Promise.all([
      mammoth.default.convertToHtml({ arrayBuffer: buffer }),
      mammoth.default.extractRawText({ arrayBuffer: buffer }),
    ]);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    if (/password|encrypt/i.test(detail)) {
      throw new Error(
        'This Word document appears to be password-protected. Please unlock it or save an unprotected .docx copy first.',
      );
    }
    throw new Error(
      'Could not read this Word document. Make sure it is a modern .docx file (not a legacy binary .doc file).',
    );
  }

  const warnings: string[] = [];
  const tables = extractTablesFromHtml(htmlResult.value);

  // Pick the table(s) with at least 2 rows — if multiple tables share the same column count, concatenate them
  const rosterTables = tables.filter((t) => t.filter((r) => r.some(Boolean)).length >= 2);

  if (rosterTables.length > 0) {
    const sorted = [...rosterTables].sort((a, b) => b.length - a.length);
    const primaryColCount = Math.max(...sorted[0].map((r) => r.length));
    const combined: string[][] = [];

    let mergedCount = 0;
    for (const tbl of rosterTables) {
      const colCount = Math.max(...tbl.map((r) => r.length));
      if (colCount === primaryColCount) {
        combined.push(...tbl);
        mergedCount++;
      }
    }

    const chosen = mergedCount > 1 ? combined : sorted[0];
    if (mergedCount > 1) {
      warnings.push(
        `Combined ${mergedCount} tables with matching columns (${primaryColCount} columns) from this Word document.`,
      );
    } else if (tables.length > 1) {
      warnings.push(
        `Found ${tables.length} tables in this document; imported the largest table. Please verify every row in the preview.`,
      );
    }

    const table = matrixToParsedTable(chosen, 'docx-table', warnings);
    return {
      mode: 'table',
      tablesFound: tables.length,
      table,
      blankRowsRemoved: table.blankRowsRemoved,
      headingsDetected: 0,
      warnings: table.warnings,
    };
  }

  // Fallback: paragraph / list text extraction
  const text = (rawTextResult.value ?? '').trim();
  if (!text) {
    throw new Error(
      'No readable text or tables were found in this Word document. If it contains scanned images inside Word, export it as a PDF and use the PDF / Scanned OCR option.',
    );
  }

  const parsed = parsePlainTextRoster(text);
  return {
    mode: 'text',
    tablesFound: 0,
    textRows: parsed.rows,
    blankRowsRemoved: parsed.blankRowsRemoved,
    headingsDetected: parsed.headingsDetected,
    warnings,
  };
}
