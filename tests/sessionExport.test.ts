import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import {
  buildDocxAttendanceBytes,
  buildExcelAttendanceBytes,
  buildPlainTextSummary,
  buildSessionExportFilename,
} from '../src/lib/sessionExport';
import { createAttendanceSession, setStudentMark } from '../src/lib/attendance';
import type { ClassGroup, Student } from '../src/types';

const cls: ClassGroup = {
  id: 'cls_exp',
  name: 'CS 101',
  description: 'Morning',
  archived: false,
  sortMode: 'original',
  createdAt: '2026-03-01T00:00:00Z',
  updatedAt: '2026-03-01T00:00:00Z',
};

const students: Student[] = [
  { id: 's1', classId: cls.id, name: 'José Álvarez', rollNumber: '01', studentId: 'CS01', orderIndex: 0, createdAt: '', updatedAt: '' },
  { id: 's2', classId: cls.id, name: 'Maya Lin', rollNumber: '02', studentId: 'CS02', orderIndex: 1, createdAt: '', updatedAt: '' },
  { id: 's3', classId: cls.id, name: 'Aanya Sharma', rollNumber: '03', studentId: 'CS03', orderIndex: 2, createdAt: '', updatedAt: '' },
];

describe('Multi-format per-session attendance export', () => {
  it('builds clear filenames with class, subject, and date for every format', () => {
    expect(buildSessionExportFilename('CS 101', 'Algorithms', '2026-03-19', 'pdf')).toBe(
      'CS_101_Algorithms_Absentees_2026-03-19.pdf',
    );
    expect(buildSessionExportFilename('CS 101', 'Algorithms', '2026-03-19', 'docx')).toBe(
      'CS_101_Algorithms_Attendance_2026-03-19.docx',
    );
    expect(buildSessionExportFilename('CS 101', 'Algorithms', '2026-03-19', 'xlsx')).toBe(
      'CS_101_Algorithms_Attendance_2026-03-19.xlsx',
    );
    expect(buildSessionExportFilename('CS 101', 'Algorithms', '2026-03-19', 'csv')).toBe(
      'CS_101_Algorithms_Attendance_2026-03-19.csv',
    );
    expect(buildSessionExportFilename('CS 101', 'Algorithms', '2026-03-19', 'txt')).toBe(
      'CS_101_Algorithms_Attendance_2026-03-19.txt',
    );
  });

  it('builds a Unicode-safe plain text summary with absentees and full roster', () => {
    let sess = createAttendanceSession(cls, students, {
      subject: 'Discrete Math',
      dateStr: '2026-03-19',
      timeStr: '09:30',
      notes: 'Room 204',
    });
    sess = setStudentMark(sess, 's1', 'absent');
    sess = setStudentMark(sess, 's2', 'present');
    sess = setStudentMark(sess, 's3', 'present');

    const txt = buildPlainTextSummary(sess, {
      subject: 'Discrete Math',
      dateStr: '2026-03-19',
      timeStr: '09:30',
      notes: 'Room 204',
    });

    expect(txt).toContain('Class:    CS 101');
    expect(txt).toContain('Subject:  Discrete Math');
    expect(txt).toContain('Present:  2');
    expect(txt).toContain('Absent:   1');
    expect(txt).toContain('José Álvarez');
    expect(txt).toContain('[Absent] José Álvarez');
    expect(txt).toContain('[Present] Maya Lin');
    expect(txt).not.toMatch(/signature|representative|instructor|teacher\s*sign|cr\s*sign/i);
  });

  it('generates a valid multi-sheet Excel (.xlsx) workbook with Summary and Attendance tabs', async () => {
    let sess = createAttendanceSession(cls, students, {
      subject: 'Systems',
      dateStr: '2026-03-19',
      timeStr: '10:00',
    });
    sess = setStudentMark(sess, 's1', 'present');
    sess = setStudentMark(sess, 's2', 'absent');
    sess = setStudentMark(sess, 's3', 'present');

    const bytes = await buildExcelAttendanceBytes(sess, {
      subject: 'Systems',
      dateStr: '2026-03-19',
      timeStr: '10:00',
    });

    const wb = XLSX.read(bytes, { type: 'array' });
    expect(wb.SheetNames).toEqual(['Summary', 'Attendance']);

    const attendanceRows = XLSX.utils.sheet_to_json<string[]>(wb.Sheets.Attendance, { header: 1 });
    expect(attendanceRows[0]).toEqual(['Order', 'Roll Number', 'Student ID', 'Student Name', 'Status']);
    expect(attendanceRows[1]).toEqual([1, '01', 'CS01', 'José Álvarez', 'Present']);
    expect(attendanceRows[2]).toEqual([2, '02', 'CS02', 'Maya Lin', 'Absent']);
  });

  it('generates a valid Unicode-safe Word (.docx) document archive', async () => {
    let sess = createAttendanceSession(cls, students, {
      subject: 'Networks',
      dateStr: '2026-03-19',
      timeStr: '11:15',
    });
    sess = setStudentMark(sess, 's1', 'absent');
    sess = setStudentMark(sess, 's2', 'present');
    sess = setStudentMark(sess, 's3', 'present');

    const bytes = await buildDocxAttendanceBytes(sess, {
      subject: 'Networks',
      dateStr: '2026-03-19',
      timeStr: '11:15',
      notes: 'Section A',
    });

    // Valid OOXML .docx starts with ZIP magic bytes PK (0x50, 0x4B)
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes.byteLength).toBeGreaterThan(2000);

    // Unzip word/document.xml and confirm required fields are present and NO signature section exists
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain('CS 101');
    expect(xml).toContain('Networks');
    expect(xml).toContain('José Álvarez');
    expect(xml).toContain('Absentee Summary');
    expect(xml).not.toMatch(/signature|representative|instructor|teacher\s*sign|cr\s*sign|____+/i);
  });

  it('handles zero absentees cleanly in plain text, Excel, and Word exports', async () => {
    let sess = createAttendanceSession(cls, students, {
      subject: 'Design',
      dateStr: '2026-03-19',
      timeStr: '14:00',
    });
    sess = setStudentMark(sess, 's1', 'present');
    sess = setStudentMark(sess, 's2', 'present');
    sess = setStudentMark(sess, 's3', 'present');

    const txt = buildPlainTextSummary(sess, {
      subject: 'Design',
      dateStr: '2026-03-19',
      timeStr: '14:00',
    });
    expect(txt).toContain('Full attendance (0 absentees)');

    const xlsBytes = await buildExcelAttendanceBytes(sess, {
      subject: 'Design',
      dateStr: '2026-03-19',
      timeStr: '14:00',
    });
    const wb = XLSX.read(xlsBytes, { type: 'array' });
    const summaryText = JSON.stringify(XLSX.utils.sheet_to_json(wb.Sheets.Summary, { header: 1 }));
    expect(summaryText).toContain('Zero absentees');

    const docxBytes = await buildDocxAttendanceBytes(sess, {
      subject: 'Design',
      dateStr: '2026-03-19',
      timeStr: '14:00',
    });
    expect(docxBytes[0]).toBe(0x50);
    expect(docxBytes[1]).toBe(0x4b);
  });
});
