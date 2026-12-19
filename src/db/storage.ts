import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  AppSettings,
  AttendanceSession,
  BackupPayload,
  ClassGroup,
  Student,
} from '../types';
import { createId, getLocalDateStr, combineLocalDateTimeToIso } from '../lib/id';

const DB_NAME = 'rollcall-attendance-db';
const DB_VERSION = 1;

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  highContrast: false,
  largeText: false,
  reducedMotion: false,
  lastBackupAt: null,
  backupReminderDays: 7,
  demoDataLoaded: false,
};

interface RollCallDB extends DBSchema {
  classes: {
    key: string;
    value: ClassGroup;
    indexes: { 'by-archived': number };
  };
  students: {
    key: string;
    value: Student;
    indexes: { 'by-class': string };
  };
  sessions: {
    key: string;
    value: AttendanceSession;
    indexes: { 'by-class': string; 'by-date': string; 'by-status': string };
  };
  meta: {
    key: string;
    value: { key: string; value: AppSettings };
  };
}

let dbPromise: Promise<IDBPDatabase<RollCallDB>> | null = null;

export function resetDbHandle(): void {
  dbPromise = null;
}

export async function getDb(): Promise<IDBPDatabase<RollCallDB>> {
  if (!dbPromise) {
    dbPromise = openDB<RollCallDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('classes')) {
          const classStore = db.createObjectStore('classes', { keyPath: 'id' });
          classStore.createIndex('by-archived', 'archived');
        }
        if (!db.objectStoreNames.contains('students')) {
          const stuStore = db.createObjectStore('students', { keyPath: 'id' });
          stuStore.createIndex('by-class', 'classId');
        }
        if (!db.objectStoreNames.contains('sessions')) {
          const sessStore = db.createObjectStore('sessions', { keyPath: 'id' });
          sessStore.createIndex('by-class', 'classId');
          sessStore.createIndex('by-date', 'dateStr');
          sessStore.createIndex('by-status', 'status');
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      },
    });
  }
  return dbPromise;
}

export interface LoadedState {
  classes: ClassGroup[];
  students: Student[];
  sessions: AttendanceSession[];
  settings: AppSettings;
}

export async function loadAllData(): Promise<LoadedState> {
  const db = await getDb();
  const [classes, students, sessions, settingsEntry] = await Promise.all([
    db.getAll('classes'),
    db.getAll('students'),
    db.getAll('sessions'),
    db.get('meta', 'settings'),
  ]);

  return {
    classes: classes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    students: students.sort((a, b) => a.orderIndex - b.orderIndex),
    sessions: sessions.sort((a, b) => b.timestampIso.localeCompare(a.timestampIso)),
    settings: { ...DEFAULT_SETTINGS, ...(settingsEntry?.value ?? {}) },
  };
}

export async function putClass(cls: ClassGroup): Promise<void> {
  const db = await getDb();
  await db.put('classes', cls);
}

export async function deleteClassAndStudents(classId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['classes', 'students'], 'readwrite');
  await tx.objectStore('classes').delete(classId);
  const stuIndex = tx.objectStore('students').index('by-class');
  const keys = await stuIndex.getAllKeys(classId);
  for (const key of keys) {
    await tx.objectStore('students').delete(key);
  }
  await tx.done;
}

/**
 * Permanently delete a single class along with its roster and all attendance sessions
 * (confirmed history and any active unfinished draft for that class only).
 * Never touches other classes, other rosters, or other classes' attendance history.
 */
export async function deleteClassCompletely(classId: string): Promise<{
  studentsDeleted: number;
  sessionsDeleted: number;
}> {
  const db = await getDb();
  const tx = db.transaction(['classes', 'students', 'sessions'], 'readwrite');
  await tx.objectStore('classes').delete(classId);

  const stuKeys = await tx.objectStore('students').index('by-class').getAllKeys(classId);
  for (const key of stuKeys) {
    await tx.objectStore('students').delete(key);
  }

  const sessKeys = await tx.objectStore('sessions').index('by-class').getAllKeys(classId);
  for (const key of sessKeys) {
    await tx.objectStore('sessions').delete(key);
  }

  await tx.done;
  return {
    studentsDeleted: stuKeys.length,
    sessionsDeleted: sessKeys.length,
  };
}

/**
 * Remove one or more students strictly from the given class's current roster.
 * Does NOT touch the sessions store — historical attendance snapshots remain preserved.
 */
export async function deleteStudentsBulk(
  classId: string,
  studentIds: string[],
): Promise<number> {
  if (studentIds.length === 0) return 0;
  const db = await getDb();
  const tx = db.transaction('students', 'readwrite');
  let deleted = 0;
  for (const id of studentIds) {
    const existing = await tx.store.get(id);
    if (existing && existing.classId === classId) {
      await tx.store.delete(id);
      deleted++;
    }
  }
  await tx.done;
  return deleted;
}

