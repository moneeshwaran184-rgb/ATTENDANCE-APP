import type {
  AttendanceMark,
  AttendanceSession,
  ClassGroup,
  ClassSubject,
  RosterSortMode,
  Student,
  StudentSnapshot,
} from '../types';
import { createId, getLocalDateStr, getLocalTimeStr, combineLocalDateTimeToIso } from './id';
import { saveGeneratedText } from './fileSave';

export const UNASSIGNED_SUBJECT_ID = '__unassigned__';

export interface ResolvedSubject extends ClassSubject {
  /** True when derived from an existing saved session that predates stored class subjects. */
  isLegacy?: boolean;
}

export function normalizeSubjectKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Return a class's stored subjects plus any distinct non-empty subjects found on
 * existing saved sessions for that class, without modifying or overwriting sessions.
 */
export function getClassSubjects(
  cls: ClassGroup,
  sessions: AttendanceSession[],
): ResolvedSubject[] {
  const result: ResolvedSubject[] = [];
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();

  for (const sub of cls.subjects ?? []) {
    const cleanName = sub.name.trim();
    if (!cleanName || seenIds.has(sub.id)) continue;
    const key = normalizeSubjectKey(cleanName);
    seenIds.add(sub.id);
    seenKeys.add(key);
    result.push({ ...sub, name: cleanName, isLegacy: false });
  }

  for (const sess of sessions) {
    if (sess.classId !== cls.id) continue;
    const cleanName = sess.subject.trim();
    if (!cleanName) continue;
    if (sess.subjectId && seenIds.has(sess.subjectId)) continue;
    const key = normalizeSubjectKey(cleanName);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    result.push({
      id: `legacy:${key}`,
      name: cleanName,
      createdAt: sess.createdAt,
      isLegacy: true,
    });
  }

  return result;
}

/**
 * Check whether an attendance session belongs to the selected subject filter.
 * Guarantees strict isolation between distinct subjects (e.g., Math vs. English).
 */
export function sessionMatchesSubject(
  session: AttendanceSession,
  subjectFilterId: string,
  subjects: ResolvedSubject[],
): boolean {
  if (subjectFilterId === 'all') return true;
  if (subjectFilterId === UNASSIGNED_SUBJECT_ID) {
    return !session.subjectId && !session.subject.trim();
  }
  const target = subjects.find((s) => s.id === subjectFilterId);
  if (!target) {
    return session.subjectId === subjectFilterId;
  }
  if (target.isLegacy) {
    return (
      !session.subjectId &&
      normalizeSubjectKey(session.subject) === normalizeSubjectKey(target.name)
    );
  }
  if (session.subjectId) {
    return session.subjectId === target.id;
  }
  return normalizeSubjectKey(session.subject) === normalizeSubjectKey(target.name);
}

export function countUnassignedConfirmedSessions(
  sessions: AttendanceSession[],
  classId: string,
): number {
  return sessions.filter(
    (s) =>
      s.classId === classId &&
      s.status === 'confirmed' &&
      !s.subjectId &&
      !s.subject.trim(),
  ).length;
}

export function getMostRecentSubjectId(
  cls: ClassGroup,
  sessions: AttendanceSession[],
): string | null {
  const subjects = getClassSubjects(cls, sessions);
  if (subjects.length === 0) return null;

  const classSessions = sessions
    .filter((s) => s.classId === cls.id)
    .sort((a, b) => b.timestampIso.localeCompare(a.timestampIso));

  for (const sess of classSessions) {
    if (sess.subjectId) {
      const matched = subjects.find((sub) => sub.id === sess.subjectId);
      if (matched) return matched.id;
    }
    const key = normalizeSubjectKey(sess.subject);
    if (key) {
      const matched = subjects.find((sub) => normalizeSubjectKey(sub.name) === key);
      if (matched) return matched.id;
    }
  }

  return subjects[0].id;
}

/**
 * Sort students by original imported order, name, or roll number.
 * Original order is deterministic by `orderIndex`.
 */
export function sortStudents<T extends { name: string; rollNumber: string; orderIndex: number }>(
  students: T[],
  mode: RosterSortMode,
): T[] {
  const copy = [...students];
  if (mode === 'name') {
    return copy.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }
  if (mode === 'roll') {
    return copy.sort((a, b) => {
      const aRoll = a.rollNumber.trim();
      const bRoll = b.rollNumber.trim();
      if (!aRoll && !bRoll) return a.orderIndex - b.orderIndex;
      if (!aRoll) return 1;
      if (!bRoll) return -1;
      return aRoll.localeCompare(bRoll, undefined, { numeric: true, sensitivity: 'base' });
    });
  }
  return copy.sort((a, b) => a.orderIndex - b.orderIndex);
}

/**
 * Create a new in-progress attendance session capturing a frozen snapshot of the current roster order.
 */
