import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Edit3,
  Plus,
  Search,
  Trash2,
  Upload,
  UserMinus,
  Users,
} from 'lucide-react';
import type { AttendanceSession, ClassGroup, Student } from '../types';
import { formatReadableDate } from '../lib/id';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DeleteClassDialog } from '../components/DeleteClassDialog';

interface ClassesScreenProps {
  classes: ClassGroup[];
  students: Student[];
  sessions: AttendanceSession[];
  onOpenClass: (classId: string, startInRemoveMode?: boolean) => void;
  onTakeAttendance: (classId: string) => void;
  onOpenImport: () => void;
  onOpenImportIntoClass: (cls: ClassGroup) => void;
  onCreateManualClass: (name: string, description: string) => Promise<void>;
  onRenameClass: (cls: ClassGroup, name: string, description: string) => Promise<void>;
  onArchiveClass: (classId: string, archived: boolean) => Promise<void>;
  onDeleteClass: (classId: string) => Promise<void>;
  onExportBackup: () => Promise<void>;
}

export const ClassesScreen: React.FC<ClassesScreenProps> = ({
  classes,
  students,
  sessions,
  onOpenClass,
  onTakeAttendance,
  onOpenImport,
  onOpenImportIntoClass,
  onCreateManualClass,
  onRenameClass,
  onArchiveClass,
  onDeleteClass,
  onExportBackup,
}) => {
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');

  const [editing, setEditing] = useState<ClassGroup | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [pendingDelete, setPendingDelete] = useState<ClassGroup | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return classes.filter((c) => {
      if (c.archived !== showArchived) return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q);
    });
  }, [classes, query, showArchived]);

  const archivedCount = classes.filter((c) => c.archived).length;

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h2 className="page-title">Classes</h2>
          <p className="page-subtitle">
            Organize rosters, import from CSV, Excel, Word (.docx), or text, and launch attendance.
          </p>
        </div>
        <div className="flex-row flex-wrap">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setNewName('');
              setNewDesc('');
              setCreateOpen(true);
            }}
          >
            <Plus size={18} />
            Blank class
          </button>
          <button type="button" className="btn btn-primary" onClick={onOpenImport}>
            <Upload size={18} />
            Import roster
          </button>
        </div>
      </div>

      <div className="toolbar">
        <div className="search-box">
          <Search size={18} />
          <input
            type="search"
            className="input"
            placeholder="Search classes…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="tabs" style={{ flex: '0 0 auto' }}>
          <button
            type="button"
            className={`tab-btn ${!showArchived ? 'active' : ''}`}
            onClick={() => setShowArchived(false)}
          >
            Active ({classes.length - archivedCount})
          </button>
          <button
            type="button"
            className={`tab-btn ${showArchived ? 'active' : ''}`}
            onClick={() => setShowArchived(true)}
          >
            Archived ({archivedCount})
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">
            <Users size={28} />
          </div>
          <h3 style={{ margin: 0 }}>
            {showArchived
              ? 'No archived classes'
              : query
                ? 'No matching classes'
                : 'Start by adding your first class'}
          </h3>
          <p className="text-muted" style={{ margin: 0, maxWidth: 420 }}>
            {showArchived
              ? 'Archiving hides old classes without ever deleting their attendance history.'
              : 'Import a CSV, Excel, Word (.docx), or text file, or enter names manually.'}
          </p>
          {!showArchived && !query && (
            <div className="flex-row flex-wrap" style={{ justifyContent: 'center' }}>
              <button type="button" className="btn btn-primary" onClick={onOpenImport}>
                <Upload size={18} /> Import roster
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="card-grid">
          {filtered.map((cls) => {
            const rosterCount = students.filter((s) => s.classId === cls.id).length;
            const clsSessions = sessions.filter(
              (s) => s.classId === cls.id && s.status === 'confirmed',
            );
            const last = clsSessions[0];
            return (
              <article
                key={cls.id}
                className="class-card class-card-clickable"
                onClick={() => onOpenClass(cls.id, false)}
              >
                <div className="class-card-top">
                  <div className="class-card-main">
                    <div className="flex-row flex-wrap" style={{ gap: 6, marginBottom: 2 }}>
                      <h3 className="class-card-title">
                        <button
                          type="button"
                          className="class-card-title-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenClass(cls.id, false);
                          }}
                        >
                          {cls.name}
                        </button>
                      </h3>
                      {rosterCount === 0 && !cls.archived && (
                        <span className="chip warn" style={{ fontSize: '0.72rem', padding: '2px 8px' }}>
                          Roster needed
                        </span>
                      )}
                    </div>
                    <p className="class-card-meta">
                      {rosterCount} student{rosterCount === 1 ? '' : 's'}
                    </p>
                    {cls.description && <p className="class-card-meta">{cls.description}</p>}
                    <p className="text-sm text-muted" style={{ margin: '8px 0 0' }}>
                      {last
                        ? `Last confirmed: ${formatReadableDate(last.dateStr)}`
                        : 'No confirmed attendance yet'}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Rename class"
                    aria-label={`Rename ${cls.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditing(cls);
                      setEditName(cls.name);
                      setEditDesc(cls.description);
                    }}
                  >
                    <Edit3 size={17} />
                  </button>
                </div>

                <div
                  className="class-card-actions"
                  onClick={(e) => e.stopPropagation()}
                >
                  {!cls.archived && rosterCount === 0 ? (
                    <button type="button" className="btn btn-sm btn-outline" disabled>
                      Take attendance
                    </button>
                  ) : !cls.archived ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTakeAttendance(cls.id);
                      }}
                    >
                      Take attendance
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenImportIntoClass(cls);
                    }}
                  >
                    <Upload size={14} /> Add students
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    disabled={rosterCount === 0}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenClass(cls.id, true);
                    }}
                  >
                    <UserMinus size={14} /> Remove students
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger-outline"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPendingDelete(cls);
                    }}
                  >
                    <Trash2 size={14} /> Delete class
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title={cls.archived ? 'Restore class' : 'Archive class'}
                    aria-label={cls.archived ? `Restore ${cls.name}` : `Archive ${cls.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void onArchiveClass(cls.id, !cls.archived);
                    }}
                  >
                    {cls.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create blank class dialog */}
      <ConfirmDialog
        open={createOpen}
        title="Create new class"
        description="Give your class a clear name. You can add students manually or import a file right after."
        confirmLabel="Create class"
        onClose={() => setCreateOpen(false)}
        onConfirm={() => {
          if (!newName.trim()) return;
          void onCreateManualClass(newName, newDesc).then(() => setCreateOpen(false));
        }}
      >
        <div className="stack-sm">
          <label className="field">
            <span className="field-label">Class name (required)</span>
            <input
              type="text"
              className="input"
              autoFocus
              placeholder="e.g., Grade 10 — Section B"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">Description (optional)</span>
            <input
              type="text"
              className="input"
              placeholder="e.g., Physics • Room 204"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
            />
          </label>
        </div>
      </ConfirmDialog>

      {/* Rename class dialog */}
      <ConfirmDialog
        open={Boolean(editing)}
        title="Rename class"
        description="Renaming updates this class card. Past confirmed attendance sessions keep their original snapshot name."
        confirmLabel="Save changes"
        onClose={() => setEditing(null)}
        onConfirm={() => {
          if (!editing || !editName.trim()) return;
          void onRenameClass(editing, editName, editDesc).then(() => setEditing(null));
        }}
      >
        <div className="stack-sm">
          <label className="field">
            <span className="field-label">Class name</span>
            <input
              type="text"
              className="input"
              autoFocus
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">Description</span>
            <input
              type="text"
              className="input"
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
            />
          </label>
        </div>
      </ConfirmDialog>
      {/* Delete class confirmation */}
      <DeleteClassDialog
        open={Boolean(pendingDelete)}
        cls={pendingDelete}
        studentCount={
          pendingDelete ? students.filter((s) => s.classId === pendingDelete.id).length : 0
        }
        confirmedSessionCount={
          pendingDelete
            ? sessions.filter((s) => s.classId === pendingDelete.id && s.status === 'confirmed').length
            : 0
        }
        hasActiveDraft={
          pendingDelete
            ? sessions.some((s) => s.classId === pendingDelete.id && s.status === 'in_progress')
            : false
        }
        onClose={() => setPendingDelete(null)}
        onExportBackup={onExportBackup}
        onConfirmDelete={onDeleteClass}
      />
    </div>
  );
};
