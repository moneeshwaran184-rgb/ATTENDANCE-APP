import type { ColumnMapping, ImportRow, ParsedTableResult } from '../types';
import { createId } from './id';

const NAME_HEADER_PATTERNS = [
  /^student\s*name$/i,
  /^full\s*name$/i,
  /^name\s*of\s*(the\s*)?student$/i,
  /^candidate\s*name$/i,
  /^pupil\s*name$/i,
  /^name$/i,
];

const ROLL_HEADER_PATTERNS = [
  /^roll\s*(no\.?|number|#)?$/i,
  /^r\.?\s*no\.?$/i,
  /^sr\.?\s*(no\.?|number)?$/i,
  /^s\.?\s*no\.?$/i,
  /^serial(\s*no\.?)?$/i,
  /^seat\s*(no\.?|number)?$/i,
];

const ID_HEADER_PATTERNS = [
  /^student\s*id$/i,
  /^reg(ister|istration)?\s*(no\.?|number|id)?$/i,
  /^enrol(l)?ment\s*(no\.?|number|id)?$/i,
  /^admission\s*(no\.?|number|id)?$/i,
  /^usn$/i,
  /^prn$/i,
  /^id$/i,
  /^code$/i,
];

const NON_STUDENT_PATTERNS = [
  /^(class|section|batch|students?)?\s*(attendance|roll\s*call|class\s*list|student\s*list|students?\s*roster|roster|register)\b/i,
  /\b(attendance\s*(sheet|list|register|record|report)|student\s*list|class\s*list|login\s+credentials)\b/i,
  /\bstudents\s+who\b/i,
  /^(school|college|university|department|faculty|institute|academy|branch|semester|section|batch|course|subject|teacher|professor|instructor)\b/i,
  /^(student\s*name|full\s*name|name\s+roll|roll\s*no|register\s*no|s\.?\s*no\.?|sr\.?\s*no\.?|signature|remarks|present|absent|total|date|time)\b/i,
  /^page\s*\d+(\s*(of|\/)\s*\d+)?$/i,
  /^\d+\s*\/\s*\d+$/,
  /^printed\s+on\b/i,
  /^generated\s+(by|on)\b/i,
  /^end\s+of\s+(list|document|report)/i,
  /^[-_=*~•·.]{3,}$/,
  /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/,
];

/**
 * Detect likely delimiter for CSV/TSV text.
 */
export function detectDelimiter(text: string): string {
  const sampleLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 12);

  if (sampleLines.length === 0) return ',';

  const candidates = [',', '\t', ';'];
  let best = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines.map((line) => splitCsvLine(line, delim).length);
    const maxCols = Math.max(...counts);
    const multiColLines = counts.filter((c) => c > 1).length;
    if (maxCols <= 1) continue;
    // Prefer delimiter that gives consistent multi-column rows
    const score = multiColLines * 10 + maxCols;
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }

  return best;
}

/**
 * RFC-4180 compliant single-line splitter (handles quoted fields and escaped quotes).
 */
export function splitCsvLine(line: string, delimiter = ','): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

/**
 * Full multi-line RFC-4180 CSV parser supporting quoted newlines.
 */
export function parseCsvRecords(rawText: string, delimiter?: string): { records: string[][]; delimiter: string; warnings: string[] } {
  const text = rawText.replace(/^\uFEFF/, ''); // strip UTF-8 BOM
  const chosenDelim = delimiter ?? detectDelimiter(text);
  const records: string[][] = [];
  const warnings: string[] = [];

  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let lineNum = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
        if (ch === '\n') lineNum++;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === chosenDelim) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field.trim());
      records.push(row);
      row = [];
      field = '';
      lineNum++;
    } else if (ch === '\n') {
      row.push(field.trim());
      records.push(row);
      row = [];
      field = '';
      lineNum++;
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    warnings.push(`Unclosed quote detected near line ${lineNum}. Please review the preview carefully.`);
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    records.push(row);
  }

  return { records, delimiter: chosenDelim, warnings };
}