export function createAttendanceSession(
  classGroup: ClassGroup,
  students: Student[],
  options: {
    subjectId?: string;
    subject?: string;
    notes?: string;
    dateStr?: string;
    timeStr?: string;
  } = {},
): AttendanceSession {
  const ordered = sortStudents(students, 'original');
  const snapshot: StudentSnapshot[] = ordered.map((s, idx) => ({
    id: s.id,
    name: s.name,
    rollNumber: s.rollNumber,
    studentId: s.studentId,
    orderIndex: idx,
  }));

  const now = new Date();
  const dateStr = options.dateStr ?? getLocalDateStr(now);
  const timeStr = options.timeStr ?? getLocalTimeStr(now);
  const iso = combineLocalDateTimeToIso(dateStr, timeStr);
  const nowIso = now.toISOString();
  const cleanSubjectId = options.subjectId?.trim() || undefined;

  return {
    id: createId('sess'),
    classId: classGroup.id,
    classNameSnapshot: classGroup.name,
    ...(cleanSubjectId ? { subjectId: cleanSubjectId } : {}),
    subject: options.subject?.trim() ?? '',
    notes: options.notes?.trim() ?? '',
    dateStr,
    timeStr,
    timestampIso: iso,
    status: 'in_progress',
    rosterSnapshot: snapshot,
    marks: {},
    currentIndex: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export interface SessionStats {
  total: number;
  present: number;
  absent: number;
  unmarked: number;
  unmarkedIndices: number[];
  absentees: StudentSnapshot[];
  presentStudents: StudentSnapshot[];
}

export function getSessionStats(session: AttendanceSession): SessionStats {
  const unmarkedIndices: number[] = [];
  const absentees: StudentSnapshot[] = [];
  const presentStudents: StudentSnapshot[] = [];

  session.rosterSnapshot.forEach((student, index) => {
    const mark = session.marks[student.id];
    if (mark === 'present') {
      presentStudents.push(student);
    } else if (mark === 'absent') {
      absentees.push(student);
    } else {
      unmarkedIndices.push(index);
    }
  });

  return {
    total: session.rosterSnapshot.length,
    present: presentStudents.length,
    absent: absentees.length,
    unmarked: unmarkedIndices.length,
    unmarkedIndices,
    absentees,
    presentStudents,
  };
}

export function setStudentMark(
  session: AttendanceSession,
  studentId: string,
  mark: AttendanceMark,
): AttendanceSession {
  return {
    ...session,
    marks: {
      ...session.marks,
      [studentId]: mark,
    },
    updatedAt: new Date().toISOString(),
  };
}

export function clearStudentMark(session: AttendanceSession, studentId: string): AttendanceSession {
  const nextMarks = { ...session.marks };
  delete nextMarks[studentId];
  return {
    ...session,
    marks: nextMarks,
    updatedAt: new Date().toISOString(),
  };
}

export function markRemainingAs(
  session: AttendanceSession,
  mark: AttendanceMark,
): AttendanceSession {
  const nextMarks = { ...session.marks };
  for (const s of session.rosterSnapshot) {
    if (!nextMarks[s.id]) {
      nextMarks[s.id] = mark;
    }
  }
  return {
    ...session,
    marks: nextMarks,
    updatedAt: new Date().toISOString(),
  };
}

export function stepIndex(current: number, delta: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(total - 1, current + delta));
}

export interface StudentAttendanceSummary {
  studentId: string;
  name: string;
  rollNumber: string;
  externalId: string;
  sessionsCount: number;
  presentCount: number;
  absentCount: number;
  percentage: number | null;
}

/**
 * Compute per-student attendance percentages for a class within an optional local date range.
 * Only considers confirmed sessions. Matches students by stable local ID.
 */
export function computeClassSummary(
  students: Student[],
  sessions: AttendanceSession[],
  classId: string,
  dateRange?: {
    from?: string;
    to?: string;
    subjectFilterId?: string;
    subjects?: ResolvedSubject[];
  },
): {
  confirmedSessionsCount: number;
  averageAttendance: number | null;
  rows: StudentAttendanceSummary[];
} {
  const subjectFilterId = dateRange?.subjectFilterId ?? 'all';
  const subjects = dateRange?.subjects ?? [];
  const relevant = sessions.filter((s) => {
    if (s.classId !== classId || s.status !== 'confirmed') return false;
    if (dateRange?.from && s.dateStr < dateRange.from) return false;
    if (dateRange?.to && s.dateStr > dateRange.to) return false;
    if (subjectFilterId !== 'all' && !sessionMatchesSubject(s, subjectFilterId, subjects)) {
      return false;
    }
    return true;
  });

  const statsMap = new Map<string, { present: number; absent: number }>();
  for (const stu of students) {
    statsMap.set(stu.id, { present: 0, absent: 0 });
  }

  let totalMarks = 0;
  let totalPresent = 0;

  for (const s of relevant) {
    for (const snap of s.rosterSnapshot) {
      const mark = s.marks[snap.id];
      if (!mark) continue;
      totalMarks++;
      if (mark === 'present') totalPresent++;
      const entry = statsMap.get(snap.id);
      if (entry) {
        if (mark === 'present') entry.present++;
        else entry.absent++;
      }
    }
  }

  const ordered = sortStudents(students, 'original');
  const rows: StudentAttendanceSummary[] = ordered.map((stu) => {
    const entry = statsMap.get(stu.id) ?? { present: 0, absent: 0 };
    const count = entry.present + entry.absent;
    return {
      studentId: stu.id,
      name: stu.name,
      rollNumber: stu.rollNumber,
      externalId: stu.studentId,
      sessionsCount: count,
      presentCount: entry.present,
      absentCount: entry.absent,
      percentage: count > 0 ? Math.round((entry.present / count) * 100) : null,
    };
  });

  return {
    confirmedSessionsCount: relevant.length,
    averageAttendance: totalMarks > 0 ? Math.round((totalPresent / totalMarks) * 100) : null,
    rows,
  };
}

function csvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportRosterToCsv(students: Student[]): string {
  const ordered = sortStudents(students, 'original');
  const header = ['Order', 'Roll Number', 'Student ID', 'Student Name'].map(csvCell).join(',');
  const lines = ordered.map((s, idx) =>
    [idx + 1, s.rollNumber, s.studentId, s.name].map(csvCell).join(','),
  );
  return [header, ...lines].join('\r\n');
}

export interface PerClassDashboardStats {
  classId: string;
  studentCount: number;
  confirmedSessionsTotal: number;
  todayStatus: 'roster_needed' | 'in_progress' | 'completed' | 'not_taken';
  latestConfirmedSession: AttendanceSession | null;
  latestPresent: number | null;
  latestAbsent: number | null;
  confirmedInRangeCount: number;
  attendancePercentage: number | null;
}

/**
 * Find the single active unfinished attendance draft (if any).
 * Never returns confirmed sessions.
 */
export function getActiveDraftSession(sessions: AttendanceSession[]): AttendanceSession | null {
  const drafts = sessions.filter((s) => s.status === 'in_progress');
  if (drafts.length === 0) return null;
  return [...drafts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

/**
 * Compute strictly class-specific dashboard metrics for a single class.
 * Never aggregates students or counts from any other class.
 */
export function computePerClassDashboardStats(
  classId: string,
  classStudents: Student[],
  sessions: AttendanceSession[],
  options: { todayStr?: string; from?: string; to?: string } = {},
): PerClassDashboardStats {
  const todayStr = options.todayStr ?? getLocalDateStr();
  const studentCount = classStudents.length;

  const classConfirmed = sessions
    .filter((s) => s.classId === classId && s.status === 'confirmed')
    .sort((a, b) => b.timestampIso.localeCompare(a.timestampIso));

  const hasActiveDraft = sessions.some(
    (s) => s.classId === classId && s.status === 'in_progress',
  );
  const completedToday = classConfirmed.some((s) => s.dateStr === todayStr);

  const todayStatus: PerClassDashboardStats['todayStatus'] =
    studentCount === 0
      ? 'roster_needed'
      : hasActiveDraft
        ? 'in_progress'
        : completedToday
          ? 'completed'
          : 'not_taken';

  const latestConfirmedSession = classConfirmed[0] ?? null;
  const latestStats = latestConfirmedSession ? getSessionStats(latestConfirmedSession) : null;

  const inRange = classConfirmed.filter((s) => {
    if (options.from && s.dateStr < options.from) return false;
    if (options.to && s.dateStr > options.to) return false;
    return true;
  });

  let totalMarks = 0;
  let totalPresent = 0;
  for (const s of inRange) {
    for (const snap of s.rosterSnapshot) {
      const m = s.marks[snap.id];
      if (!m) continue;
      totalMarks++;
      if (m === 'present') totalPresent++;
    }
  }

  return {
    classId,
    studentCount,
    confirmedSessionsTotal: classConfirmed.length,
    todayStatus,
    latestConfirmedSession,
    latestPresent: latestStats ? latestStats.present : null,
    latestAbsent: latestStats ? latestStats.absent : null,
    confirmedInRangeCount: inRange.length,
    attendancePercentage: totalMarks > 0 ? Math.round((totalPresent / totalMarks) * 100) : null,
  };
}

export function exportSessionToCsv(session: AttendanceSession): string {
  const meta = [
    ['Class', session.classNameSnapshot],
    ['Subject', session.subject || ''],
    ['Date', session.dateStr],
    ['Time', session.timeStr],
    ['Status', session.status],
    ['Notes', session.notes || ''],
  ]
    .map((row) => row.map(csvCell).join(','))
    .join('\r\n');

  const header = ['Order', 'Roll Number', 'Student ID', 'Student Name', 'Attendance']
    .map(csvCell)
    .join(',');
  const rows = session.rosterSnapshot.map((s, idx) =>
    [idx + 1, s.rollNumber, s.studentId, s.name, session.marks[s.id] ?? 'unmarked']
      .map(csvCell)
      .join(','),
  );
  return `${meta}\r\n\r\n${header}\r\n${rows.join('\r\n')}`;
}

export function triggerTextDownload(
  filename: string,
  content: string,
  mimeType = 'text/csv;charset=utf-8',
): void {
  void saveGeneratedText(filename, content, mimeType, `Save ${filename}`);
}
