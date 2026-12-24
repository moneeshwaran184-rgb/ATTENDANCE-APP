import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BarChart3,
  BookOpen,
  Download,
  Edit3,
  History,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type { AttendanceSession, ClassGroup, ClassSubject, RosterSortMode, Student } from '../types';
import {
  UNASSIGNED_SUBJECT_ID,
  computeClassSummary,
  countUnassignedConfirmedSessions,
  exportRosterToCsv,
  getClassSubjects,
  normalizeSubjectKey,
  sessionMatchesSubject,
  sortStudents,
  triggerTextDownload,
} from '../lib/attendance';
import { createId, formatReadableDate, sanitizeFilenameSegment } from '../lib/id';
import { normalizeKey } from '../lib/importer';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DeleteClassDialog } from '../components/DeleteClassDialog';

interface ClassDetailScreenProps {
  cls: ClassGroup;
  students: Student[];
  sessions: AttendanceSession[];
  initialRemoveMode?: boolean;
  onBack: () => void;
  onTakeAttendance: (classId: string, subjectId?: string) => void;
  onOpenSubjectHistory: (classId: string, subjectId: string) => void;
  onCreateSubject: (classId: string, name: string) => Promise<ClassSubject>;
  onOpenImportIntoClass: (cls: ClassGroup) => void;
  onChangeSortMode: (classId: string, mode: RosterSortMode) => void;
  onSaveStudent: (student: Student) => Promise<void>;
  onRemoveStudent: (student: Student) => Promise<void>;
  onRemoveStudentsBulk: (classId: string, studentIds: string[]) => Promise<void>;
  onReorderStudents: (classId: string, ordered: Student[]) => Promise<void>;
  onArchiveClass: (classId: string, archived: boolean) => Promise<void>;
  onRenameClass: (cls: ClassGroup, name: string, description: string) => Promise<void>;
  onDeleteClass: (classId: string) => Promise<void>;
  onExportBackup: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const ClassDetailScreen: React.FC<ClassDetailScreenProps> = ({
  cls,
  students,
  sessions,
  initialRemoveMode = false,
  onBack,
  onTakeAttendance,
  onOpenSubjectHistory,
  onCreateSubject,
  onOpenImportIntoClass,
  onChangeSortMode,
  onSaveStudent,
  onRemoveStudent,
  onRemoveStudentsBulk,
  onReorderStudents,
  onArchiveClass,
  onRenameClass,
  onDeleteClass,
  onExportBackup,
  onNotify,
}) => {
  const [view, setView] = useState<'roster' | 'subjects' | 'summary'>(
    initialRemoveMode ? 'roster' : 'subjects',
  );
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [summarySubjectFilter, setSummarySubjectFilter] = useState('all');

  // Create named subjects for this shared roster
  const [newSubjectName, setNewSubjectName] = useState('');
  const [subjectError, setSubjectError] = useState<string | null>(null);
  const [creatingSubject, setCreatingSubject] = useState(false);

  // Progressive rendering limit for very large classes on budget phones
  const [visibleLimit, setVisibleLimit] = useState(100);

  // Multi-select student removal mode
  const [removeMode, setRemoveMode] = useState(initialRemoveMode);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmBulkRemoveOpen, setConfirmBulkRemoveOpen] = useState(false);
  const [removingBulk, setRemovingBulk] = useState(false);

  // Add / edit student modal
  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [stuName, setStuName] = useState('');
  const [stuRoll, setStuRoll] = useState('');
  const [stuId, setStuId] = useState('');
  const [dupWarning, setDupWarning] = useState<string | null>(null);
  const [allowDup, setAllowDup] = useState(false);

  const [renameOpen, setRenameOpen] = useState(false);
  const [editClassName, setEditClassName] = useState(cls.name);
  const [editClassDesc, setEditClassDesc] = useState(cls.description);
  const [deleteClassOpen, setDeleteClassOpen] = useState(false);
  const [confirmRemoveStu, setConfirmRemoveStu] = useState<Student | null>(null);