function matchesAny(value: string, patterns: RegExp[]): boolean {
  const cleaned = value.trim().replace(/[:*#]+$/, '').trim();
  return patterns.some((re) => re.test(cleaned));
}

export function detectColumnMapping(rows: string[][]): ColumnMapping {
  if (rows.length === 0) {
    return { nameCol: 0, rollCol: null, idCol: null, hasHeader: false };
  }

  const first = rows[0].map((c) => c.trim());
  let nameCol = -1;
  let rollCol: number | null = null;
  let idCol: number | null = null;

  first.forEach((cell, idx) => {
    if (nameCol === -1 && matchesAny(cell, NAME_HEADER_PATTERNS)) {
      nameCol = idx;
    } else if (rollCol === null && matchesAny(cell, ROLL_HEADER_PATTERNS)) {
      rollCol = idx;
    } else if (idCol === null && matchesAny(cell, ID_HEADER_PATTERNS)) {
      idCol = idx;
    }
  });

  // Broad fallback matching for headers containing keywords
  const headerHit = nameCol !== -1 || rollCol !== null || idCol !== null;
  if (!headerHit) {
    const looksLikeHeader = first.some((cell) => /\b(name|roll|student|register|id|sr\.?|sno)\b/i.test(cell));
    if (looksLikeHeader) {
      first.forEach((cell, idx) => {
        if (nameCol === -1 && /\bname\b/i.test(cell)) nameCol = idx;
        else if (rollCol === null && /\b(roll|sr\.?\s*no|s\.?\s*no|seat)\b/i.test(cell)) rollCol = idx;
        else if (idCol === null && /\b(id|reg|enrol|adm|usn|prn)\b/i.test(cell)) idCol = idx;
      });
    }
  }

  if (headerHit || (nameCol !== -1 && rows.length > 1)) {
    return {
      nameCol: nameCol !== -1 ? nameCol : 0,
      rollCol,
      idCol,
      hasHeader: true,
    };
  }

  // No header row — inspect column shapes across sample rows
  const sample = rows.slice(0, Math.min(rows.length, 10));
  const colCount = Math.max(...sample.map((r) => r.length));

  if (colCount === 1) {
    return { nameCol: 0, rollCol: null, idCol: null, hasHeader: false };
  }

  // Score each column for being alphabetic name vs numeric roll/id
  let bestNameCol = 0;
  let bestNameScore = -Infinity;
  const colStats = Array.from({ length: colCount }, (_, colIdx) => {
    let alphaWords = 0;
    let numericOnly = 0;
    let idLike = 0;
    let nonEmpty = 0;
    for (const r of sample) {
      const val = (r[colIdx] ?? '').trim();
      if (!val) continue;
      nonEmpty++;
      if (/^[\p{L}\p{M}][\p{L}\p{M} .'\u2019\-–]+$/u.test(val) && val.replace(/[^\p{L}]/gu, '').length >= 2) {
        alphaWords += val.includes(' ') ? 2 : 1;
      } else if (/^\d+$/.test(val)) {
        numericOnly++;
      } else if (/^[A-Za-z0-9\-/]{4,}$/.test(val) && /\d/.test(val)) {
        idLike++;
      }
    }
    const nameScore = alphaWords * 2 - numericOnly * 2 - idLike;
    if (nameScore > bestNameScore) {
      bestNameScore = nameScore;
      bestNameCol = colIdx;
    }
    return { colIdx, alphaWords, numericOnly, idLike, nonEmpty };
  });

  let inferredRoll: number | null = null;
  let inferredId: number | null = null;

  for (const stat of colStats) {
    if (stat.colIdx === bestNameCol) continue;
    if (inferredRoll === null && stat.numericOnly > 0 && stat.numericOnly >= stat.nonEmpty * 0.5) {
      inferredRoll = stat.colIdx;
    } else if (inferredId === null && stat.idLike > 0 && stat.idLike >= stat.nonEmpty * 0.4) {
      inferredId = stat.colIdx;
    }
  }

  return {
    nameCol: bestNameCol,
    rollCol: inferredRoll,
    idCol: inferredId,
    hasHeader: false,
  };
}

export function parseCsvToTable(rawText: string, explicitDelimiter?: string): ParsedTableResult {
  const { records, delimiter, warnings } = parseCsvRecords(rawText, explicitDelimiter);
  const nonEmpty: string[][] = [];
  let blankRowsRemoved = 0;

  for (const rec of records) {
    const isBlank = rec.every((c) => c.trim().length === 0);
    if (isBlank) {
      blankRowsRemoved++;
    } else {
      nonEmpty.push(rec);
    }
  }

  if (nonEmpty.length === 0) {
    return {
      headers: [],
      rows: [],
      delimiter,
      detectedMapping: { nameCol: 0, rollCol: null, idCol: null, hasHeader: false },
      blankRowsRemoved,
      warnings: [...warnings, 'No non-empty rows found in this file.'],
    };
  }

  const maxCols = Math.max(...nonEmpty.map((r) => r.length));
  const padded = nonEmpty.map((r) => {
    const copy = [...r];
    while (copy.length < maxCols) copy.push('');
    return copy;
  });

  const detectedMapping = detectColumnMapping(padded);
  const headers = detectedMapping.hasHeader
    ? padded[0].map((h, i) => h || `Column ${i + 1}`)
    : Array.from({ length: maxCols }, (_, i) => `Column ${i + 1}`);

  const dataRows = detectedMapping.hasHeader ? padded.slice(1) : padded;

  // Check for ragged rows warning
  const uneven = nonEmpty.some((r) => r.length !== maxCols);
  if (uneven && maxCols > 1) {
    warnings.push('Some rows have fewer columns than others. Missing cells were left blank.');
  }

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
 * Convert a parsed table + user column mapping into ImportRow[] ready for review & duplicate annotation.
 */
export function mapTableToImportRows(table: ParsedTableResult, mapping: ColumnMapping): ImportRow[] {
  const rows: ImportRow[] = [];
  for (const r of table.rows) {
    const name = (r[mapping.nameCol] ?? '').trim();
    const rollNumber = mapping.rollCol !== null ? (r[mapping.rollCol] ?? '').trim() : '';
    const studentId = mapping.idCol !== null ? (r[mapping.idCol] ?? '').trim() : '';

    const flaggedReasons: string[] = [];
    if (!name) {
      flaggedReasons.push('Missing student name');
    } else if (isLikelyNonStudentLine(name)) {
      flaggedReasons.push('Looks like a heading or label');
    } else if (hasSuspiciousCharacters(name)) {
      flaggedReasons.push('Contains unusual symbols');
    }

    rows.push({
      tempId: createId('imp'),
      name,
      rollNumber,
      studentId,
      rawLine: r.filter(Boolean).join(', '),
      flaggedReasons,
      excluded: !name,
      duplicateDecision: 'keep',
    });
  }
  return annotateDuplicates(rows);
}

/**
 * Determine whether a line looks like a document heading, footer, page marker, or table header.
 */
export function isLikelyNonStudentLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (trimmed.length <= 1) return true;
  if (/^\d+$/.test(trimmed)) return true;
  if (NON_STUDENT_PATTERNS.some((re) => re.test(trimmed))) return true;
  // All-caps header phrase of 4+ words containing administrative words
  if (
    trimmed === trimmed.toUpperCase() &&
    /\b(CLASS|SECTION|BATCH|DEPARTMENT|COLLEGE|SCHOOL|UNIVERSITY|SEMESTER|ATTENDANCE|LIST|SHEET|REGISTER|REPORT|YEAR)\b/.test(
      trimmed,
    )
  ) {
    return true;
  }
  return false;
}

export function hasSuspiciousCharacters(name: string): boolean {
  // Allow Unicode letters & combining marks (preserving non-English names exactly),
  // spaces, periods, straight/curly apostrophes, hyphens/en-dashes, parentheses, and commas.
  if (/[^\p{L}\p{M}\s.'\u2019\-–(),]/u.test(name)) {
    return true;
  }
  // Broken single ASCII letters separated by spaces (OCR artifact like "J o h n")
  if (/\b[A-Za-z]\s+[A-Za-z]\s+[A-Za-z]\b/.test(name)) {
    return true;
  }
  return false;
}

/**
 * Parse a single free-form text line from TXT / manual paste / OCR into rollNumber, studentId, name.
 * Handles:
 *   "1. Aisha Rahman"
 *   "02) Aarav Patel"
 *   "• Maya Chen"
 *   "101, Ravi Kumar"
 *   "101\tCS2024-01\tPriya Nair"
 *   "12 - CS001 - Daniel Brooks"
 */
export function parseFreeformStudentLine(raw: string): {
  name: string;
  rollNumber: string;
  studentId: string;
  wasHeading: boolean;
  flaggedReasons: string[];
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { name: '', rollNumber: '', studentId: '', wasHeading: true, flaggedReasons: ['Blank line'] };
  }

  // Strip common bullet markers
  const unbulleted = trimmed.replace(/^[\u2022\u2023\u25E6\u2043\u2219•·*\-–—]+\s+/, '').trim();

  // Structured numbered entry with explicit roll number + hyphen/dash + full student name:
  //   "1. 0123456789 - Full Student Name"
  //   "12) 0045612398 – Meera Nair"
  //   "0123456789 - José García-López"
  // Strips list position before the period/paren, keeps full roll number as a string
  // (preserving leading zeroes), and keeps the complete Unicode name intact.
  const listAndRollDash = unbulleted.match(/^\d{1,4}\s*[.)]\s+(\d{2,})\s*[-–—]\s*(.*)$/);
  if (listAndRollDash) {
    const roll = listAndRollDash[1].trim();
    const studentName = listAndRollDash[2].trim();
    return finalizeLine(studentName, roll, '', unbulleted, { skipHeadingCheck: true });
  }

  // Missing roll number after list position, e.g. "5. - Aarav Sharma"
  const listMissingRoll = unbulleted.match(/^\d{1,4}\s*[.)]\s+[-–—]\s*(.+)$/);
  if (listMissingRoll) {
    const studentName = listMissingRoll[1].trim();
    const result = finalizeLine(studentName, '', '', unbulleted, { skipHeadingCheck: true });
    result.flaggedReasons.unshift('Missing roll number');
    return result;
  }

  // Roll number (6+ digits, no list prefix) + hyphen/dash + full student name:
  //   "0123456789 - Full Student Name"
  const rollDashOnly = unbulleted.match(/^(\d{6,})\s*[-–—]\s*(.*)$/);
  if (rollDashOnly) {
    const roll = rollDashOnly[1].trim();
    const studentName = rollDashOnly[2].trim();
    return finalizeLine(studentName, roll, '', unbulleted, { skipHeadingCheck: true });
  }

  // List position + long numeric roll number (6+ digits) separated by space (no hyphen):
  //   "1. 0123456789 Full Student Name"
  const listAndLongRollSpace = unbulleted.match(/^\d{1,4}\s*[.)]\s+(\d{6,})\s+(.+)$/);
  if (listAndLongRollSpace) {
    const roll = listAndLongRollSpace[1].trim();
    const studentName = listAndLongRollSpace[2].trim();
    return finalizeLine(studentName, roll, '', unbulleted, { skipHeadingCheck: true });
  }

  // Long numeric roll number (6+ digits) with missing name after dash: "0123456789 -"
  if (isLikelyNonStudentLine(unbulleted)) {
    return {
      name: unbulleted,
      rollNumber: '',
      studentId: '',
      wasHeading: true,
      flaggedReasons: ['Likely heading, footer, or page label'],
    };
  }

  let rollNumber = '';
  let studentId = '';
  let name = unbulleted;

  // Tab- or comma-delimited freeform line
  if (unbulleted.includes('\t')) {
    const parts = unbulleted.split('\t').map((p) => p.trim()).filter(Boolean);
    const parsed = assignPartsHeuristic(parts);
    return finalizeLine(parsed.name, parsed.rollNumber, parsed.studentId, unbulleted);
  }

  if (unbulleted.includes(',')) {
    const parts = splitCsvLine(unbulleted, ',').filter(Boolean);
    if (parts.length >= 2) {
      // Check for "Last, First" pattern: two purely alphabetic tokens with no digits
      const looksLikeLastFirst =
        parts.length === 2 &&
        /^[A-Za-zÀ-ÖØ-öø-ÿ.'\-]+$/.test(parts[0]) &&
        /^[A-Za-zÀ-ÖØ-öø-ÿ .'\-]+$/.test(parts[1]) &&
        !/\d/.test(unbulleted);
      if (!looksLikeLastFirst) {
        const parsed = assignPartsHeuristic(parts);
        return finalizeLine(parsed.name, parsed.rollNumber, parsed.studentId, unbulleted);
      }
    }
  }

  // Leading roll number: "12. Name", "12) Name", "12 - Name", "12: Name", "012 Name"
  const leadingMatch = unbulleted.match(/^(\d{1,5})(?:\s*[.):\-–—]\s*|\s+)(.+)$/);
  if (leadingMatch) {
    rollNumber = leadingMatch[1].trim();
    name = leadingMatch[2].trim();
  }

  // Check if a register/student ID token precedes or follows the name
  // e.g. "CS2401 - Priya Nair" or "CS2401 Priya Nair"
  const idLeadMatch = name.match(/^([A-Z0-9]{2,}[-\/]?[A-Z0-9]*\d[A-Z0-9\-\/]*)(?:\s*[-–—:|]\s*|\s+)(.+)$/i);
  if (idLeadMatch && /[A-Za-z]/.test(idLeadMatch[2])) {
    studentId = idLeadMatch[1].trim();
    name = idLeadMatch[2].trim();
  } else {
    // Trailing ID like "Priya Nair (CS2401)" or "Priya Nair - CS2401"
    const trailParen = name.match(/^(.+?)\s*\(([A-Za-z0-9\-\/]*\d[A-Za-z0-9\-\/]*)\)\s*$/);
    if (trailParen) {
      name = trailParen[1].trim();
      studentId = trailParen[2].trim();
    } else {
      const trailDash = name.match(/^(.+?)\s+[-–—|]\s+([A-Za-z0-9\-\/]*\d[A-Za-z0-9\-\/]*)\s*$/);
      if (trailDash) {
        name = trailDash[1].trim();
        studentId = trailDash[2].trim();
      }
    }
  }

  // Clean stray OCR punctuation at edges
  name = name.replace(/^[\s:;.,|]+|[\s:;.,|]+$/g, '').trim();

  return finalizeLine(name, rollNumber, studentId, unbulleted);
}

function assignPartsHeuristic(parts: string[]): { name: string; rollNumber: string; studentId: string } {
  let name = '';
  let rollNumber = '';
  let studentId = '';

  const remaining: string[] = [];
  for (const part of parts) {
    if (!rollNumber && /^\d+$/.test(part)) {
      rollNumber = part;
    } else if (!studentId && /^[A-Za-z0-9\-\/]{4,}$/.test(part) && /\d/.test(part) && !/\s/.test(part)) {
      studentId = part;
    } else {
      remaining.push(part);
    }
  }

  if (remaining.length > 0) {
    // Pick the longest alphabetic-looking part as name (Unicode-aware)
    remaining.sort((a, b) => b.replace(/[^\p{L}]/gu, '').length - a.replace(/[^\p{L}]/gu, '').length);
    name = remaining[0];
  } else {
    name = parts[0] ?? '';
  }

  return { name, rollNumber, studentId };
}

function finalizeLine(
  name: string,
  rollNumber: string,
  studentId: string,
  raw: string,
  options: { skipHeadingCheck?: boolean } = {},
) {
  const flaggedReasons: string[] = [];
  if (!name) {
    flaggedReasons.push('Missing student name');
  } else {
    if (name.length < 3) flaggedReasons.push('Very short name — verify spelling');
    if (hasSuspiciousCharacters(name)) flaggedReasons.push('Unusual symbols or split letters');
    if (/\d/.test(name)) flaggedReasons.push('Contains digits in name');
  }
  return {
    name,
    rollNumber,
    studentId,
    wasHeading: options.skipHeadingCheck ? false : isLikelyNonStudentLine(raw),
    flaggedReasons,
  };
}

/**
 * Parse plain text (one per line, numbered, bulleted, or comma-separated) into ImportRows.
 */
export function parsePlainTextRoster(
  rawText: string,
  options: { includeDetectedHeadings?: boolean; sourcePage?: number } = {},
): { rows: ImportRow[]; blankRowsRemoved: number; headingsDetected: number } {
  const lines = rawText.replace(/^\uFEFF/, '').split(/\r?\n/);
  const rows: ImportRow[] = [];
  let blankRowsRemoved = 0;
  let headingsDetected = 0;

  for (const line of lines) {
    if (!line.trim()) {
      blankRowsRemoved++;
      continue;
    }
    const parsed = parseFreeformStudentLine(line);
    if (parsed.wasHeading) {
      headingsDetected++;
      if (!options.includeDetectedHeadings) {
        rows.push({
          tempId: createId('imp'),
          name: parsed.name,
          rollNumber: parsed.rollNumber,
          studentId: parsed.studentId,
          sourcePage: options.sourcePage,
          rawLine: line.trim(),
          flaggedReasons: ['Detected heading / non-student line (auto-unchecked)'],
          excluded: true,
          duplicateDecision: 'keep',
        });
        continue;
      }
    }

    rows.push({
      tempId: createId('imp'),
      name: parsed.name,
      rollNumber: parsed.rollNumber,
      studentId: parsed.studentId,
      sourcePage: options.sourcePage,
      rawLine: line.trim(),
      flaggedReasons: parsed.flaggedReasons,
      excluded: !parsed.name,
      duplicateDecision: 'keep',
    });
  }

  return {
    rows: annotateDuplicates(rows),
    blankRowsRemoved,
    headingsDetected,
  };
}

/**
 * Parse OCR text lines with per-line confidence (0-100) and source page number.
 */
export function parseOcrLinesToRows(
  lines: Array<{ text: string; confidence: number; pageNumber: number }>,
): { rows: ImportRow[]; blankRowsRemoved: number; headingsDetected: number } {
  const rows: ImportRow[] = [];
  let blankRowsRemoved = 0;
  let headingsDetected = 0;

  for (const entry of lines) {
    const raw = entry.text.trim();
    if (!raw) {
      blankRowsRemoved++;
      continue;
    }

    const parsed = parseFreeformStudentLine(raw);
    const reasons = [...parsed.flaggedReasons];

    if (parsed.wasHeading) {
      headingsDetected++;
      reasons.unshift('Likely heading / footer / column label');
    }

    if (entry.confidence <= 0) {
      reasons.push('Unreadable or unverified OCR line (0% confidence)');
    } else if (entry.confidence < 75) {
      reasons.push(`Low OCR confidence (${Math.round(entry.confidence)}%)`);
    }

    rows.push({
      tempId: createId('ocr'),
      name: parsed.name,
      rollNumber: parsed.rollNumber,
      studentId: parsed.studentId,
      sourcePage: entry.pageNumber,
      confidence: Math.round(entry.confidence),
      rawLine: raw,
      flaggedReasons: reasons,
      excluded: parsed.wasHeading || !parsed.name,
      duplicateDecision: 'keep',
    });
  }

  return {
    rows: annotateDuplicates(rows),
    blankRowsRemoved,
    headingsDetected,
  };
}

export function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Annotate duplicate names and duplicate student IDs across import rows and optional existing roster.
 * Never silently merges or deletes rows.
 */
export function annotateDuplicates(
  rows: ImportRow[],
  existingStudents: Array<{ id: string; name: string; studentId: string }> = [],
): ImportRow[] {
  const nameCounts = new Map<string, string[]>();
  const idCounts = new Map<string, string[]>();

  for (const ex of existingStudents) {
    const nk = normalizeKey(ex.name);
    if (nk) {
      const list = nameCounts.get(nk) ?? [];
      list.push(`existing:${ex.id}`);
      nameCounts.set(nk, list);
    }
    const ik = normalizeKey(ex.studentId);
    if (ik) {
      const list = idCounts.get(ik) ?? [];
      list.push(`existing:${ex.id}`);
      idCounts.set(ik, list);
    }
  }

  for (const row of rows) {
    if (row.excluded) continue;
    const nk = normalizeKey(row.name);
    if (nk) {
      const list = nameCounts.get(nk) ?? [];
      list.push(row.tempId);
      nameCounts.set(nk, list);
    }
    const ik = normalizeKey(row.studentId);
    if (ik) {
      const list = idCounts.get(ik) ?? [];
      list.push(row.tempId);
      idCounts.set(ik, list);
    }
  }

  // Also track duplicate roll numbers across import rows and existing roster
  const rollCounts = new Map<string, string[]>();
  for (const row of rows) {
    if (row.excluded) continue;
    const rk = row.rollNumber.trim();
    if (rk) {
      const list = rollCounts.get(rk) ?? [];
      list.push(row.tempId);
      rollCounts.set(rk, list);
    }
  }

  return rows.map((row) => {
    if (row.excluded) {
      return { ...row, duplicateOf: [], duplicateType: null };
    }
    const nk = normalizeKey(row.name);
    const ik = normalizeKey(row.studentId);
    const rk = row.rollNumber.trim();
    const nameMatches = nk ? (nameCounts.get(nk) ?? []).filter((id) => id !== row.tempId) : [];
    const idMatches = ik ? (idCounts.get(ik) ?? []).filter((id) => id !== row.tempId) : [];
    const rollMatches = rk ? (rollCounts.get(rk) ?? []).filter((id) => id !== row.tempId) : [];

    let duplicateType: ImportRow['duplicateType'] = null;
    if (nameMatches.length > 0 && (idMatches.length > 0 || rollMatches.length > 0)) duplicateType = 'both';
    else if (nameMatches.length > 0) duplicateType = 'name';
    else if (idMatches.length > 0 || rollMatches.length > 0) duplicateType = 'id';

    const flaggedReasons = [...row.flaggedReasons];
    if (rollMatches.length > 0 && !flaggedReasons.some((f) => /duplicate roll/i.test(f))) {
      flaggedReasons.push('Duplicate roll number');
    }

    return {
      ...row,
      flaggedReasons,
      duplicateOf: Array.from(new Set([...nameMatches, ...idMatches, ...rollMatches])),
      duplicateType,
      duplicateDecision: row.duplicateDecision ?? 'keep',
    };
  });
}

/**
 * Guess a friendly class name from an imported filename (e.g. "CS_101_Morning.csv" -> "CS 101 Morning").
 */
export function suggestClassNameFromFilename(filename: string): string {
  const withoutExt = filename.replace(/\.[^.]+$/, '');
  return withoutExt
    .replace(/[_\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
