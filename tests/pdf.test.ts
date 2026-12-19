import { describe, expect, it } from 'vitest';
import { buildAbsenteePdf, buildAbsenteePdfFilename } from '../src/lib/pdfExport';
import { createAttendanceSession, setStudentMark } from '../src/lib/attendance';
import type { ClassGroup, Student } from '../src/types';

const cls: ClassGroup = {
  id: 'cls_pdf',
  name: 'CS 101 / Morning',
  description: '',
  archived: false,
  sortMode: 'original',
  createdAt: '2026-03-01T00:00:00Z',
  updatedAt: '2026-03-01T00:00:00Z',
};

describe('Absentee PDF export', () => {
  it('builds a safe, descriptive filename', () => {
    const filename = buildAbsenteePdfFilename('CS 101 / Morning', 'Data Structures', '2026-03-19');
    expect(filename).toBe('CS_101_Morning_Data_Structures_Absentees_2026-03-19.pdf');
  });

  it('generates valid A4 PDF with absentee details and NO signature section', async () => {
    const students: Student[] = [
      { id: 's1', classId: cls.id, name: 'Alex Rivera', rollNumber: '01', studentId: 'CS01', orderIndex: 0, createdAt: '', updatedAt: '' },
      { id: 's2', classId: cls.id, name: 'Maya Lin', rollNumber: '02', studentId: 'CS02', orderIndex: 1, createdAt: '', updatedAt: '' },
    ];
    let sess = createAttendanceSession(cls, students, {
      subject: 'Operating Systems',
      dateStr: '2026-03-19',
      timeStr: '09:30',
      notes: 'Lab section',
    });
    sess = setStudentMark(sess, 's1', 'present');
    sess = setStudentMark(sess, 's2', 'absent');

    const built = await buildAbsenteePdf(sess, {
      subject: 'Operating Systems',
      dateStr: '2026-03-19',
      timeStr: '09:30',
      notes: 'Lab section',
    });

    expect(built.absentCount).toBe(1);
    expect(built.presentCount).toBe(1);
    expect(built.doc.getNumberOfPages()).toBe(1);

    // Inspect raw PDF byte output for required fields and absence of signature labels
    const raw = built.doc.output('arraybuffer');
    expect(raw.byteLength).toBeGreaterThan(1000);
    expect(built.filename).toBe('CS_101_Morning_Operating_Systems_Absentees_2026-03-19.pdf');

    // Read internal uncompressed page stream text from jsPDF to confirm zero signature fields
    const internalPages = (built.doc.internal as unknown as { pages: string[][] }).pages;
    const allStreamText = internalPages.flat().join('\n');
    expect(allStreamText).toContain('Operating Systems');
    expect(allStreamText).toContain('Maya Lin');
    expect(allStreamText).not.toMatch(/signature|representative|instructor|teacher\s*sign|cr\s*sign|date\s*\/\s*time\s*verified/i);
  });

  it('handles zero-absent case cleanly and paginates large absentee lists', async () => {
    const manyStudents: Student[] = Array.from({ length: 45 }, (_, idx) => ({
      id: `s${idx}`,
      classId: cls.id,
      name: `Sample Student ${idx + 1}`,
      rollNumber: String(idx + 1).padStart(2, '0'),
      studentId: `ID${idx + 1}`,
      orderIndex: idx,
      createdAt: '',
      updatedAt: '',
    }));

    // Zero absent
    let fullSess = createAttendanceSession(cls, manyStudents.slice(0, 3));
    fullSess = setStudentMark(fullSess, 's0', 'present');
    fullSess = setStudentMark(fullSess, 's1', 'present');
    fullSess = setStudentMark(fullSess, 's2', 'present');
    const zeroPdf = await buildAbsenteePdf(fullSess, {
      subject: 'Math',
      dateStr: '2026-03-19',
      timeStr: '10:00',
    });
    expect(zeroPdf.absentCount).toBe(0);
    expect(zeroPdf.doc.getNumberOfPages()).toBe(1);

    // Multi-page absentee list
    let bigSess = createAttendanceSession(cls, manyStudents);
    manyStudents.forEach((s) => {
      bigSess = setStudentMark(bigSess, s.id, 'absent');
    });
    const multiPdf = await buildAbsenteePdf(bigSess, {
      subject: 'Physics',
      dateStr: '2026-03-19',
      timeStr: '11:00',
    });
    expect(multiPdf.absentCount).toBe(45);
    expect(multiPdf.doc.getNumberOfPages()).toBeGreaterThan(1);
  });
});
