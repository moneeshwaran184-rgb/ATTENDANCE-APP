import type { AttendanceSession, PdfMetadataInput } from '../types';
import { exportSessionToCsv, getSessionStats } from './attendance';
import { formatReadableDate, formatReadableTime, sanitizeFilenameSegment } from './id';
import { buildAbsenteePdfFilename, downloadAbsenteePdf } from './pdfExport';
import { saveGeneratedBytes, saveGeneratedText } from './fileSave';

export type SessionExportFormat = 'pdf' | 'docx' | 'xlsx' | 'csv' | 'txt';

export function buildSessionExportFilename(
  className: string,
  subject: string,
  dateStr: string,
  format: SessionExportFormat,
): string {
  if (format === 'pdf') {
    return buildAbsenteePdfFilename(className, subject, dateStr);
  }
  const cls = sanitizeFilenameSegment(className, 'Class');
  const subj = sanitizeFilenameSegment(subject || 'Attendance', 'Attendance');
  const datePart = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : 'date';
  return `${cls}_${subj}_Attendance_${datePart}.${format}`;
}

function applyMetadata(session: AttendanceSession, metadata: PdfMetadataInput): AttendanceSession {
  return {
    ...session,
    subject: metadata.subject.trim() || session.subject.trim() || 'General Attendance',
    dateStr: metadata.dateStr.trim() || session.dateStr,
    timeStr: metadata.timeStr.trim() || session.timeStr,
    notes: (metadata.notes ?? session.notes ?? '').trim(),
  };
}

/**
 * Build a clean, Unicode-safe plain text attendance summary for one session.
 */