export async function putStudent(student: Student): Promise<void> {
  const db = await getDb();
  await db.put('students', student);
}

export async function putStudentsBulk(students: Student[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('students', 'readwrite');
  for (const stu of students) {
    await tx.store.put(stu);
  }
  await tx.done;
}

export async function replaceClassStudents(classId: string, nextStudents: Student[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('students', 'readwrite');
  const idx = tx.store.index('by-class');
  const existingKeys = await idx.getAllKeys(classId);
  for (const key of existingKeys) {
    await tx.store.delete(key);
  }
  for (const stu of nextStudents) {
    await tx.store.put(stu);
  }
  await tx.done;
}

export async function deleteStudent(studentId: string): Promise<void> {
  const db = await getDb();
  await db.delete('students', studentId);
}

export class ActiveSessionConflictError extends Error {
  public readonly activeSession: AttendanceSession;
  constructor(activeSession: AttendanceSession) {
    super(
      `Finish or discard the current attendance for ${activeSession.classNameSnapshot} before starting another class.`,
    );
    this.name = 'ActiveSessionConflictError';
    this.activeSession = activeSession;
  }
}

export async function getActiveInProgressSession(): Promise<AttendanceSession | null> {
  const db = await getDb();
  const drafts = await db.getAllFromIndex('sessions', 'by-status', 'in_progress');
  if (drafts.length === 0) return null;
  drafts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return drafts[0];
}

/**
 * Atomically create a single active attendance draft inside a readwrite IndexedDB transaction.
 * IndexedDB serializes overlapping readwrite transactions across tabs on the same origin,
 * preventing duplicate tabs from creating two simultaneous unfinished sessions.
 */
export async function createActiveSessionLocked(
  session: AttendanceSession,
): Promise<AttendanceSession> {
  const db = await getDb();
  const tx = db.transaction('sessions', 'readwrite');
  const idx = tx.store.index('by-status');
  const existingDrafts = await idx.getAll('in_progress');
  const active = existingDrafts.find((s) => s.id !== session.id);

  if (active) {
    tx.abort();
    await tx.done.catch(() => {});
    throw new ActiveSessionConflictError(active);
  }

  const draft: AttendanceSession = { ...session, status: 'in_progress' };
  await tx.store.put(draft);
  await tx.done;
  return draft;
}

/**
 * Update an already-active draft only if it still exists and is still in progress.
 * Prevents stale tabs from resurrecting a discarded or already-confirmed session.
 */
export async function updateActiveDraftIfCurrent(
  session: AttendanceSession,
): Promise<AttendanceSession | null> {
  const db = await getDb();
  const tx = db.transaction('sessions', 'readwrite');
  const current = await tx.store.get(session.id);
  if (!current || current.status !== 'in_progress') {
    await tx.done;
    return null;
  }
  const updated: AttendanceSession = { ...session, status: 'in_progress' };
  await tx.store.put(updated);
  await tx.done;
  return updated;
}

/**
 * Confirm and finalize an attendance session, clearing the active-session lock.
 */
export async function confirmActiveSession(
  session: AttendanceSession,
): Promise<AttendanceSession> {
  const db = await getDb();
  const nowIso = new Date().toISOString();
  const confirmed: AttendanceSession = {
    ...session,
    status: 'confirmed',
    confirmedAt: session.confirmedAt ?? nowIso,
    updatedAt: nowIso,
  };
  const tx = db.transaction('sessions', 'readwrite');
  await tx.store.put(confirmed);
  await tx.done;
  return confirmed;
}

/**
 * Delete ONLY an unfinished (in_progress) draft session.
 * Never deletes confirmed attendance history.
 */
export async function discardInProgressSession(
  sessionId: string,
): Promise<boolean> {
  const db = await getDb();
  const tx = db.transaction('sessions', 'readwrite');
  const existing = await tx.store.get(sessionId);
  if (!existing || existing.status !== 'in_progress') {
    await tx.done;
    return false;
  }
  await tx.store.delete(sessionId);
  await tx.done;
  return true;
}

export async function putSession(session: AttendanceSession): Promise<void> {
  const db = await getDb();
  await db.put('sessions', session);
}

export async function deleteSession(sessionId: string): Promise<void> {
  const db = await getDb();
  await db.delete('sessions', sessionId);
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const db = await getDb();
  await db.put('meta', { key: 'settings', value: settings });
}

export async function estimateStorageQuota(): Promise<{
  usageBytes: number | null;
  quotaBytes: number | null;
  persisted: boolean | null;
}> {
  try {
    const persisted =
      typeof navigator !== 'undefined' && navigator.storage?.persisted
        ? await navigator.storage.persisted()
        : null;
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      return {
        usageBytes: est.usage ?? null,
        quotaBytes: est.quota ?? null,
        persisted,
      };
    }
    return { usageBytes: null, quotaBytes: null, persisted };
  } catch {
    return { usageBytes: null, quotaBytes: null, persisted: null };
  }
}

export async function exportBackupPayload(): Promise<BackupPayload> {
  const state = await loadAllData();
  return {
    app: 'RollCall',
    version: 1,
    exportedAt: new Date().toISOString(),
    classes: state.classes,
    students: state.students,
    sessions: state.sessions,
    settings: state.settings,
  };
}

export function validateBackupPayload(raw: unknown): {
  valid: boolean;
  error?: string;
  payload?: BackupPayload;
} {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'The selected file is not a valid JSON backup.' };
  }
  const obj = raw as Partial<BackupPayload>;
  if (obj.app !== 'RollCall' || typeof obj.version !== 'number') {
    return {
      valid: false,
      error: 'This file does not look like a RollCall backup. Please pick a file exported from RollCall.',
    };
  }
  if (!Array.isArray(obj.classes) || !Array.isArray(obj.students) || !Array.isArray(obj.sessions)) {
    return {
      valid: false,
      error: 'This backup file is missing required classes, students, or sessions data.',
    };
  }

  for (const c of obj.classes) {
    if (!c || typeof c.id !== 'string' || typeof c.name !== 'string') {
      return { valid: false, error: 'One or more class entries in the backup are malformed.' };
    }
  }
  for (const s of obj.students) {
    if (!s || typeof s.id !== 'string' || typeof s.classId !== 'string' || typeof s.name !== 'string') {
      return { valid: false, error: 'One or more student entries in the backup are malformed.' };
    }
  }
  for (const sess of obj.sessions) {
    if (
      !sess ||
      typeof sess.id !== 'string' ||
      typeof sess.classId !== 'string' ||
      !Array.isArray(sess.rosterSnapshot) ||
      typeof sess.marks !== 'object'
    ) {
      return { valid: false, error: 'One or more attendance sessions in the backup are malformed.' };
    }
  }

  return {
    valid: true,
    payload: {
      app: 'RollCall',
      version: obj.version,
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
      classes: obj.classes,
      students: obj.students,
      sessions: obj.sessions,
      settings: obj.settings && typeof obj.settings === 'object' ? obj.settings : {},
    },
  };
}

