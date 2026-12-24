export type ThemeMode = 'light' | 'dark' | 'system';

export type RosterSortMode = 'original' | 'name' | 'roll';

export type AttendanceMark = 'present' | 'absent';

export type SessionStatus = 'in_progress' | 'confirmed';

export type NavTab = 'home' | 'classes' | 'history' | 'settings';

export interface Student {
  id: string;
  classId: string;
  name: string;
  rollNumber: string;
  studentId: string;
  orderIndex: number;
  createdAt: string;
  updatedAt: string;
}

export interface StudentSnapshot {
  id: string;
  name: string;
  rollNumber: string;
  studentId: string;
  orderIndex: number;
}

export interface ClassSubject {
  id: string;
  name: string;
  createdAt: string;
}

export interface ClassGroup {
  id: string;
  name: string;
  description: string;
  archived: boolean;
  sortMode: RosterSortMode;
  subjects?: ClassSubject[];
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceSession {
  id: string;
  classId: string;
  classNameSnapshot: string;
  subjectId?: string;
  subject: string;
  notes: string;
  /** Local date string YYYY-MM-DD */
  dateStr: string;
  /** Local time string HH:MM (24h) */
  timeStr: string;
  /** ISO-8601 timestamp when created or overridden */
  timestampIso: string;
  status: SessionStatus;
  rosterSnapshot: StudentSnapshot[];
  marks: Record<string, AttendanceMark>;
  currentIndex: number;
  createdAt: string;
  updatedAt: string;
  confirmedAt?: string;
}

export interface AppSettings {
  theme: ThemeMode;
  highContrast: boolean;
  largeText: boolean;
  reducedMotion: boolean;
  lastBackupAt: string | null;
  backupReminderDays: number;
  demoDataLoaded: boolean;
}

export interface BackupPayload {
  app: 'RollCall';
  version: number;
  exportedAt: string;
  classes: ClassGroup[];
  students: Student[];
  sessions: AttendanceSession[];
  settings: Partial<AppSettings>;
}

export interface ImportRow {
  tempId: string;
  name: string;
  rollNumber: string;
  studentId: string;
  sourcePage?: number;
  confidence?: number;
  rawLine?: string;
  flaggedReasons: string[];
  excluded: boolean;
  duplicateOf?: string[];
  duplicateType?: 'name' | 'id' | 'both' | null;
  duplicateDecision?: 'keep' | 'skip';
}

export interface ColumnMapping {
  nameCol: number;
  rollCol: number | null;
  idCol: number | null;
  hasHeader: boolean;
}

export interface ParsedTableResult {
  headers: string[];
  rows: string[][];
  delimiter: string;
  detectedMapping: ColumnMapping;
  blankRowsRemoved: number;
  warnings: string[];
}

export interface PdfMetadataInput {
  subject: string;
  dateStr: string;
  timeStr: string;
  notes?: string;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone?: 'info' | 'success' | 'warning' | 'error';
  undoLabel?: string;
  onUndo?: () => void;
}