  const ordered = useMemo(() => sortStudents(students, cls.sortMode), [students, cls.sortMode]);
  const originalOrdered = useMemo(() => sortStudents(students, 'original'), [students]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return ordered;
    return ordered.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.rollNumber.toLowerCase().includes(q) ||
        s.studentId.toLowerCase().includes(q),
    );
  }, [ordered, search]);

  const resolvedSubjects = useMemo(
    () => getClassSubjects(cls, sessions),
    [cls, sessions],
  );

  const unassignedCount = useMemo(
    () => countUnassignedConfirmedSessions(sessions, cls.id),
    [sessions, cls.id],
  );

  const classConfirmedSessions = useMemo(
    () =>
      sessions
        .filter((s) => s.classId === cls.id && s.status === 'confirmed')
        .sort((a, b) => b.timestampIso.localeCompare(a.timestampIso)),
    [sessions, cls.id],
  );

  const summary = useMemo(
    () =>
      computeClassSummary(students, sessions, cls.id, {
        from: fromDate || undefined,
        to: toDate || undefined,
        subjectFilterId: summarySubjectFilter,
        subjects: resolvedSubjects,
      }),
    [students, sessions, cls.id, fromDate, toDate, summarySubjectFilter, resolvedSubjects],
  );

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newSubjectName.trim().replace(/\s+/g, ' ');
    if (!clean) {
      setSubjectError('Please enter a subject name (e.g., Math or English).');
      return;
    }
    const existing = resolvedSubjects.find(
      (s) => !s.isLegacy && normalizeSubjectKey(s.name) === normalizeSubjectKey(clean),
    );
    if (existing) {
      setSubjectError(`"${existing.name}" already exists for this class.`);
      return;
    }
    setSubjectError(null);
    setCreatingSubject(true);
    try {
      const created = await onCreateSubject(cls.id, clean);
      setNewSubjectName('');
      onNotify(`Created subject "${created.name}".`);
    } catch (err) {
      setSubjectError(err instanceof Error ? err.message : 'Could not create subject.');
    } finally {
      setCreatingSubject(false);
    }
  };

  const openAddStudent = () => {
    setEditingStudent(null);
    setStuName('');
    setStuRoll('');
    setStuId('');
    setDupWarning(null);
    setAllowDup(false);
    setStudentModalOpen(true);
  };

  const openEditStudent = (s: Student) => {
    setEditingStudent(s);
    setStuName(s.name);
    setStuRoll(s.rollNumber);
    setStuId(s.studentId);
    setDupWarning(null);
    setAllowDup(false);
    setStudentModalOpen(true);
  };

  const handleSaveStudent = async () => {
    const name = stuName.trim();
    if (!name) return;
    const roll = stuRoll.trim();
    const sid = stuId.trim();

    const dupName = students.some(
      (s) => s.id !== editingStudent?.id && normalizeKey(s.name) === normalizeKey(name),
    );
    const dupId =
      sid.length > 0 &&
      students.some(
        (s) => s.id !== editingStudent?.id && normalizeKey(s.studentId) === normalizeKey(sid),
      );

    if ((dupName || dupId) && !allowDup) {
      setDupWarning(
        dupName && dupId
          ? `Another student in this class already has the same name ("${name}") and ID ("${sid}"). Tap "Save anyway" to keep both.`
          : dupName
            ? `Another student in this class already has the name "${name}". Tap "Save anyway" to keep both entries.`
            : `Another student in this class already uses Student ID "${sid}". Tap "Save anyway" to keep both.`,
      );
      setAllowDup(true);
      return;
    }

    const nowIso = new Date().toISOString();
    const target: Student = editingStudent
      ? { ...editingStudent, name, rollNumber: roll, studentId: sid, updatedAt: nowIso }
      : {
          id: createId('stu'),
          classId: cls.id,
          name,
          rollNumber: roll,
          studentId: sid,
          orderIndex: originalOrdered.length,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

    await onSaveStudent(target);
    setStudentModalOpen(false);
    onNotify(editingStudent ? 'Student updated.' : 'Student added to roster.');
  };

  const moveStudent = async (studentId: string, delta: number) => {
    const idx = originalOrdered.findIndex((s) => s.id === studentId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= originalOrdered.length) return;
    const copy = [...originalOrdered];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved);
    await onReorderStudents(cls.id, copy);
  };

  const handleExportCsv = () => {
    const csv = exportRosterToCsv(students);
    const filename = `${sanitizeFilenameSegment(cls.name, 'Class')}_Roster.csv`;
    triggerTextDownload(filename, csv);
    onNotify(`Exported ${filename}`);
  };

  const canReorder = cls.sortMode === 'original' && !search.trim() && !removeMode;

  const classConfirmedCount = useMemo(
    () => sessions.filter((s) => s.classId === cls.id && s.status === 'confirmed').length,
    [sessions, cls.id],
  );
  const classHasActiveDraft = useMemo(
    () => sessions.some((s) => s.classId === cls.id && s.status === 'in_progress'),
    [sessions, cls.id],
  );

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const validSelectedIds = useMemo(
    () => selectedIds.filter((id) => students.some((s) => s.id === id)),
    [selectedIds, students],
  );

  const handleConfirmBulkRemove = async () => {
    if (validSelectedIds.length === 0) return;
    setRemovingBulk(true);
    try {
      await onRemoveStudentsBulk(cls.id, validSelectedIds);
      setSelectedIds([]);
      setConfirmBulkRemoveOpen(false);
      setRemoveMode(false);
    } finally {
      setRemovingBulk(false);
    }
  };

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={onBack}
            style={{ marginBottom: 10 }}
          >
            <ArrowLeft size={16} /> Back to classes
          </button>
          <h2 className="page-title">{cls.name}</h2>
          <p className="page-subtitle">
            {students.length} student{students.length === 1 ? '' : 's'}
            {cls.description ? ` • ${cls.description}` : ''}
            {cls.archived ? ' • Archived' : ''}
          </p>
        </div>

        <div className="flex-row flex-wrap">
          {!cls.archived && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={students.length === 0}
              onClick={() => onTakeAttendance(cls.id)}
            >
              <Play size={18} /> Take attendance
            </button>
          )}
          <button type="button" className="btn btn-tonal" onClick={() => onOpenImportIntoClass(cls)}>
            <Upload size={17} /> Import
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Rename class"
            onClick={() => {
              setEditClassName(cls.name);
              setEditClassDesc(cls.description);
              setRenameOpen(true);
            }}
          >
            <Edit3 size={18} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={cls.archived ? 'Restore class' : 'Archive class'}
            onClick={() => void onArchiveClass(cls.id, !cls.archived)}
          >
            {cls.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />}
          </button>
        </div>
      </div>

      <div className="tabs" style={{ maxWidth: 580 }}>
        <button
          type="button"
          className={`tab-btn ${view === 'roster' ? 'active' : ''}`}
          onClick={() => setView('roster')}
        >
          <Users size={16} /> Roster ({students.length})
        </button>
        <button
          type="button"
          className={`tab-btn ${view === 'subjects' ? 'active' : ''}`}
          onClick={() => setView('subjects')}
        >
          <BookOpen size={16} /> Subjects ({resolvedSubjects.length})
        </button>
        <button
          type="button"
          className={`tab-btn ${view === 'summary' ? 'active' : ''}`}
          onClick={() => setView('summary')}
        >
          <BarChart3 size={16} /> Attendance summary
        </button>
      </div>

      {view === 'roster' ? (
        <>
          {students.length > 0 && resolvedSubjects.length === 0 && (
            <div className="card-tonal flex-between flex-wrap" style={{ gap: 10 }}>
              <div className="text-sm">
                <strong>Organize by subject:</strong> Create named subjects like <em>Math</em> or <em>English</em> so each subject keeps its own separate attendance history using this same roster.
              </div>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={() => setView('subjects')}
              >
                <BookOpen size={15} /> Create subjects
              </button>
            </div>
          )}
          <div className="toolbar">
            <div className="search-box">
              <Search size={18} />
              <input
                type="search"
                className="input"
                placeholder="Search by name, roll number, or ID…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <select
              className="select"
              style={{ width: 'auto', minWidth: 165 }}
              aria-label="Sort roster"
              value={cls.sortMode}
              onChange={(e) => onChangeSortMode(cls.id, e.target.value as RosterSortMode)}
            >
              <option value="original">Original roster order</option>
              <option value="name">Sort by name (A–Z)</option>
              <option value="roll">Sort by roll number</option>
            </select>

            <button type="button" className="btn btn-secondary" onClick={openAddStudent}>
              <Plus size={17} /> Add student
            </button>
            <button
              type="button"
              className={`btn ${removeMode ? 'btn-tonal' : 'btn-outline'}`}
              disabled={students.length === 0}
              onClick={() => {
                setRemoveMode((prev) => !prev);
                setSelectedIds([]);
              }}
            >
              <Trash2 size={16} /> {removeMode ? 'Done selecting' : 'Remove students'}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={students.length === 0}
              onClick={handleExportCsv}
            >
              <Download size={17} /> CSV
            </button>
          </div>

          {removeMode && students.length > 0 && (
            <div className="card-tonal flex-between flex-wrap" style={{ marginBottom: 4 }}>
              <div className="flex-row flex-wrap">
                <strong className="text-sm">
                  {validSelectedIds.length} selected for removal from {cls.name}
                </strong>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => setSelectedIds(filtered.map((s) => s.id))}
                >
                  Select all shown
                </button>
                {validSelectedIds.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => setSelectedIds([])}
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="flex-row">
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => {
                    setRemoveMode(false);
                    setSelectedIds([]);
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={validSelectedIds.length === 0}
                  onClick={() => setConfirmBulkRemoveOpen(true)}
                >
                  <Trash2 size={15} /> Remove selected ({validSelectedIds.length})
                </button>
              </div>
            </div>
          )}

          {!canReorder && students.length > 1 && (
            <p className="field-hint" style={{ margin: '-8px 0 0' }}>
              Tip: Switch to <strong>Original roster order</strong> and clear search to reorder students up/down for one-by-one roll call.
            </p>
          )}

          {filtered.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">
                <Users size={28} />
              </div>
              <h3 style={{ margin: 0 }}>
                {search ? 'No students match your search' : 'No students in this class yet'}
              </h3>
              <p className="text-muted" style={{ margin: 0, maxWidth: 400 }}>
                Add students one by one or import a CSV, Excel, Word (.docx), or text file roster.
              </p>
              <div className="flex-row flex-wrap">
                <button type="button" className="btn btn-primary" onClick={() => onOpenImportIntoClass(cls)}>
                  <Upload size={17} /> Import roster
                </button>
                <button type="button" className="btn btn-secondary" onClick={openAddStudent}>
                  <Plus size={17} /> Add student
                </button>
              </div>
            </div>
          ) : (
            <div className="list-stack">
              {filtered.slice(0, visibleLimit).map((stu, idx) => {
                const isSelected = validSelectedIds.includes(stu.id);
                return (
                  <div
                    key={stu.id}
                    className="list-row"
                    style={
                      removeMode && isSelected
                        ? { borderColor: 'var(--color-absent-border)' }
                        : undefined
                    }
                  >
                    {removeMode ? (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        aria-label={`Select ${stu.name} for removal`}
                        onChange={() => toggleSelected(stu.id)}
                        style={{ width: 18, height: 18, flexShrink: 0, cursor: 'pointer' }}
                      />
                    ) : (
                      <div className="chip" style={{ minWidth: 38, justifyContent: 'center' }}>
                        {cls.sortMode === 'original' ? stu.orderIndex + 1 : idx + 1}
                      </div>
                    )}
                    <div
                      className="list-row-main"
                      style={removeMode ? { cursor: 'pointer' } : undefined}
                      onClick={removeMode ? () => toggleSelected(stu.id) : undefined}
                    >
                      <p className="list-row-title">{stu.name}</p>
                      <p className="list-row-sub text-mono">
                        {stu.rollNumber ? `Roll ${stu.rollNumber}` : 'No roll no.'}
                        {stu.studentId ? ` • ID ${stu.studentId}` : ''}
                      </p>
                    </div>
                    {!removeMode && (
                      <div className="flex-row" style={{ gap: 2 }}>
                        {canReorder && (
                          <>
                            <button
                              type="button"
                              className="icon-btn"
                              title="Move up"
                              disabled={idx === 0}
                              onClick={() => void moveStudent(stu.id, -1)}
                            >
                              <ArrowUp size={16} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title="Move down"
                              disabled={idx === filtered.length - 1}
                              onClick={() => void moveStudent(stu.id, 1)}
                            >
                              <ArrowDown size={16} />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="icon-btn"
                          title="Edit student"
                          onClick={() => openEditStudent(stu)}
                        >
                          <Edit3 size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ color: 'var(--color-absent)' }}
                          title="Remove student"
                          onClick={() => setConfirmRemoveStu(stu)}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              {filtered.length > visibleLimit && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setVisibleLimit((n) => n + 100)}
                >
                  Show more students ({filtered.length - visibleLimit} remaining)
                </button>
              )}
            </div>
          )}

          <div className="card-tonal flex-between flex-wrap" style={{ marginTop: 16 }}>
            <div className="text-sm text-muted">
              Archiving hides this class while keeping its history. Deleting permanently removes this class, its roster, and its attendance history.
            </div>
            <button
              type="button"
              className="btn btn-sm btn-danger-outline"
              onClick={() => setDeleteClassOpen(true)}
            >
              <Trash2 size={15} /> Delete class
            </button>
          </div>
        </>
      ) : view === 'subjects' ? (
        <div className="stack-md">
          <div className="card stack-sm">
            <div>
              <h3 className="section-title" style={{ margin: '0 0 4px' }}>
                <BookOpen size={18} /> Add a subject
              </h3>
              <p className="text-sm text-muted" style={{ margin: 0 }}>
                All subjects share <strong>{cls.name}</strong>&rsquo;s roster ({students.length}{' '}
                student{students.length === 1 ? '' : 's'}). Each subject keeps its own separate attendance history.
              </p>
            </div>

            <form className="subject-create-inline" onSubmit={(e) => void handleCreateSubject(e)}>
              <input
                type="text"
                className="input"
                placeholder="e.g., Math, English"
                aria-label="Subject name"
                value={newSubjectName}
                onChange={(e) => {
                  setNewSubjectName(e.target.value);
                  setSubjectError(null);
                }}
              />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={creatingSubject}
              >
                <Plus size={17} /> Add subject
              </button>
            </form>

            {subjectError && (
              <span className="text-sm" style={{ color: 'var(--color-absent)' }} role="alert">
                {subjectError}
              </span>
            )}
          </div>

          {resolvedSubjects.length === 0 && unassignedCount === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">
                <BookOpen size={28} />
              </div>
              <h3 style={{ margin: 0 }}>No subjects yet</h3>
              <p className="text-muted" style={{ margin: 0, maxWidth: 420 }}>
                Add named subjects such as &ldquo;Math&rdquo; and &ldquo;English&rdquo; above. You can then start attendance for any subject and view its history separately.
              </p>
            </div>
          ) : (
            <div className="list-stack">
              {resolvedSubjects.map((sub) => {
                const subSessions = classConfirmedSessions.filter((s) =>
                  sessionMatchesSubject(s, sub.id, resolvedSubjects),
                );
                const latest = subSessions[0];
                return (
                  <div key={sub.id} className="subject-card">
                    <div className="subject-card-main">
                      <div className="subject-card-header">
                        <p className="subject-card-title">{sub.name}</p>
                        {sub.isLegacy && (
                          <span className="chip" style={{ fontSize: '0.7rem', padding: '2px 8px' }}>
                            From saved history
                          </span>
                        )}
                      </div>
                      <p className="subject-card-meta">
                        {subSessions.length === 0
                          ? '0 attendance sessions'
                          : `${subSessions.length} attendance session${subSessions.length === 1 ? '' : 's'}`}
                        {latest ? ` • Last: ${formatReadableDate(latest.dateStr)}` : ''}
                      </p>
                    </div>
                    <div className="subject-card-actions">
                      {!cls.archived && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={students.length === 0}
                          onClick={() => onTakeAttendance(cls.id, sub.id)}
                        >
                          <Play size={15} /> Take attendance
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() => onOpenSubjectHistory(cls.id, sub.id)}
                      >
                        <History size={15} /> View history
                      </button>
                    </div>
                  </div>
                );
              })}

              {unassignedCount > 0 && (
                <div className="subject-card">
                  <div className="subject-card-main">
                    <div className="subject-card-header">
                      <p className="subject-card-title">Unassigned (General)</p>
                      <span className="chip warn" style={{ fontSize: '0.7rem', padding: '2px 8px' }}>
                        Earlier sessions
                      </span>
                    </div>
                    <p className="subject-card-meta">
                      {unassignedCount} saved session{unassignedCount === 1 ? '' : 's'} without a subject assignment. Preserved safely — open a session to assign a subject if you wish.
                    </p>
                  </div>
                  <div className="subject-card-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      onClick={() => onOpenSubjectHistory(cls.id, UNASSIGNED_SUBJECT_ID)}
                    >
                      <History size={15} /> View history
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="stack-md">
          <div className="form-grid" style={{ maxWidth: 680 }}>
            <label className="field">
              <span className="field-label">Subject</span>
              <select
                className="select"
                value={summarySubjectFilter}
                onChange={(e) => setSummarySubjectFilter(e.target.value)}
              >
                <option value="all">All subjects</option>
                {resolvedSubjects.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.name}
                  </option>
                ))}
                {unassignedCount > 0 && (
                  <option value={UNASSIGNED_SUBJECT_ID}>Unassigned (General)</option>
                )}
              </select>
            </label>
            <label className="field">
              <span className="field-label">From date</span>
              <input
                type="date"
                className="input"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">To date</span>
              <input
                type="date"
                className="input"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </label>
          </div>

          <div className="stats-grid">
            <div className="stat-card">
              <span className="stat-value">{summary.confirmedSessionsCount}</span>
              <span className="stat-label">Confirmed sessions</span>
            </div>
            <div className="stat-card">
              <span className="stat-value" style={{ color: 'var(--color-present)' }}>
                {summary.averageAttendance === null ? '—' : `${summary.averageAttendance}%`}
              </span>
              <span className="stat-label">Average attendance</span>
            </div>
          </div>

          {summary.confirmedSessionsCount === 0 ? (
            <div className="empty-state">
              <BarChart3 size={28} />
              <h3 style={{ margin: 0 }}>No confirmed sessions in this range</h3>
              <p className="text-muted" style={{ margin: 0 }}>
                Take and confirm attendance to see student percentages here.
              </p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Roll No.</th>
                    <th>Present</th>
                    <th>Absent</th>
                    <th>Attendance %</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.rows.map((r) => (
                    <tr key={r.studentId}>
                      <td>
                        <strong>{r.name}</strong>
                      </td>
                      <td className="text-mono">{r.rollNumber || '—'}</td>
                      <td>{r.presentCount}</td>
                      <td>{r.absentCount}</td>
                      <td>
                        {r.percentage === null ? (
                          '—'
                        ) : (
                          <span
                            className={`chip ${r.percentage >= 75 ? 'present' : r.percentage >= 50 ? 'warn' : 'absent'}`}
                          >
                            {r.percentage}%
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Add/edit student modal */}
      <ConfirmDialog
        open={studentModalOpen}
        title={editingStudent ? 'Edit student' : 'Add student'}
        description="Edits affect future attendance sessions only. Past confirmed session snapshots never change."
        confirmLabel={allowDup ? 'Save anyway' : 'Save student'}
        onClose={() => setStudentModalOpen(false)}
        onConfirm={() => void handleSaveStudent()}
      >
        <div className="stack-sm">
          {dupWarning && (
            <div className="banner warn" style={{ marginBottom: 4 }}>
              <AlertTriangle size={18} />
              <div className="banner-body">{dupWarning}</div>
            </div>
          )}
          <label className="field">
            <span className="field-label">Student name (required)</span>
            <input
              type="text"
              className="input"
              autoFocus
              value={stuName}
              onChange={(e) => {
                setStuName(e.target.value);
                setAllowDup(false);
                setDupWarning(null);
              }}
            />
          </label>
          <div className="form-grid">
            <label className="field">
              <span className="field-label">Roll number</span>
              <input
                type="text"
                className="input"
                value={stuRoll}
                onChange={(e) => setStuRoll(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Student ID / Reg No.</span>
              <input
                type="text"
                className="input"
                value={stuId}
                onChange={(e) => {
                  setStuId(e.target.value);
                  setAllowDup(false);
                  setDupWarning(null);
                }}
              />
            </label>
          </div>
        </div>
      </ConfirmDialog>

      {/* Confirm single student removal */}
      <ConfirmDialog
        open={Boolean(confirmRemoveStu)}
        title={`Remove 1 student from "${cls.name}"?`}
        description={
          confirmRemoveStu
            ? `This removes "${confirmRemoveStu.name}" from "${cls.name}"'s current roster. Historical attendance records and their saved student snapshots will stay intact.`
            : ''
        }
        confirmLabel="Remove student"
        confirmVariant="danger"
        onClose={() => setConfirmRemoveStu(null)}
        onConfirm={() => {
          if (!confirmRemoveStu) return;
          void onRemoveStudent(confirmRemoveStu).then(() => setConfirmRemoveStu(null));
        }}
      />

      {/* Confirm bulk student removal */}
      <ConfirmDialog
        open={confirmBulkRemoveOpen}
        title={`Remove ${validSelectedIds.length} student${validSelectedIds.length === 1 ? '' : 's'} from "${cls.name}"?`}
        description={`This removes ${validSelectedIds.length} selected student${validSelectedIds.length === 1 ? '' : 's'} from "${cls.name}"'s current roster only. Historical attendance records and their saved student snapshots will NOT be modified or deleted.`}
        confirmLabel={`Remove ${validSelectedIds.length} student${validSelectedIds.length === 1 ? '' : 's'}`}
        confirmVariant="danger"
        onClose={() => {
          if (!removingBulk) setConfirmBulkRemoveOpen(false);
        }}
        onConfirm={() => void handleConfirmBulkRemove()}
      />

      {/* Rename class */}
      <ConfirmDialog
        open={renameOpen}
        title="Rename class"
        confirmLabel="Save changes"
        onClose={() => setRenameOpen(false)}
        onConfirm={() => {
          if (!editClassName.trim()) return;
          void onRenameClass(cls, editClassName, editClassDesc).then(() => setRenameOpen(false));
        }}
      >
        <div className="stack-sm">
          <label className="field">
            <span className="field-label">Class name</span>
            <input
              type="text"
              className="input"
              value={editClassName}
              onChange={(e) => setEditClassName(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">Description</span>
            <input
              type="text"
              className="input"
              value={editClassDesc}
              onChange={(e) => setEditClassDesc(e.target.value)}
            />
          </label>
        </div>
      </ConfirmDialog>

      {/* Permanent class deletion confirmation (class + roster + history + active draft) */}
      <DeleteClassDialog
        open={deleteClassOpen}
        cls={cls}
        studentCount={students.length}
        confirmedSessionCount={classConfirmedCount}
        hasActiveDraft={classHasActiveDraft}
        onClose={() => setDeleteClassOpen(false)}
        onExportBackup={onExportBackup}
        onConfirmDelete={async (classId) => {
          await onDeleteClass(classId);
          onBack();
        }}
      />
    </div>
  );
};