export async function restoreBackupPayload(
  payload: BackupPayload,
  mode: 'merge' | 'replace',
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['classes', 'students', 'sessions', 'meta'], 'readwrite');

  if (mode === 'replace') {
    await tx.objectStore('classes').clear();
    await tx.objectStore('students').clear();
    await tx.objectStore('sessions').clear();
  }

  for (const c of payload.classes) {
    await tx.objectStore('classes').put(c);
  }
  for (const s of payload.students) {
    await tx.objectStore('students').put(s);
  }
  for (const sess of payload.sessions) {
    await tx.objectStore('sessions').put(sess);
  }

  const currentSettingsEntry = await tx.objectStore('meta').get('settings');
  const nextSettings: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...(currentSettingsEntry?.value ?? {}),
    ...(payload.settings ?? {}),
    lastBackupAt: new Date().toISOString(),
  };
  await tx.objectStore('meta').put({ key: 'settings', value: nextSettings });
  await tx.done;
}

export async function clearAllData(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['classes', 'students', 'sessions', 'meta'], 'readwrite');
  await tx.objectStore('classes').clear();
  await tx.objectStore('students').clear();
  await tx.objectStore('sessions').clear();
  await tx.objectStore('meta').put({ key: 'settings', value: { ...DEFAULT_SETTINGS } });
  await tx.done;
}

/**
 * Create clearly marked sample classes using generic placeholder names ONLY.
 * Never mixes into existing user classes and leaves no unfinished attendance lock.
 */
