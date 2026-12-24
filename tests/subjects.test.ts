import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearAllData,
  confirmActiveSession,
  createActiveSessionLocked,
  exportBackupPayload,
  loadAllData,
  putClass,
  putSession,
  putStudentsBulk,
  resetDbHandle,
  restoreBackupPayload,
  validateBackupPayload,
} from '../src/db/storage';
import {
  UNASSIGNED_SUBJECT_ID,
  computeClassSummary,
  countUnassignedConfirmedSessions,
  createAttendanceSession,
  getClassSubjects,
  getMostRecentSubjectId,
  sessionMatchesSubject,
  setStudentMark,
} from '../src/lib/attendance';
import type { AttendanceSession, ClassGroup, ClassSubject, Student } from '../src/types';

describe('Named subjects and separate attendance histories', () => {
  const baseStudents: Student[] = [
    {
      id: 'stu_1',
      classId: 'cls_shared',
      name: 'Alex Rivera',
      rollNumber: '01',
      studentId: 'S01',
      orderIndex: 0,
      createdAt: '2026-04-01T08:00:00Z',
      updatedAt: '2026-04-01T08:00:00Z',
    },
    {
      id: 'stu_2',
      classId: 'cls_shared',
      name: 'Maya Lin',
      rollNumber: '02',
      studentId: 'S02',
      orderIndex: 1,
      createdAt: '2026-04-01T08:00:00Z',
      updatedAt: '2026-04-01T08:00:00Z',
    },
  ];

  const math: ClassSubject = {
    id: 'subj_math',
    name: 'Math',
    createdAt: '2026-04-01T08:05:00Z',
  };
  const english: ClassSubject = {
    id: 'subj_english',
    name: 'English',
    createdAt: '2026-04-01T08:06:00Z',
  };

  const cls: ClassGroup = {
    id: 'cls_shared',
    name: 'Grade 10A',
    description: 'Shared roster',
    archived: false,
    sortMode: 'original',
    subjects: [math, english],
    createdAt: '2026-04-01T08:00:00Z',
    updatedAt: '2026-04-01T08:06:00Z',
  };

  beforeEach(async () => {
    await clearAllData();
  });

  it('persists subjects and keeps Math and English histories strictly separated across restart', async () => {
    await putClass(cls);
    await putStudentsBulk(baseStudents);

    // Take attendance for Math using shared roster
    const mathDraft = createAttendanceSession(cls, baseStudents, {
      subjectId: math.id,
      subject: math.name,
      dateStr: '2026-04-02',
      timeStr: '09:00',
    });
    await createActiveSessionLocked(mathDraft);
    const mathMarked = setStudentMark(
      setStudentMark(mathDraft, 'stu_1', 'present'),
      'stu_2',
      'absent',
    );
    await confirmActiveSession(mathMarked);

    // Take attendance for English using the exact same roster
    const englishDraft = createAttendanceSession(cls, baseStudents, {
      subjectId: english.id,
      subject: english.name,
      dateStr: '2026-04-02',
      timeStr: '11:00',
    });
    await createActiveSessionLocked(englishDraft);
    const englishMarked = setStudentMark(
      setStudentMark(englishDraft, 'stu_1', 'absent'),
      'stu_2',
      'present',
    );
    await confirmActiveSession(englishMarked);

    // Simulate closing and reopening the app
    resetDbHandle();
    const reloaded = await loadAllData();

    // Shared roster is NOT duplicated or altered
    expect(reloaded.students).toHaveLength(2);
    expect(reloaded.students.map((s) => s.id)).toEqual(['stu_1', 'stu_2']);

    const reloadedClass = reloaded.classes.find((c) => c.id === cls.id)!;
    const subjects = getClassSubjects(reloadedClass, reloaded.sessions);
    expect(subjects.map((s) => s.name)).toEqual(['Math', 'English']);

    // Most recent subject defaults to English (11:00 > 09:00)
    expect(getMostRecentSubjectId(reloadedClass, reloaded.sessions)).toBe(english.id);

    // Strict history separation
    const confirmed = reloaded.sessions.filter((s) => s.status === 'confirmed');
    const mathHistory = confirmed.filter((s) =>
      sessionMatchesSubject(s, math.id, subjects),
    );
    const englishHistory = confirmed.filter((s) =>
      sessionMatchesSubject(s, english.id, subjects),
    );

    expect(mathHistory).toHaveLength(1);
    expect(mathHistory[0].subjectId).toBe(math.id);
    expect(mathHistory[0].subject).toBe('Math');
    expect(mathHistory[0].marks.stu_2).toBe('absent');

    expect(englishHistory).toHaveLength(1);
    expect(englishHistory[0].subjectId).toBe(english.id);
    expect(englishHistory[0].subject).toBe('English');
    expect(englishHistory[0].marks.stu_1).toBe('absent');

    // Summary respects subject filter
    const mathSummary = computeClassSummary(reloaded.students, reloaded.sessions, cls.id, {
      subjectFilterId: math.id,
      subjects,
    });
    expect(mathSummary.confirmedSessionsCount).toBe(1);
    expect(mathSummary.rows.find((r) => r.studentId === 'stu_1')?.percentage).toBe(100);
    expect(mathSummary.rows.find((r) => r.studentId === 'stu_2')?.percentage).toBe(0);

    const engSummary = computeClassSummary(reloaded.students, reloaded.sessions, cls.id, {
      subjectFilterId: english.id,
      subjects,
    });
    expect(engSummary.confirmedSessionsCount).toBe(1);
    expect(engSummary.rows.find((r) => r.studentId === 'stu_1')?.percentage).toBe(0);
    expect(engSummary.rows.find((r) => r.studentId === 'stu_2')?.percentage).toBe(100);
  });

  it('preserves existing legacy sessions with text-only or blank subjects without deleting or overwriting them', async () => {
    const legacyClass: ClassGroup = {
      id: 'cls_legacy',
      name: 'Legacy Class',
      description: '',
      archived: false,
      sortMode: 'original',
      createdAt: '2026-03-01T00:00:00Z',
      updatedAt: '2026-03-01T00:00:00Z',
    };
    const stu: Student = {
      id: 'leg_s1',
      classId: legacyClass.id,
      name: 'Jordan Lee',
      rollNumber: '01',
      studentId: 'L01',
      orderIndex: 0,
      createdAt: '',
      updatedAt: '',
    };
    const legacyTextOnly: AttendanceSession = {
      ...setStudentMark(
        createAttendanceSession(legacyClass, [stu], {
          subject: 'Math',
          dateStr: '2026-03-05',
          timeStr: '09:00',
        }),
        'leg_s1',
        'present',
      ),
      status: 'confirmed',
      confirmedAt: '2026-03-05T09:10:00Z',
    };
    const legacyBlank: AttendanceSession = {
      ...setStudentMark(
        createAttendanceSession(legacyClass, [stu], {
          subject: '',
          dateStr: '2026-03-04',
          timeStr: '10:00',
        }),
        'leg_s1',
        'absent',
      ),
      status: 'confirmed',
      confirmedAt: '2026-03-04T10:10:00Z',
    };

    await putClass(legacyClass);
    await putStudentsBulk([stu]);
    await putSession(legacyTextOnly);
    await putSession(legacyBlank);

    const loaded = await loadAllData();
    const subjectsBefore = getClassSubjects(loaded.classes[0], loaded.sessions);
    expect(subjectsBefore).toHaveLength(1);
    expect(subjectsBefore[0].name).toBe('Math');
    expect(subjectsBefore[0].isLegacy).toBe(true);
    expect(countUnassignedConfirmedSessions(loaded.sessions, legacyClass.id)).toBe(1);

    // Blank session appears only in Unassigned (General), never in Math
    const mathSessionsBefore = loaded.sessions.filter((s) =>
      sessionMatchesSubject(s, subjectsBefore[0].id, subjectsBefore),
    );
    const unassignedSessions = loaded.sessions.filter((s) =>
      sessionMatchesSubject(s, UNASSIGNED_SUBJECT_ID, subjectsBefore),
    );
    expect(mathSessionsBefore.map((s) => s.id)).toEqual([legacyTextOnly.id]);
    expect(unassignedSessions.map((s) => s.id)).toEqual([legacyBlank.id]);

    // User creates persisted "Math" and "English" subjects on the legacy class
    const upgradedClass: ClassGroup = {
      ...legacyClass,
      subjects: [math, english],
    };
    await putClass(upgradedClass);

    const reloaded = await loadAllData();
    const resolvedAfter = getClassSubjects(reloaded.classes[0], reloaded.sessions);
    // No duplicate Math entry
    expect(resolvedAfter.map((s) => s.name)).toEqual(['Math', 'English']);

    // Legacy text-only Math session matches persisted Math, NOT English; blank stays Unassigned
    expect(
      reloaded.sessions
        .filter((s) => sessionMatchesSubject(s, math.id, resolvedAfter))
        .map((s) => s.id),
    ).toEqual([legacyTextOnly.id]);
    expect(
      reloaded.sessions.filter((s) => sessionMatchesSubject(s, english.id, resolvedAfter)),
    ).toHaveLength(0);
    expect(
      reloaded.sessions
        .filter((s) => sessionMatchesSubject(s, UNASSIGNED_SUBJECT_ID, resolvedAfter))
        .map((s) => s.id),
    ).toEqual([legacyBlank.id]);
  });

  it('round-trips subjects and subjectId through JSON backup and accepts older backups', async () => {
    await putClass(cls);
    await putStudentsBulk(baseStudents);
    const sess = {
      ...setStudentMark(
        createAttendanceSession(cls, baseStudents, {
          subjectId: math.id,
          subject: math.name,
          dateStr: '2026-04-03',
        }),
        'stu_1',
        'present',
      ),
      status: 'confirmed' as const,
      confirmedAt: '2026-04-03T10:00:00Z',
    };
    await putSession(sess);

    const backup = await exportBackupPayload();
    expect(validateBackupPayload(backup).valid).toBe(true);

    await clearAllData();
    await restoreBackupPayload(backup, 'replace');
    const restored = await loadAllData();
    expect(restored.classes[0].subjects).toEqual([math, english]);
    expect(restored.sessions[0].subjectId).toBe(math.id);
    expect(restored.sessions[0].subject).toBe('Math');

    // Legacy backup payload without `subjects` or `subjectId` still validates cleanly
    const legacyBackup = {
      app: 'RollCall' as const,
      version: 1,
      exportedAt: '2026-01-01T00:00:00Z',
      classes: [
        {
          id: 'old_cls',
          name: 'Old Class',
          description: '',
          archived: false,
          sortMode: 'original' as const,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      students: [],
      sessions: [],
      settings: {},
    };
    expect(validateBackupPayload(legacyBackup).valid).toBe(true);
  });
});