export function buildPlainTextSummary(
  session: AttendanceSession,
  metadata: PdfMetadataInput,
): string {
  const s = applyMetadata(session, metadata);
  const stats = getSessionStats(s);

  const lines: string[] = [
    'ATTENDANCE SUMMARY',
    '==================',
    `Class:    ${s.classNameSnapshot}`,
    `Subject:  ${s.subject}`,
    `Date:     ${formatReadableDate(s.dateStr)} (${s.dateStr})`,
    `Time:     ${formatReadableTime(s.timeStr)}`,
    `Present:  ${stats.present}`,
    `Absent:   ${stats.absent}`,
    `Total:    ${stats.total}`,
  ];

  if (s.notes) {
    lines.push(`Notes:    ${s.notes}`);
  }

  lines.push('', 'ABSENT STUDENTS', '---------------');
  if (stats.absentees.length === 0) {
    lines.push('None — Full attendance (0 absentees).');
  } else {
    stats.absentees.forEach((stu, idx) => {
      const details = [
        stu.rollNumber ? `Roll: ${stu.rollNumber}` : '',
        stu.studentId ? `ID: ${stu.studentId}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      lines.push(`${idx + 1}. ${stu.name}${details ? ` (${details})` : ''}`);
    });
  }

  lines.push('', 'FULL ROSTER', '-----------');
  s.rosterSnapshot.forEach((stu, idx) => {
    const status = s.marks[stu.id] === 'present' ? 'Present' : s.marks[stu.id] === 'absent' ? 'Absent' : 'Unmarked';
    const details = [
      stu.rollNumber ? `Roll: ${stu.rollNumber}` : '',
      stu.studentId ? `ID: ${stu.studentId}` : '',
    ]
      .filter(Boolean)
      .join(', ');
    lines.push(`${idx + 1}. [${status}] ${stu.name}${details ? ` (${details})` : ''}`);
  });

  lines.push('');
  return lines.join('\r\n');
}

/**
 * Build a real multi-sheet Excel (.xlsx) workbook locally using dynamically imported SheetJS.
 */
export async function buildExcelAttendanceBytes(
  session: AttendanceSession,
  metadata: PdfMetadataInput,
): Promise<Uint8Array> {
  const s = applyMetadata(session, metadata);
  const stats = getSessionStats(s);
  const XLSX = await import('xlsx');

  const wb = XLSX.utils.book_new();

  // Sheet 1: Summary
  const summaryRows: Array<Array<string | number>> = [
    ['RollCall Attendance Report'],
    [],
    ['Class', s.classNameSnapshot],
    ['Subject', s.subject],
    ['Date', s.dateStr],
    ['Formatted Date', formatReadableDate(s.dateStr)],
    ['Time', formatReadableTime(s.timeStr)],
    ['Present Count', stats.present],
    ['Absent Count', stats.absent],
    ['Total Students', stats.total],
  ];
  if (s.notes) {
    summaryRows.push(['Notes', s.notes]);
  }
  summaryRows.push([], ['Absent Students'], ['#', 'Roll Number', 'Student ID', 'Student Name']);
  if (stats.absentees.length === 0) {
    summaryRows.push(['—', '—', '—', 'Full attendance — Zero absentees']);
  } else {
    stats.absentees.forEach((stu, idx) => {
      summaryRows.push([idx + 1, stu.rollNumber, stu.studentId, stu.name]);
    });
  }

  const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
  summarySheet['!cols'] = [{ wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 32 }];
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary');

  // Sheet 2: Full Attendance Roster
  const rosterRows: Array<Array<string | number>> = [
    ['Order', 'Roll Number', 'Student ID', 'Student Name', 'Status'],
    ...s.rosterSnapshot.map((stu, idx) => [
      idx + 1,
      stu.rollNumber,
      stu.studentId,
      stu.name,
      s.marks[stu.id] === 'present' ? 'Present' : s.marks[stu.id] === 'absent' ? 'Absent' : 'Unmarked',
    ]),
  ];
  const rosterSheet = XLSX.utils.aoa_to_sheet(rosterRows);
  rosterSheet['!cols'] = [{ wch: 8 }, { wch: 14 }, { wch: 18 }, { wch: 32 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, rosterSheet, 'Attendance');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}

/**
 * Build a clean, printable, Unicode-safe Word (.docx) attendance report locally
 * using dynamically imported `docx`. Includes an absentee summary near the top
 * and a full student status table.
 */
export async function buildDocxAttendanceBytes(
  session: AttendanceSession,
  metadata: PdfMetadataInput,
): Promise<Uint8Array> {
  const s = applyMetadata(session, metadata);
  const stats = getSessionStats(s);

  const {
    AlignmentType,
    BorderStyle,
    Document,
    HeadingLevel,
    Packer,
    Paragraph,
    ShadingType,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
  } = await import('docx');

  const subtleBorder = {
    style: BorderStyle.SINGLE,
    size: 4,
    color: 'D8C2BC',
  };
  const cellBorders = {
    top: subtleBorder,
    bottom: subtleBorder,
    left: subtleBorder,
    right: subtleBorder,
  };

  function makeCell(
    text: string,
    opts?: { bold?: boolean; fill?: string; color?: string; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; widthPct?: number },
  ) {
    return new TableCell({
      width: opts?.widthPct ? { size: opts.widthPct, type: WidthType.PERCENTAGE } : undefined,
      borders: cellBorders,
      shading: opts?.fill ? { type: ShadingType.CLEAR, color: 'auto', fill: opts.fill } : undefined,
      margins: { top: 80, bottom: 80, left: 110, right: 110 },
      children: [
        new Paragraph({
          alignment: opts?.align ?? AlignmentType.LEFT,
          children: [
            new TextRun({
              text,
              bold: Boolean(opts?.bold),
              color: opts?.color ?? '231917',
              size: 20, // 10pt
            }),
          ],
        }),
      ],
    });
  }

  const metadataTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          makeCell('Class', { bold: true, fill: 'FFF1ED', widthPct: 20 }),
          makeCell(s.classNameSnapshot, { widthPct: 30 }),
          makeCell('Subject', { bold: true, fill: 'FFF1ED', widthPct: 20 }),
          makeCell(s.subject, { widthPct: 30 }),
        ],
      }),
      new TableRow({
        children: [
          makeCell('Date', { bold: true, fill: 'FFF1ED' }),
          makeCell(formatReadableDate(s.dateStr)),
          makeCell('Time', { bold: true, fill: 'FFF1ED' }),
          makeCell(formatReadableTime(s.timeStr)),
        ],
      }),
      new TableRow({
        children: [
          makeCell('Present / Total', { bold: true, fill: 'FFF1ED' }),
          makeCell(`${stats.present} / ${stats.total}`),
          makeCell('Absent', { bold: true, fill: 'FFF1ED' }),
          makeCell(String(stats.absent), { bold: stats.absent > 0, color: stats.absent > 0 ? 'B92D19' : '064535' }),
        ],
      }),
      ...(s.notes
        ? [
            new TableRow({
              children: [
                makeCell('Notes', { bold: true, fill: 'FFF1ED' }),
                new TableCell({
                  columnSpan: 3,
                  borders: cellBorders,
                  margins: { top: 80, bottom: 80, left: 110, right: 110 },
                  children: [new Paragraph({ children: [new TextRun({ text: s.notes, size: 20 })] })],
                }),
              ],
            }),
          ]
        : []),
    ],
  });

  // Absentee summary near the top
  const absenteeChildren: InstanceType<typeof Paragraph>[] = [
    new Paragraph({
      spacing: { before: 240, after: 100 },
      heading: HeadingLevel.HEADING_2,
      children: [new TextRun({ text: `Absentee Summary (${stats.absent})`, bold: true, color: '8F4C38', size: 26 })],
    }),
  ];

  if (stats.absentees.length === 0) {
    absenteeChildren.push(
      new Paragraph({
        spacing: { after: 160 },
        children: [
          new TextRun({
            text: `Full attendance — all ${stats.total} students were marked Present.`,
            color: '064535',
            bold: true,
            size: 21,
          }),
        ],
      }),
    );
  } else {
    stats.absentees.forEach((stu, idx) => {
      const meta = [
        stu.rollNumber ? `Roll ${stu.rollNumber}` : '',
        stu.studentId ? `ID ${stu.studentId}` : '',
      ]
        .filter(Boolean)
        .join(' • ');
      absenteeChildren.push(
        new Paragraph({
          spacing: { after: 50 },
          children: [
            new TextRun({ text: `${idx + 1}. `, bold: true, color: 'B92D19', size: 20 }),
            new TextRun({ text: stu.name, bold: true, size: 20 }),
            ...(meta ? [new TextRun({ text: ` (${meta})`, color: '53433F', size: 19 })] : []),
          ],
        }),
      );
    });
  }

  // Full student attendance table
  const rosterTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: [
          makeCell('#', { bold: true, fill: '8F4C38', color: 'FFFFFF', align: AlignmentType.CENTER, widthPct: 8 }),
          makeCell('Roll No.', { bold: true, fill: '8F4C38', color: 'FFFFFF', widthPct: 16 }),
          makeCell('Student ID', { bold: true, fill: '8F4C38', color: 'FFFFFF', widthPct: 20 }),
          makeCell('Student Name', { bold: true, fill: '8F4C38', color: 'FFFFFF', widthPct: 40 }),
          makeCell('Status', { bold: true, fill: '8F4C38', color: 'FFFFFF', align: AlignmentType.CENTER, widthPct: 16 }),
        ],
      }),
      ...s.rosterSnapshot.map((stu, idx) => {
        const mark = s.marks[stu.id];
        const statusLabel = mark === 'present' ? 'Present' : mark === 'absent' ? 'Absent' : 'Unmarked';
        const rowFill = idx % 2 === 1 ? 'FFF8F6' : undefined;
        const statusColor = mark === 'present' ? '064535' : mark === 'absent' ? 'B92D19' : '53433F';
        return new TableRow({
          children: [
            makeCell(String(idx + 1), { fill: rowFill, align: AlignmentType.CENTER }),
            makeCell(stu.rollNumber || '—', { fill: rowFill }),
            makeCell(stu.studentId || '—', { fill: rowFill }),
            makeCell(stu.name, { fill: rowFill }),
            makeCell(statusLabel, {
              bold: true,
              fill: rowFill,
              color: statusColor,
              align: AlignmentType.CENTER,
            }),
          ],
        });
      }),
    ],
  });

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            spacing: { after: 60 },
            heading: HeadingLevel.HEADING_1,
            children: [new TextRun({ text: 'Class Attendance Report', bold: true, color: '231917', size: 36 })],
          }),
          new Paragraph({
            spacing: { after: 180 },
            children: [new TextRun({ text: `${s.classNameSnapshot} — ${s.subject}`, color: '53433F', size: 22 })],
          }),
          metadataTable,
          ...absenteeChildren,
          new Paragraph({
            spacing: { before: 240, after: 100 },
            heading: HeadingLevel.HEADING_2,
            children: [new TextRun({ text: `Full Attendance Roster (${stats.total})`, bold: true, color: '8F4C38', size: 26 })],
          }),
          rosterTable,
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Generate and download/save the selected per-session export format.
 * Never called automatically — invoked only after explicit user selection & confirmation.
 */
export async function exportSessionFile(
  format: SessionExportFormat,
  session: AttendanceSession,
  metadata: PdfMetadataInput,
): Promise<{ filename: string }> {
  const s = applyMetadata(session, metadata);
  const filename = buildSessionExportFilename(s.classNameSnapshot, s.subject, s.dateStr, format);

  if (format === 'pdf') {
    const res = await downloadAbsenteePdf(s, metadata);
    return { filename: res.filename };
  }

  if (format === 'xlsx') {
    const bytes = await buildExcelAttendanceBytes(s, metadata);
    await saveGeneratedBytes(
      filename,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      `Save or share ${filename}`,
    );
    return { filename };
  }

  if (format === 'docx') {
    const bytes = await buildDocxAttendanceBytes(s, metadata);
    await saveGeneratedBytes(
      filename,
      bytes,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      `Save or share ${filename}`,
    );
    return { filename };
  }

  if (format === 'csv') {
    const csv = exportSessionToCsv(s);
    await saveGeneratedText(filename, csv, 'text/csv;charset=utf-8', `Save or share ${filename}`);
    return { filename };
  }

  const txt = buildPlainTextSummary(s, metadata);
  await saveGeneratedText(filename, txt, 'text/plain;charset=utf-8', `Save or share ${filename}`);
  return { filename };
}