export async function loadDemoData(): Promise<{ classId: string }> {
  const db = await getDb();
  const now = new Date();
  const nowIso = now.toISOString();

  const demoClass: ClassGroup = {
    id: createId('demo_cls'),
    name: 'Sample IT (Demo)',
    description: 'Generic demo roster for exploring attendance & PDF reports',
    archived: false,
    sortMode: 'original',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const sampleNames = [
    ['01', 'DEMO-001', 'Sample Student 01 (Alex Rivera)'],
    ['02', 'DEMO-002', 'Sample Student 02 (Maya Lin)'],
    ['03', 'DEMO-003', 'Sample Student 03 (Omar Hassan)'],
    ['04', 'DEMO-004', 'Sample Student 04 (Priya Nair)'],
    ['05', 'DEMO-005', 'Sample Student 05 (Daniel Brooks)'],
    ['06', 'DEMO-006', 'Sample Student 06 (Sofia Morales)'],
    ['07', 'DEMO-007', 'Sample Student 07 (Ethan Kim)'],
    ['08', 'DEMO-008', 'Sample Student 08 (Nadia Okafor)'],
    ['09', 'DEMO-009', 'Sample Student 09 (Lucas Meyer)'],
    ['10', 'DEMO-010', 'Sample Student 10 (Aanya Sharma)'],
  ];

  const demoStudents: Student[] = sampleNames.map(([roll, sid, name], idx) => ({
    id: createId('demo_stu'),
    classId: demoClass.id,
    name,
    rollNumber: roll,
    studentId: sid,
    orderIndex: idx,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  const snapshot = demoStudents.map((s) => ({
    id: s.id,
    name: s.name,
    rollNumber: s.rollNumber,
    studentId: s.studentId,
    orderIndex: s.orderIndex,
  }));

  const demoClass2: ClassGroup = {
    id: createId('demo_cls'),
    name: 'Sample Design (Demo)',
    description: 'Second separate demo class',
    archived: false,
    sortMode: 'original',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const designNames = [
    ['01', 'DES-001', 'Sample Design 01 (Jordan Lee)'],
    ['02', 'DES-002', 'Sample Design 02 (Elena Novak)'],
    ['03', 'DES-003', 'Sample Design 03 (Tariq Ali)'],
    ['04', 'DES-004', 'Sample Design 04 (Hana Sato)'],
    ['05', 'DES-005', 'Sample Design 05 (Noah Grant)'],
    ['06', 'DES-006', 'Sample Design 06 (Chloe Diaz)'],
  ];

  const designStudents: Student[] = designNames.map(([roll, sid, name], idx) => ({
    id: createId('demo_stu'),
    classId: demoClass2.id,
    name,
    rollNumber: roll,
    studentId: sid,
    orderIndex: idx,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  const designSnapshot = designStudents.map((s) => ({
    id: s.id,
    name: s.name,
    rollNumber: s.rollNumber,
    studentId: s.studentId,
    orderIndex: s.orderIndex,
  }));

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const yDate = getLocalDateStr(yesterday);
  const tDate = getLocalDateStr(now);

  const pastMarks: Record<string, 'present' | 'absent'> = {};
  demoStudents.forEach((s, idx) => {
    pastMarks[s.id] = idx === 2 || idx === 7 ? 'absent' : 'present';
  });

  const confirmedDemoSession: AttendanceSession = {
    id: createId('demo_sess'),
    classId: demoClass.id,
    classNameSnapshot: demoClass.name,
    subject: 'Data Structures',
    notes: 'Demo session (generic placeholder names)',
    dateStr: yDate,
    timeStr: '09:30',
    timestampIso: combineLocalDateTimeToIso(yDate, '09:30'),
    status: 'confirmed',
    rosterSnapshot: snapshot,
    marks: pastMarks,
    currentIndex: demoStudents.length - 1,
    createdAt: yesterday.toISOString(),
    updatedAt: yesterday.toISOString(),
    confirmedAt: yesterday.toISOString(),
  };

  const designMarks: Record<string, 'present' | 'absent'> = {};
  designStudents.forEach((s, idx) => {
    designMarks[s.id] = idx === 4 ? 'absent' : 'present';
  });

  const confirmedDesignSession: AttendanceSession = {
    id: createId('demo_sess'),
    classId: demoClass2.id,
    classNameSnapshot: demoClass2.name,
    subject: 'Typography Studio',
    notes: 'Demo session for Design class',
    dateStr: tDate,
    timeStr: '10:15',
    timestampIso: combineLocalDateTimeToIso(tDate, '10:15'),
    status: 'confirmed',
    rosterSnapshot: designSnapshot,
    marks: designMarks,
    currentIndex: designStudents.length - 1,
    createdAt: nowIso,
    updatedAt: nowIso,
    confirmedAt: nowIso,
  };

  const tx = db.transaction(['classes', 'students', 'sessions', 'meta'], 'readwrite');
  await tx.objectStore('classes').put(demoClass);
  await tx.objectStore('classes').put(demoClass2);
  for (const s of demoStudents) {
    await tx.objectStore('students').put(s);
  }
  for (const s of designStudents) {
    await tx.objectStore('students').put(s);
  }
  await tx.objectStore('sessions').put(confirmedDemoSession);
  await tx.objectStore('sessions').put(confirmedDesignSession);
  const settingsEntry = await tx.objectStore('meta').get('settings');
  await tx.objectStore('meta').put({
    key: 'settings',
    value: {
      ...DEFAULT_SETTINGS,
      ...(settingsEntry?.value ?? {}),
      demoDataLoaded: true,
    },
  });
  await tx.done;

  return { classId: demoClass.id };
}
