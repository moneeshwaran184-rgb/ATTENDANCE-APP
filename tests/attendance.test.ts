import { describe, expect, it } from 'vitest';
import {
  clearStudentMark,
  computeClassSummary,
  computePerClassDashboardStats,
  createAttendanceSession,
  exportRosterToCsv,
  exportSessionToCsv,
  getActiveDraftSession,
  getSessionStats,
  markRemainingAs,
  setStudentMark,
  sortStudents,
  stepIndex,
} from '../src/lib/attendance';
import type { ClassGroup, Student } from '../src/types';

const sampleClass: ClassGroup = {
  id: 'cls_1',
  name: 'CS 101',
  description: 'Morning',
  archived: false,
  sortMode: 'original',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const sampleStudents: Student[] = [
  { id: 's1', classId: 'cls_1', name: 'Zara Khan', rollNumber: '10', studentId: 'ID10', orderIndex: 0, createdAt: '', updatedAt: '' },
  { id: 's2', classId: 'cls_1', name: 'Alex Rivera', rollNumber: '2', studentId: 'ID02', orderIndex: 1, createdAt: '', updatedAt: '' },
  { id: 's3', classId: 'cls_1', name: 'Maya Lin', rollNumber: '1', studentId: 'ID01', orderIndex: 2, createdAt: '', updatedAt: '' },
];

describe('Roster sorting', () => {
  it('supports original order, alphabetical name, and natural numeric roll order', () => {
    expect(sortStudents(sampleStudents, 'original').map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(sortStudents(sampleStudents, 'name').map((s) => s.id)).toEqual(['s2', 's3', 's1']);
    expect(sortStudents(sampleStudents, 'roll').map((s) => s.id)).toEqual(['s3', 's2', 's1']);
  });
});

describe('One-at-a-time attendance navigation and corrections', () => {
  it('tracks marks, allows stepping back to correct, and handles unmarked students explicitly', () => {
    let sess = createAttendanceSession(sampleClass, sampleStudents, {
      subject: 'Algorithms',
      dateStr: '2026-03-10',
      timeStr: '09:00',
    });

    expect(getSessionStats(sess)).toMatchObject({ total: 3, present: 0, absent: 0, unmarked: 3 });

    sess = setStudentMark(sess, 's1', 'present');
    sess = setStudentMark(sess, 's2', 'absent');
    expect(getSessionStats(sess)).toMatchObject({ present: 1, absent: 1, unmarked: 1 });

    // Correct s2 from absent -> present
    sess = setStudentMark(sess, 's2', 'present');
    expect(getSessionStats(sess)).toMatchObject({ present: 2, absent: 0, unmarked: 1 });
    expect(getSessionStats(sess).unmarkedIndices).toEqual([2]);

    // Explicitly mark remaining absent
    sess = markRemainingAs(sess, 'absent');
    expect(getSessionStats(sess)).toMatchObject({ present: 2, absent: 1, unmarked: 0 });
    expect(getSessionStats(sess).absentees[0].name).toBe('Maya Lin');

    // Clear mark restores unmarked state
    sess = clearStudentMark(sess, 's3');
    expect(getSessionStats(sess).unmarked).toBe(1);

    // Bounds check on stepIndex
    expect(stepIndex(0, -1, 3)).toBe(0);
    expect(stepIndex(2, 1, 3)).toBe(2);
    expect(stepIndex(1, 1, 3)).toBe(2);
  });

  it('keeps an isolated snapshot so future roster edits do not rewrite past sessions', () => {
    const sess = createAttendanceSession(sampleClass, sampleStudents);
    const editedRoster = sampleStudents.map((s) =>
      s.id === 's1' ? { ...s, name: 'Renamed Student' } : s,
    );
    expect(sess.rosterSnapshot[0].name).toBe('Zara Khan');
    expect(editedRoster[0].name).toBe('Renamed Student');
  });
});

describe('Class summary and CSV export', () => {
  it('computes accurate attendance percentages with date range filters', () => {
    const s1 = setStudentMark(
      setStudentMark(
        createAttendanceSession(sampleClass, sampleStudents, { dateStr: '2026-03-01' }),
        's1',
        'present',
      ),
      's2',
      'absent',
    );
    const s2 = setStudentMark(
      setStudentMark(
        createAttendanceSession(sampleClass, sampleStudents, { dateStr: '2026-03-05' }),
        's1',
        'present',
      ),
      's2',
      'present',
    );
    const confirmed1 = { ...s1, status: 'confirmed' as const };
    const confirmed2 = { ...s2, status: 'confirmed' as const };

    const all = computeClassSummary(sampleStudents, [confirmed1, confirmed2], 'cls_1');
    expect(all.confirmedSessionsCount).toBe(2);
    expect(all.rows.find((r) => r.studentId === 's1')?.percentage).toBe(100);
    expect(all.rows.find((r) => r.studentId === 's2')?.percentage).toBe(50);

    const filtered = computeClassSummary(sampleStudents, [confirmed1, confirmed2], 'cls_1', {
      from: '2026-03-04',
    });
    expect(filtered.confirmedSessionsCount).toBe(1);
    expect(filtered.rows.find((r) => r.studentId === 's2')?.percentage).toBe(100);
  });

  it('exports valid CSV for rosters and sessions', () => {
    const rosterCsv = exportRosterToCsv(sampleStudents);
    expect(rosterCsv).toContain('Order,Roll Number,Student ID,Student Name');
    expect(rosterCsv).toContain('1,10,ID10,Zara Khan');

    const sess = setStudentMark(
      createAttendanceSession(sampleClass, sampleStudents, { subject: 'CS' }),
      's1',
      'absent',
    );
    const sessCsv = exportSessionToCsv(sess);
    expect(sessCsv).toContain('Class,CS 101');
    expect(sessCsv).toContain('Zara Khan,absent');
  });

  it('computes strictly class-specific dashboard stats without mixing classes', () => {
    const clsB: ClassGroup = { ...sampleClass, id: 'cls_2', name: 'Design' };
    const clsC: ClassGroup = { ...sampleClass, id: 'cls_empty', name: 'Empty Lab' };
    const stuB: Student[] = [
      { id: 'b1', classId: 'cls_2', name: 'Jordan Lee', rollNumber: '01', studentId: 'D1', orderIndex: 0, createdAt: '', updatedAt: '' },
    ];

    const confA = {
      ...setStudentMark(
        setStudentMark(
          setStudentMark(
            createAttendanceSession(sampleClass, sampleStudents, { dateStr: '2026-03-10', timeStr: '09:00' }),
            's1', 'present',
          ),
          's2', 'absent',
        ),
        's3', 'present',
      ),
      status: 'confirmed' as const,
    };
    const draftB = createAttendanceSession(clsB, stuB, { dateStr: '2026-03-10', timeStr: '11:00' });

    const allSessions = [confA, draftB];
    expect(getActiveDraftSession(allSessions)?.classId).toBe('cls_2');

    const statsA = computePerClassDashboardStats('cls_1', sampleStudents, allSessions, { todayStr: '2026-03-10' });
    expect(statsA.studentCount).toBe(3);
    expect(statsA.confirmedSessionsTotal).toBe(1);
    expect(statsA.todayStatus).toBe('completed');
    expect(statsA.latestPresent).toBe(2);
    expect(statsA.latestAbsent).toBe(1);
    expect(statsA.attendancePercentage).toBe(67);

    // Date-range filter outside Class A's session leaves confirmedSessionsTotal intact and percentage null
    const statsAOutside = computePerClassDashboardStats('cls_1', sampleStudents, allSessions, {
      todayStr: '2026-03-10',
      from: '2026-03-11',
    });
    expect(statsAOutside.confirmedSessionsTotal).toBe(1);
    expect(statsAOutside.confirmedInRangeCount).toBe(0);
    expect(statsAOutside.attendancePercentage).toBeNull();

    const statsB = computePerClassDashboardStats('cls_2', stuB, allSessions, { todayStr: '2026-03-10' });
    expect(statsB.studentCount).toBe(1);
    expect(statsB.confirmedSessionsTotal).toBe(0);
    expect(statsB.todayStatus).toBe('in_progress');
    expect(statsB.latestConfirmedSession).toBeNull();
    expect(statsB.attendancePercentage).toBeNull();

    const statsEmpty = computePerClassDashboardStats(clsC.id, [], allSessions, { todayStr: '2026-03-10' });
    expect(statsEmpty.studentCount).toBe(0);
    expect(statsEmpty.confirmedSessionsTotal).toBe(0);
    expect(statsEmpty.todayStatus).toBe('roster_needed');
  });
});
