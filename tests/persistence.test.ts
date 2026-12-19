import { beforeEach, describe, expect, it } from 'vitest';
import {
  ActiveSessionConflictError,
  clearAllData,
  confirmActiveSession,
  createActiveSessionLocked,
  deleteClassCompletely,
  deleteSession,
  deleteStudentsBulk,
  discardInProgressSession,
  exportBackupPayload,
  getActiveInProgressSession,
  loadAllData,
  loadDemoData,
  putClass,
  putSession,
  putStudentsBulk,
  restoreBackupPayload,
  validateBackupPayload,
} from '../src/db/storage';
import { createAttendanceSession, setStudentMark } from '../src/lib/attendance';
import type { ClassGroup, Student } from '../src/types';

describe('IndexedDB persistence and backup round-trip', () => {
  beforeEach(async () => {
    await clearAllData();
  });

  it('persists classes, students, and confirmed sessions offline', async () => {
    const cls: ClassGroup = {
      id: 'cls_p1',
      name: 'Physics A',
      description: 'Lab 2',
      archived: false,
      sortMode: 'original',
      createdAt: '2026-02-01T00:00:00Z',
      updatedAt: '2026-02-01T00:00:00Z',
    };
    const students: Student[] = [
      { id: 'stu_1', classId: cls.id, name: 'Alex Rivera', rollNumber: '01', studentId: 'P01', orderIndex: 0, createdAt: '', updatedAt: '' },
      { id: 'stu_2', classId: cls.id, name: 'Maya Lin', rollNumber: '02', studentId: 'P02', orderIndex: 1, createdAt: '', updatedAt: '' },
    ];
    await putClass(cls);
    await putStudentsBulk(students);

    const session = {
      ...setStudentMark(createAttendanceSession(cls, students, { subject: 'Optics' }), 'stu_1', 'absent'),
      status: 'confirmed' as const,
      confirmedAt: '2026-02-01T10:00:00Z',
    };
    await putSession(session);

    const loaded = await loadAllData();
    expect(loaded.classes).toHaveLength(1);
    expect(loaded.students).toHaveLength(2);
    expect(loaded.sessions).toHaveLength(1);
    expect(loaded.sessions[0].rosterSnapshot[0].name).toBe('Alex Rivera');
    expect(loaded.sessions[0].marks.stu_1).toBe('absent');
  });

  it('validates, exports, wipes, and restores JSON backups cleanly', async () => {
    await loadDemoData();
    const exported = await exportBackupPayload();

    const validCheck = validateBackupPayload(exported);
    expect(validCheck.valid).toBe(true);
    expect(validateBackupPayload({ hello: 'world' }).valid).toBe(false);

    await clearAllData();
    let loaded = await loadAllData();
    expect(loaded.classes).toHaveLength(0);

    await restoreBackupPayload(validCheck.payload!, 'replace');
    loaded = await loadAllData();
    expect(loaded.classes.length).toBe(2);
    expect(loaded.students.length).toBe(16);
    expect(loaded.sessions.length).toBe(2);
    expect(loaded.sessions.every((s) => s.status === 'confirmed')).toBe(true);
    expect(loaded.settings.lastBackupAt).toBeTruthy();
  });

  it('enforces a single active unfinished attendance session in IndexedDB', async () => {
    const clsA: ClassGroup = {
      id: 'cls_a', name: 'IT', description: '', archived: false, sortMode: 'original',
      createdAt: '2026-03-01T00:00:00Z', updatedAt: '2026-03-01T00:00:00Z',
    };
    const clsB: ClassGroup = {
      id: 'cls_b', name: 'Design', description: '', archived: false, sortMode: 'original',
      createdAt: '2026-03-01T00:00:00Z', updatedAt: '2026-03-01T00:00:00Z',
    };
    const stuA: Student = {
      id: 'sa_1', classId: 'cls_a', name: 'Alex Rivera', rollNumber: '01', studentId: 'IT01',
      orderIndex: 0, createdAt: '', updatedAt: '',
    };
    const stuB: Student = {
      id: 'sb_1', classId: 'cls_b', name: 'Maya Lin', rollNumber: '01', studentId: 'DS01',
      orderIndex: 0, createdAt: '', updatedAt: '',
    };

    await putClass(clsA);
    await putClass(clsB);
    await putStudentsBulk([stuA, stuB]);

    // First confirmed session exists for Class A (must never be deleted by discard)
    const oldConfirmed = {
      ...setStudentMark(createAttendanceSession(clsA, [stuA], { dateStr: '2026-03-01' }), 'sa_1', 'present'),
      status: 'confirmed' as const,
      confirmedAt: '2026-03-01T10:00:00Z',
    };
    await putSession(oldConfirmed);

    // Start active draft for Class A
    const draftA = createAttendanceSession(clsA, [stuA], { dateStr: '2026-03-02' });
    await createActiveSessionLocked(draftA);

    // Attempt to start Class B simultaneously (e.g. from another tab) -> MUST fail!
    const draftB = createAttendanceSession(clsB, [stuB], { dateStr: '2026-03-02' });
    await expect(createActiveSessionLocked(draftB)).rejects.toBeInstanceOf(ActiveSessionConflictError);
    expect((await getActiveInProgressSession())?.id).toBe(draftA.id);

    // Attempting to discard a confirmed session must refuse and keep it safe
    expect(await discardInProgressSession(oldConfirmed.id)).toBe(false);
    expect((await loadAllData()).sessions.some((s) => s.id === oldConfirmed.id)).toBe(true);

    // Discarding Class A's draft deletes only the draft and clears the lock
    expect(await discardInProgressSession(draftA.id)).toBe(true);
    expect(await getActiveInProgressSession()).toBeNull();
    expect((await loadAllData()).sessions.some((s) => s.id === oldConfirmed.id)).toBe(true);

    // Now Class B can start cleanly
    await createActiveSessionLocked(draftB);
    expect((await getActiveInProgressSession())?.id).toBe(draftB.id);

    // Confirming Class B clears the lock so Class A can start again
    await confirmActiveSession(setStudentMark(draftB, 'sb_1', 'present'));
    expect(await getActiveInProgressSession()).toBeNull();

    // Deleting one confirmed session keeps the roster and other confirmed session intact
    await deleteSession(oldConfirmed.id);
    const afterDelete = await loadAllData();
    expect(afterDelete.classes).toHaveLength(2);
    expect(afterDelete.students).toHaveLength(2);
    expect(afterDelete.sessions.map((s) => s.id)).toEqual([draftB.id]);
  });

  it('bulk removes students without altering historical snapshots and deletes a class cleanly without affecting others', async () => {
    const clsA: ClassGroup = {
      id: 'cls_del_a', name: 'IT', description: '', archived: false, sortMode: 'original',
      createdAt: '2026-03-01T00:00:00Z', updatedAt: '2026-03-01T00:00:00Z',
    };
    const clsB: ClassGroup = {
      id: 'cls_del_b', name: 'Design', description: '', archived: false, sortMode: 'original',
      createdAt: '2026-03-01T00:00:00Z', updatedAt: '2026-03-01T00:00:00Z',
    };
    const studentsA: Student[] = [
      { id: 'a1', classId: 'cls_del_a', name: 'Alex Rivera', rollNumber: '01', studentId: 'IT01', orderIndex: 0, createdAt: '', updatedAt: '' },
      { id: 'a2', classId: 'cls_del_a', name: 'Maya Lin', rollNumber: '02', studentId: 'IT02', orderIndex: 1, createdAt: '', updatedAt: '' },
      { id: 'a3', classId: 'cls_del_a', name: 'Omar Hassan', rollNumber: '03', studentId: 'IT03', orderIndex: 2, createdAt: '', updatedAt: '' },
    ];
    const studentsB: Student[] = [
      { id: 'b1', classId: 'cls_del_b', name: 'Jordan Lee', rollNumber: '01', studentId: 'DS01', orderIndex: 0, createdAt: '', updatedAt: '' },
    ];

    await putClass(clsA);
    await putClass(clsB);
    await putStudentsBulk([...studentsA, ...studentsB]);

    const confirmedA = {
      ...setStudentMark(createAttendanceSession(clsA, studentsA, { dateStr: '2026-03-05' }), 'a1', 'absent'),
      status: 'confirmed' as const,
      confirmedAt: '2026-03-05T10:00:00Z',
    };
    const confirmedB = {
      ...setStudentMark(createAttendanceSession(clsB, studentsB, { dateStr: '2026-03-05' }), 'b1', 'present'),
      status: 'confirmed' as const,
      confirmedAt: '2026-03-05T11:00:00Z',
    };
    await putSession(confirmedA);
    await putSession(confirmedB);

    // Bulk remove 2 students from Class A (including b1 erroneously passed — must be ignored!)
    const removed = await deleteStudentsBulk('cls_del_a', ['a1', 'a2', 'b1']);
    expect(removed).toBe(2);

    const afterBulk = await loadAllData();
    expect(afterBulk.students.filter((s) => s.classId === 'cls_del_a').map((s) => s.id)).toEqual(['a3']);
    expect(afterBulk.students.filter((s) => s.classId === 'cls_del_b').map((s) => s.id)).toEqual(['b1']);
    // Confirmed snapshot for Class A MUST still retain all 3 original students!
    const snapA = afterBulk.sessions.find((s) => s.id === confirmedA.id)!;
    expect(snapA.rosterSnapshot.map((s) => s.name)).toEqual(['Alex Rivera', 'Maya Lin', 'Omar Hassan']);

    // Add an active draft for Class A and delete Class A completely
    const draftA = createAttendanceSession(clsA, [studentsA[2]], { dateStr: '2026-03-06' });
    await createActiveSessionLocked(draftA);

    const deletedCounts = await deleteClassCompletely('cls_del_a');
    expect(deletedCounts).toEqual({ studentsDeleted: 1, sessionsDeleted: 2 });

    const afterClassDelete = await loadAllData();
    expect(afterClassDelete.classes.map((c) => c.id)).toEqual(['cls_del_b']);
    expect(afterClassDelete.students.map((s) => s.id)).toEqual(['b1']);
    expect(afterClassDelete.sessions.map((s) => s.id)).toEqual([confirmedB.id]);
    expect(await getActiveInProgressSession()).toBeNull();
  });
});
