import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BarChart3,
  Download,
  Edit3,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type { AttendanceSession, ClassGroup, RosterSortMode, Student } from '../types';
import {
  computeClassSummary,
  exportRosterToCsv,
  sortStudents,
  triggerTextDownload,
} from '../lib/attendance';
import { createId, sanitizeFilenameSegment } from '../lib/id';
import { normalizeKey } from '../lib/importer';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DeleteClassDialog } from '../components/DeleteClassDialog';

interface ClassDetailScreenProps {
  cls: ClassGroup;
  students: Student[];
  sessions: AttendanceSession[];
  initialRemoveMode?: boolean;
  onBack: () => void;
  onTakeAttendance: (classId: string) => void;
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
  const [view, setView] = useState<'roster' | 'summary'>('roster');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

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

  const summary = useMemo(
    () =>
      computeClassSummary(students, sessions, cls.id, {
        from: fromDate || undefined,
        to: toDate || undefined,
      }),
    [students, sessions, cls.id, fromDate, toDate],
  );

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

      <div className="tabs" style={{ maxWidth: 420 }}>
        <button
          type="button"
          className={`tab-btn ${view === 'roster' ? 'active' : ''}`}
          onClick={() => setView('roster')}
        >
          <Users size={16} /> Roster ({students.length})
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
                Add students one by one or import a CSV, text file, or scanned PDF roster.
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
      ) : (
        <div className="stack-md">
          <div className="form-grid" style={{ maxWidth: 460 }}>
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
